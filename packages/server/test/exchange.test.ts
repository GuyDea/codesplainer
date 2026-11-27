/** Story export / import and bundles with stories. */
import { readdir } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  allRunIds,
  toStoryExport,
  type ImportResponse,
  type Story,
  type StoryExportFile,
  type WorkspaceBundle,
  type Workspace,
} from '@codesplainer/shared';
import {
  call,
  createWorkspace,
  expectStatus,
  getStory,
  makeProject,
  profileHeaders,
  removeDir,
  startServer,
  storyCall,
  type TestServer,
} from './support';
import { scratchDir } from '../src/stories/scratch';
import { chapter, followUp, run, story } from './story-fixtures';

let server: TestServer;
let projectA: string;
let projectB: string;
let wsA: Workspace;
let wsB: Workspace;

beforeAll(async () => {
  projectA = await makeProject();
  projectB = await makeProject(undefined, 'cs-other-');
  server = await startServer();
  wsA = await createWorkspace(server, [projectA]);
  wsB = await createWorkspace(server, [projectB]);
});

afterAll(async () => {
  await server.close();
  await removeDir(server.dataDir);
  await removeDir(projectA);
  await removeDir(projectB);
});

const HOSTILE =
  '<meta http-equiv="refresh" content="0;url=https://evil.invalid"><base href="https://evil.invalid/">' +
  '<link rel="preconnect" href="https://evil.invalid"><button>Go</button>';

/** A story in profile default of wsA with every unit kind and refs on wsA's alias. */
async function seed(): Promise<Story> {
  const alias = wsA.folders[0]!.alias;
  const c1 = chapter({
    title: 'One',
    content: {
      keyPoints: [],
      suggestQuiz: false,
      blocks: [
        { type: 'prose', id: 'b1', markdown: 'Intro' },
        {
          type: 'code',
          id: 'b2',
          ref: { folder: alias, path: 'src/app.ts', startLine: 1, endLine: 3 },
          highlight: [],
        },
        {
          type: 'diagram',
          id: 'b3',
          spec: {
            title: 'D',
            kind: 'architecture',
            nodes: [
              {
                id: 'a',
                label: 'A',
                kind: 'file',
                refs: [{ folder: alias, path: 'src/app.ts' }],
                expandable: false,
              },
            ],
            edges: [],
            groups: [],
          },
        },
        {
          type: 'playground',
          id: 'b4',
          title: 'Play',
          html: HOSTILE,
          height: 300,
          instructions: 'Click',
        },
      ],
    },
    followUps: [followUp()],
    catchUps: [
      {
        id: 'cu1',
        concept: { key: 'git', label: 'Git' },
        trigger: 'quiz',
        quizQuestionId: 'q1',
        run: run({ purpose: 'story-catchup' }),
        blocks: [
          {
            type: 'html',
            id: 'b1',
            title: 'x',
            html: '<link rel=stylesheet href=//x>',
            height: 100,
          },
        ],
      },
    ],
    run: run({ status: 'running', session: { provider: 'mock', id: 'sess' } }),
  });
  const c2 = chapter({
    title: 'Two',
    content: undefined,
    run: run({ status: 'idle', attempt: 0 }),
  });
  const s = story({
    workspaceId: wsA.id,
    chapters: [c1, c2],
    currentChapterId: c2.id,
    revision: 7,
    assumptions: [
      {
        id: 'as1',
        key: 'git',
        label: 'Git',
        level: 'used',
        treatment: 'abbreviated',
        scope: c1.id,
        class: 'unbacked',
        snapshot: null,
      },
    ],
  });
  const space = server.ctx.stores.profiles.space('default')!;
  await space.stories.add(s);
  return s;
}

describe('story export', () => {
  it('exports codesplainer/story v1 without sessions, activity or profile; pending runs cancelled', async () => {
    const s = await seed();
    const res = await storyCall(server, 'GET', `/api/stories/${s.id}/export`);
    expect(res.status).toBe(200);
    expect(String(res.headers['content-disposition'])).toMatch(/codesplainer-story\.json/);
    const file = JSON.parse(res.body) as StoryExportFile;
    expect(file).toMatchObject({ format: 'codesplainer/story', version: 1 });
    expect('profileId' in file.story).toBe(false);
    expect(res.body).not.toContain('"session"');
    expect(file.story.chapters[0]!.run.status).toBe('cancelled');
    expect(
      (await storyCall(server, 'GET', `/api/stories/${s.id}/export`, undefined, 'nobody')).status,
    ).toBe(400);
  });
});

describe('story import', () => {
  it('imports into another workspace: new ids everywhere, aliases remapped, HTML sanitised', async () => {
    const s = await seed();
    const file = toStoryExport(s, wsA);
    const res = expectStatus(
      await call<ImportResponse>(
        server,
        'POST',
        '/api/import',
        { data: file, workspaceId: wsB.id },
        profileHeaders(),
      ),
      200,
    );
    expect(res.workspace!.id).toBe(wsB.id);
    expect(res.stories).toHaveLength(1);
    const copy = await getStory(server, res.stories[0]!.id);
    expect(copy.id).not.toBe(s.id);
    expect(copy.workspaceId).toBe(wsB.id);
    expect(copy.revision).toBe(0);
    const oldIds = new Set([
      s.id,
      ...s.chapters.map((c) => c.id),
      ...allRunIds(s),
      ...s.chapters.flatMap((c) => [
        ...c.followUps.map((f) => f.id),
        ...c.catchUps.map((u) => u.id),
      ]),
      ...s.assumptions.map((a) => a.id),
    ]);
    const newIds = [
      copy.id,
      ...copy.chapters.map((c) => c.id),
      ...allRunIds(copy),
      ...copy.chapters.flatMap((c) => [
        ...c.followUps.map((f) => f.id),
        ...c.catchUps.map((u) => u.id),
      ]),
      ...copy.assumptions.map((a) => a.id),
    ];
    expect(newIds.filter((id) => oldIds.has(id))).toEqual([]);
    expect(copy.currentChapterId).toBe(copy.chapters[1]!.id);
    expect(copy.assumptions[0]!.scope).toBe(copy.chapters[0]!.id);
    const alias = wsB.folders[0]!.alias;
    const blocks = copy.chapters[0]!.content!.blocks;
    const code = blocks.find((b) => b.type === 'code');
    expect(code?.type === 'code' && code.ref.folder).toBe(alias);
    const diagram = blocks.find((b) => b.type === 'diagram');
    expect(diagram?.type === 'diagram' && diagram.spec.nodes[0]!.refs[0]!.folder).toBe(alias);
    const play = blocks.find((b) => b.type === 'playground');
    expect(play?.type === 'playground' && play.html).toBe('<button>Go</button>');
    // A catch-up left without blocks keeps a notice; its quiz link is dropped.
    const cu = copy.chapters[0]!.catchUps[0]!;
    expect(cu.quizQuestionId).toBeUndefined();
    expect(cu.blocks).toEqual([
      { type: 'prose', id: 'b1', markdown: 'This visualisation was removed on import.' },
    ]);
    expect(copy.chapters[0]!.run.status).toBe('cancelled');
  });

  it('needs the profile header for story files and rejects files over the limits', async () => {
    const s = await seed();
    const file = toStoryExport(s, wsA);
    expect((await call(server, 'POST', '/api/import', { data: file })).status).toBe(400);
    const bad = {
      ...file,
      story: { ...file.story, chapters: Array.from({ length: 13 }, () => file.story.chapters[1]) },
    };
    const res = await call<{ error: { message: string } }>(
      server,
      'POST',
      '/api/import',
      { data: bad },
      profileHeaders(),
    );
    expect(res.status).toBe(400);
    expect(res.json.error.message).toMatch(/Invalid story file/);
  });
});
describe('general story files', () => {
  /** The seeded story as a general story file (no workspace). */
  const generalFile = async () => {
    const file = toStoryExport(await seed(), wsA);
    return {
      ...file,
      workspace: null,
      story: { ...file.story, kind: 'general' as const, workspaceId: null },
    };
  };
  it('import without a workspace: new general story, no code blocks or refs, a scratch folder', async () => {
    const before = server.ctx.stores.workspaces.list().length;
    const res = expectStatus(
      await call<ImportResponse>(
        server,
        'POST',
        '/api/import',
        { data: await generalFile() },
        profileHeaders(),
      ),
      200,
    );
    expect(res.workspace).toBeNull();
    expect(res.conversations).toEqual([]);
    expect(res.stories).toHaveLength(1);
    expect(res.stories[0]).toMatchObject({ kind: 'general', workspaceId: null });
    expect(server.ctx.stores.workspaces.list()).toHaveLength(before);
    const view = await getStory(server, res.stories[0]!.id);
    expect(view.kind).toBe('general');
    const blocks = view.chapters[0]!.content!.blocks;
    expect(blocks.some((b) => b.type === 'code')).toBe(false);
    const diagram = blocks.find((b) => b.type === 'diagram');
    expect(diagram?.type === 'diagram' && diagram.spec.nodes.every((n) => !n.refs.length)).toBe(
      true,
    );
    const space = server.ctx.stores.profiles.space('default')!;
    expect(await readdir(scratchDir(space, view.id))).toEqual(['README.md']);
    // Exported again it has no workspace.
    const again = await storyCall<StoryExportFile>(server, 'GET', `/api/stories/${view.id}/export`);
    expect(expectStatus(again, 200).workspace).toBeNull();
    expect(again.json.story.kind).toBe('general');
  });
  it('400 when a general story file names a workspace or a folder map', async () => {
    const data = await generalFile();
    for (const extra of [{ workspaceId: wsA.id }, { folderMap: { a: projectA } }]) {
      const res = await call<{ error: { message: string } }>(
        server,
        'POST',
        '/api/import',
        { data, ...extra },
        profileHeaders(),
      );
      expect(res.status).toBe(400);
      expect(res.json.error.message).toBe("A general story doesn't belong to a workspace.");
    }
  });
});

describe('bundles', () => {
  it("include the header profile's stories and re-import them; without header: no stories key", async () => {
    const s = await seed();
    const withHeader = expectStatus(
      await call<WorkspaceBundle>(
        server,
        'GET',
        `/api/workspaces/${wsA.id}/export`,
        undefined,
        profileHeaders(),
      ),
      200,
    );
    expect(withHeader.stories?.map((x) => x.id)).toContain(s.id);
    const without = expectStatus(
      await call<WorkspaceBundle>(server, 'GET', `/api/workspaces/${wsA.id}/export`),
      200,
    );
    expect('stories' in without).toBe(false);
    expect(
      (
        await call(
          server,
          'GET',
          `/api/workspaces/${wsA.id}/export`,
          undefined,
          profileHeaders('nobody'),
        )
      ).status,
    ).toBe(400);
    const res = expectStatus(
      await call<ImportResponse>(
        server,
        'POST',
        '/api/import',
        { data: withHeader, workspaceId: wsB.id },
        profileHeaders(),
      ),
      200,
    );
    expect(res.stories.length).toBe(withHeader.stories!.length);
    const plain = expectStatus(
      await call<ImportResponse>(server, 'POST', '/api/import', { data: without }),
      200,
    );
    expect(plain.stories).toEqual([]);
  });
});
