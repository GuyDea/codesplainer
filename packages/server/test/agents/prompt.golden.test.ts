/**
 * Byte-for-byte guard for the diagram prompts. Story mode reuses parts of the diagram system
 * prompt through exported constants; these golden files make sure that extraction never changes
 * what diagram runs send. Fixtures are fully deterministic: nothing is read from disk and every
 * id and timestamp is explicit.
 */
import { describe, expect, it } from 'vitest';
import type { WorkspaceOverview } from '@codesplainer/shared';
import { buildPrompt, SYSTEM_PROMPT } from '../../src/agents/prompt';
import type { GenerationTask } from '../../src/agents/types';
import { makeEntry, makeSettings, parentSpec } from './helpers';

const AT = '2025-01-01T00:00:00.000Z';
const FOLDERS = [{ alias: 'demo', path: '/repo/demo' }];
const TREE = ['demo/', '  package.json', '  src/', '    app.ts', '    db/', '      store.ts'].join(
  '\n',
);
const OVERVIEW: WorkspaceOverview = {
  workspaceId: 'ws1',
  scannedAt: AT,
  folders: [
    {
      alias: 'demo',
      path: '/repo/demo',
      exists: true,
      fileCount: 3,
      dirCount: 2,
      totalBytes: 600,
      truncated: false,
      languages: [{ language: 'TypeScript', files: 2, bytes: 500 }],
      manifests: ['package.json'],
      isGitRepo: true,
    },
  ],
  totals: { files: 3, bytes: 600 },
  languages: [{ language: 'TypeScript', files: 2, bytes: 500 }],
};

function task(graph: GenerationTask['graph'], extra: Partial<GenerationTask> = {}): GenerationTask {
  const ancestors = extra.ancestors ?? (extra.parent ? [extra.parent] : []);
  return {
    workspace: { id: 'ws1', name: 'Demo', folders: FOLDERS, createdAt: AT, updatedAt: AT },
    conversation: {
      id: 'c1',
      title: 'Demo',
      workspaceId: 'ws1',
      createdAt: AT,
      updatedAt: AT,
      graphs: [...ancestors, graph],
    },
    graph,
    ancestors,
    settings: makeSettings(),
    ...extra,
  };
}

const root = makeEntry({ type: 'question' }, 'How is this project organized?', {
  id: 'g1',
  createdAt: AT,
  status: 'done',
  spec: parentSpec('demo'),
});

describe('diagram prompt golden files', () => {
  it('system prompt', async () => {
    await expect(SYSTEM_PROMPT).toMatchFileSnapshot('./__golden__/system-prompt.txt');
  });

  it('first question with overview and tree', async () => {
    const t = task(
      makeEntry({ type: 'question' }, 'How does saving work?', { id: 'g1', createdAt: AT }),
      { overview: OVERVIEW, tree: TREE },
    );
    await expect(buildPrompt(t).user).toMatchFileSnapshot('./__golden__/user-question.txt');
  });

  it('follow-up on a parent spec', async () => {
    const t = task(
      makeEntry({ type: 'ask-graph', parentGraphId: 'g1' }, 'Where is the data stored?', {
        id: 'g2',
        createdAt: AT,
      }),
      { parent: root, overview: OVERVIEW, tree: TREE },
    );
    const p = buildPrompt(t);
    await expect(p.user).toMatchFileSnapshot('./__golden__/user-followup.txt');
    await expect(p.followUp).toMatchFileSnapshot('./__golden__/followup-question.txt');
  });

  it('expansion of a box', async () => {
    const t = task(
      makeEntry(
        { type: 'expand', parentGraphId: 'g1', nodeId: 'db', nodeLabel: 'db/' },
        'Expand: db/',
        { id: 'g3', createdAt: AT },
      ),
      { parent: root, overview: OVERVIEW, tree: TREE },
    );
    await expect(buildPrompt(t).user).toMatchFileSnapshot('./__golden__/user-expand.txt');
  });
});
