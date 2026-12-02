/** Images attached to questions: validation, storage, serving, sending to agents, lifecycle. */
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type {
  AskBody,
  Conversation,
  ConversationExport,
  GraphEntry,
  ImportResponse,
  Workspace,
} from '@codesplainer/shared';
import {
  ask,
  call,
  createConversation,
  createWorkspace,
  expectStatus,
  fakeProvider,
  getConversation,
  makeProject,
  removeDir,
  startServer,
  waitForGraph,
  type TestServer,
} from './support';

/** A real 1×1 PNG. */
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const JPEG_BASE64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 1, 2, 3]).toString('base64');
const SVG_BASE64 = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64');

const claude = fakeProvider('claude', { images: true });
const codex = fakeProvider('codex', { images: false });
let server: TestServer;
let project: string;
let ws: Workspace;

beforeAll(async () => {
  project = await makeProject();
  server = await startServer({ fakes: { claude, codex } });
  ws = await createWorkspace(server, [project]);
});
afterEach(() => {
  claude.reset();
  codex.reset();
});
afterAll(async () => {
  await server.close();
  await removeDir(server.dataDir);
  await removeDir(project);
});

const exists = (p: string) =>
  access(p).then(
    () => true,
    () => false,
  );
const fileOf = (convId: string, attachmentId: string, ext = 'png') =>
  join(server.dataDir, 'attachments', convId, `${attachmentId}.${ext}`);
const lastRequest = (p: typeof claude) => p.requests[p.requests.length - 1]!;

function question(images: AskBody['images'], provider: AskBody['provider'] = 'claude'): AskBody {
  return {
    question: 'What does this screen show?',
    origin: { type: 'question' },
    provider,
    images,
  };
}

async function askWithImage(conv: Conversation, provider: AskBody['provider'] = 'claude') {
  const created = await ask(
    server,
    conv.id,
    question([{ mimeType: 'image/png', data: PNG_BASE64, name: 'screen.png' }], provider),
  );
  return { created, done: await waitForGraph(server, conv.id, created.id) };
}

describe('image attachments', () => {
  it('stores the images, serves them and sends them to an agent that reads images', async () => {
    const conv = await createConversation(server, ws.id);
    const { created, done } = await askWithImage(conv);
    expect(created.attachments).toEqual([
      { id: expect.any(String), mimeType: 'image/png', name: 'screen.png', size: 70 },
    ]);
    expect(done.status).toBe('done');
    expect(done.warnings.filter((w) => /image/.test(w))).toEqual([]);
    const id = created.attachments![0]!.id;
    expect(await exists(fileOf(conv.id, id))).toBe(true);

    const req = lastRequest(claude);
    expect(req.images).toEqual([
      {
        mimeType: 'image/png',
        data: PNG_BASE64,
        name: 'screen.png',
        path: fileOf(conv.id, id),
      },
    ]);
    expect(req.prompt.user).toContain('# Attached images');
    expect(req.prompt.user).toContain('"screen.png"');
    expect(req.task.images).toEqual([{ mimeType: 'image/png', name: 'screen.png' }]);

    const res = await call(server, 'GET', `/api/conversations/${conv.id}/attachments/${id}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-disposition']).toBe('inline');
    expect(Buffer.from(res.body, 'binary').length).toBeGreaterThan(0);
    const raw = await server.app.inject({
      method: 'GET',
      url: `/api/conversations/${conv.id}/attachments/${id}`,
      headers: { host: '127.0.0.1:4777' },
    });
    expect(raw.rawPayload.toString('base64')).toBe(PNG_BASE64);

    expect(
      (await call(server, 'GET', `/api/conversations/${conv.id}/attachments/nope`)).status,
    ).toBe(404);
    const other = await createConversation(server, ws.id);
    expect(
      (await call(server, 'GET', `/api/conversations/${other.id}/attachments/${id}`)).status,
    ).toBe(404);
  });

  it('rejects images that are not what they claim, too many images and SVG', async () => {
    const conv = await createConversation(server, ws.id);
    const post = (body: AskBody) => call(server, 'POST', `/api/conversations/${conv.id}/ask`, body);
    const wrongType = await post(question([{ mimeType: 'image/png', data: JPEG_BASE64 }]));
    expect(wrongType.status).toBe(400);
    expect(wrongType.body).toContain('not a valid PNG file');
    const png = { mimeType: 'image/png' as const, data: PNG_BASE64 };
    expect((await post(question([png, png, png, png, png]))).status).toBe(400);
    expect(
      (await post(question([{ mimeType: 'image/svg+xml' as 'image/png', data: SVG_BASE64 }])))
        .status,
    ).toBe(400);
    expect((await getConversation(server, conv.id)).graphs).toEqual([]);
    // Four images are fine (the ask route takes bodies larger than the global limit).
    const big = Buffer.alloc(3 * 1024 * 1024);
    Buffer.from(PNG_BASE64, 'base64').copy(big);
    const four = Array.from({ length: 4 }, () => ({
      mimeType: 'image/png' as const,
      data: big.toString('base64'),
    }));
    const ok = await post(question(four));
    expect(ok.status).toBe(200);
    const graph = (ok.json as { graph: GraphEntry }).graph;
    expect(graph.attachments).toHaveLength(4);
    await waitForGraph(server, conv.id, graph.id);
  });

  it('retry sends the stored images again', async () => {
    const conv = await createConversation(server, ws.id);
    const { done } = await askWithImage(conv);
    const before = claude.requests.length;
    expectStatus(
      await call(server, 'POST', `/api/conversations/${conv.id}/graphs/${done.id}/retry`, {}),
      200,
    );
    await waitForGraph(server, conv.id, done.id, (g) => g.attempt === 2 && g.status === 'done');
    expect(claude.requests.length).toBe(before + 1);
    expect(lastRequest(claude).images?.[0]?.data).toBe(PNG_BASE64);
  });

  it('keeps the images but does not send them to an agent without image support', async () => {
    const conv = await createConversation(server, ws.id);
    const { done } = await askWithImage(conv, 'codex');
    expect(done.status).toBe('done');
    expect(done.attachments).toHaveLength(1);
    expect(done.warnings).toContain("Codex can't read images; the 1 attached image was not sent.");
    expect(done.activity.map((a) => a.text)).toContain(
      "Codex can't read images; the 1 attached image was not sent.",
    );
    const req = lastRequest(codex);
    expect(req.images).toBeUndefined();
    expect(req.prompt.user).not.toContain('# Attached images');
  });

  it('warns when stored images are missing', async () => {
    const conv = await createConversation(server, ws.id);
    const { done } = await askWithImage(conv);
    await removeDir(join(server.dataDir, 'attachments', conv.id));
    expectStatus(
      await call(server, 'POST', `/api/conversations/${conv.id}/graphs/${done.id}/retry`, {}),
      200,
    );
    const again = await waitForGraph(
      server,
      conv.id,
      done.id,
      (g) => g.attempt === 2 && g.status === 'done',
    );
    expect(again.warnings).toContain('1 attached image is missing and was not sent.');
    expect(lastRequest(claude).images).toBeUndefined();
  });

  it('deleting a diagram or a conversation deletes its images; duplicating copies them', async () => {
    const conv = await createConversation(server, ws.id);
    const { done: first } = await askWithImage(conv);
    const { done: second } = await askWithImage(conv);
    const firstFile = fileOf(conv.id, first.attachments![0]!.id);
    const secondFile = fileOf(conv.id, second.attachments![0]!.id);

    const copy = expectStatus(
      await call<Conversation>(server, 'POST', `/api/conversations/${conv.id}/duplicate`),
      201,
    );
    const copied = copy.graphs.flatMap((g) => g.attachments ?? []);
    expect(copied).toHaveLength(2);
    const copiedRes = await call(
      server,
      'GET',
      `/api/conversations/${copy.id}/attachments/${copied[0]!.id}`,
    );
    expect(copiedRes.status).toBe(200);

    expectStatus(
      await call(server, 'DELETE', `/api/conversations/${conv.id}/graphs/${first.id}`),
      200,
    );
    await expect.poll(() => exists(firstFile)).toBe(false);
    expect(await exists(secondFile)).toBe(true);

    expectStatus(await call(server, 'DELETE', `/api/conversations/${conv.id}`), 200);
    expect(await exists(join(server.dataDir, 'attachments', conv.id))).toBe(false);
    // The copy keeps its own files.
    expect(
      (await call(server, 'GET', `/api/conversations/${copy.id}/attachments/${copied[0]!.id}`))
        .status,
    ).toBe(200);
  });

  it('exports leave the images out and imports drop attachment metadata', async () => {
    const conv = await createConversation(server, ws.id);
    const { done } = await askWithImage(conv);
    const res = await call<ConversationExport>(
      server,
      'GET',
      `/api/conversations/${conv.id}/export?format=json`,
    );
    expect(res.status).toBe(200);
    expect(res.body).not.toContain('attachments');
    // A hand-edited file that still lists attachments: the import drops them.
    const file = structuredClone(res.json);
    file.conversation.graphs[0]!.attachments = done.attachments;
    const imported = expectStatus(
      await call<ImportResponse>(server, 'POST', '/api/import', {
        data: file,
        workspaceId: ws.id,
      }),
      200,
    );
    const importedConv = await getConversation(server, imported.conversations[0]!.id);
    expect(importedConv.graphs[0]!.attachments).toBeUndefined();
  });
});
