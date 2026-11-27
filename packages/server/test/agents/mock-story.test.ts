/** The Demo provider's story answers are valid, deterministic and honour abort. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  normalizeChapterAnswer,
  normalizeFollowUpAnswer,
  normalizeOutline,
  type Story,
} from '@codesplainer/shared';
import { ProcessTracker } from '../../src/agents/process';
import { createMockProvider } from '../../src/agents/providers/mock';
import { buildStoryPrompt } from '../../src/agents/story-prompt';
import type { AgentProvider, StoryRunRequest } from '../../src/agents/types';
import type { StoryTarget } from '../../src/stories/task';
import { verifyBlocks } from '../../src/stories/verify';
import { PROJECT_FILES, makeProject, removeDir } from '../support';
import { chapter, followUp, story, task } from '../story-fixtures';
import { makeSettings } from './helpers';

let project: string;
let mock: AgentProvider;

beforeAll(async () => {
  project = await makeProject(PROJECT_FILES);
  mock = createMockProvider({ dataDir: project, tracker: new ProcessTracker(), homeDir: project });
});

afterAll(async () => {
  await removeDir(project);
});

function request(
  s: Story,
  target: StoryTarget,
  signal = new AbortController().signal,
): StoryRunRequest {
  const t = task(s, target, {
    workspace: {
      id: 'ws1',
      name: 'Demo',
      folders: [{ alias: 'demo', path: project }],
      createdAt: 'x',
      updatedAt: 'x',
    },
  });
  const settings = makeSettings();
  return {
    purpose: target.purpose,
    storyTask: t,
    prompt: buildStoryPrompt(t),
    outputSchema: {},
    folders: [{ alias: 'demo', path: project }],
    providerSettings: settings.providers.mock,
    settings,
    timeoutMs: 10_000,
    signal,
    onActivity: () => undefined,
    validate: () => ({ ok: true }),
  };
}

const ctx = { kind: 'code' as const, detail: 'balanced' as const };
const ws = {
  id: 'ws1',
  name: 'Demo',
  folders: [{ alias: 'demo', path: '' }],
  createdAt: 'x',
  updatedAt: 'x',
};

describe('mock story', () => {
  it('outline: 5 chapters and a Git assumption, without warnings', async () => {
    const r = await mock.run(request(story({ chapters: [] }), { purpose: 'story-outline' }));
    const n = normalizeOutline(r.output, ctx);
    expect(n.ok).toBe(true);
    if (!n.ok) return;
    expect(n.warnings).toEqual([]);
    expect(n.value.chapters).toHaveLength(5);
    expect(n.value.prerequisites.map((a) => a.label)).toEqual(['Git']);
    expect(n.value.chapters.every((c) => c.explains.length > 0)).toBe(true);
  });

  it('chapters 1-2 hold every block type; all survive verification', async () => {
    const chapters = [chapter({ title: 'The big picture' }), chapter({ title: 'Entry points' })];
    const s = story({ chapters });
    const types = new Set<string>();
    for (const c of chapters) {
      const r = await mock.run(
        request(s, { purpose: 'story-chapter', chapterId: c.id, allowQuestions: false }),
      );
      const n = normalizeChapterAnswer(r.output, ctx);
      expect(n.ok).toBe(true);
      if (!n.ok || n.value.status !== 'content') return;
      expect(n.warnings).toEqual([]);
      const v = await verifyBlocks(n.value.content.blocks, {
        ...ws,
        folders: [{ alias: 'demo', path: project }],
      });
      expect(v.warnings).toEqual([]);
      for (const b of v.blocks) types.add(b.type);
    }
    expect(types).toEqual(new Set(['prose', 'diagram', 'code', 'snippet', 'html', 'playground']));
  });

  it('is deterministic and quotes follow-up questions', async () => {
    const c = chapter({
      followUps: [followUp({ id: 'f1', question: 'Where are things saved to disk exactly?' })],
    });
    const s = story({ chapters: [c] });
    const target: StoryTarget = { purpose: 'story-followup', chapterId: c.id, followUpId: 'f1' };
    const a = await mock.run(request(s, target));
    const b = await mock.run(request(s, target));
    expect(a.output).toEqual(b.output);
    const n = normalizeFollowUpAnswer(a.output, ctx);
    expect(n.ok && JSON.stringify(n.value.blocks)).toContain(
      'Where are things saved to disk exactly?',
    );
  });

  it('honours abort', async () => {
    const controller = new AbortController();
    controller.abort('cancelled');
    await expect(
      mock.run(request(story(), { purpose: 'story-outline' }, controller.signal)),
    ).rejects.toMatchObject({
      code: 'cancelled',
    });
  });
});
