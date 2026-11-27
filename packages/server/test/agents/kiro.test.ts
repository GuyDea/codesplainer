/** Kiro keeps one managed agent file per prompt profile (diagram and story). */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ProcessTracker } from '../../src/agents/process';
import {
  KIRO_AGENT_NAME,
  KIRO_STORY_AGENT_NAME,
  createKiroProvider,
  kiroAgentConfig,
} from '../../src/agents/providers/kiro';
import type { AgentProvider } from '../../src/agents/types';
import { readRecord, writeFakeClis, type FakeClis } from './fixtures';
import {
  makeEntry,
  makeRequest,
  makeSettings,
  makeTask,
  removeDir,
  tempDir,
  writeTree,
} from './helpers';

let dir: string;
let dataDir: string;
let fakes: FakeClis;
let project: string;
let kiro: AgentProvider;

beforeAll(async () => {
  dir = await tempDir('cs-kiro-');
  dataDir = join(dir, 'data');
  fakes = await writeFakeClis(dir);
  project = join(dir, 'proj');
  await writeTree(project, { 'src/app.ts': 'export {}\n' });
  kiro = createKiroProvider({ dataDir, tracker: new ProcessTracker(), homeDir: join(dir, 'home') });
  process.env.FAKE_RECORD = fakes.record;
});

afterEach(async () => {
  await removeDir(fakes.record);
});

afterAll(async () => {
  delete process.env.FAKE_RECORD;
  await removeDir(dir);
});

describe('kiroAgentConfig', () => {
  it('names the agent and describes its role', () => {
    const diagram = kiroAgentConfig(KIRO_AGENT_NAME, 'sys');
    const story = kiroAgentConfig(KIRO_STORY_AGENT_NAME, 'sys');
    expect(diagram).toMatchObject({ name: 'codesplainer', prompt: 'sys' });
    expect(story).toMatchObject({ name: 'codesplainer-story', prompt: 'sys' });
    expect(diagram.description).toMatch(/diagram agent/);
    expect(story.description).toMatch(/story agent/);
    expect(story.tools).toEqual(['read', 'grep', 'glob']);
  });
});

describe('kiro agent selection', () => {
  it('writes and uses the story agent for story prompts', async () => {
    const settings = makeSettings((s) => (s.providers.kiro.command = fakes.acp));
    const task = makeTask({
      folders: [{ alias: 'proj', path: project }],
      graph: makeEntry({ type: 'question' }, 'How?', { provider: 'kiro' }),
      settings,
    });
    const req = makeRequest(task);
    req.prompt = { ...req.prompt, system: 'STORY SYSTEM', agent: 'story' };
    await kiro.run(req);
    const file = join(dataDir, 'kiro-home', '.kiro', 'agents', `${KIRO_STORY_AGENT_NAME}.json`);
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({
      name: KIRO_STORY_AGENT_NAME,
      prompt: 'STORY SYSTEM',
    });
    const [start] = (await readRecord(fakes.record)).filter((r) => r.event === 'start');
    expect(start?.args).toEqual(['acp', '--agent', KIRO_STORY_AGENT_NAME]);
  });
});
