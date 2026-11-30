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
import { AgentError, type AgentProvider } from '../../src/agents/types';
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

describe('kiro agent engine (3.x)', () => {
  const run = async (engines: boolean) => {
    if (engines) process.env.FAKE_ACP_ENGINES = '1';
    const logged: string[] = [];
    const provider = createKiroProvider({
      dataDir,
      tracker: new ProcessTracker(),
      homeDir: join(dir, 'home'),
      log: { info: (m) => void logged.push(m), warn: () => undefined, error: () => undefined },
    });
    try {
      const settings = makeSettings((s) => (s.providers.kiro.command = fakes.acp));
      const task = makeTask({
        folders: [{ alias: 'proj', path: project }],
        graph: makeEntry({ type: 'question' }, 'How?', { provider: 'kiro' }),
        settings,
      });
      await provider.run(makeRequest(task, { model: 'm-fast' }));
      await provider.run(makeRequest(task));
      const record = await readRecord(fakes.record);
      return {
        starts: record.filter((r) => r.event === 'start').map((r) => r.args),
        helps: record.filter((r) => r.event === 'help').length,
        logged,
      };
    } finally {
      delete process.env.FAKE_ACP_ENGINES;
    }
  };

  it('passes --agent-engine v2 before --agent when acp --help lists it (checked once)', async () => {
    const r = await run(true);
    expect(r.starts).toEqual([
      ['acp', '--agent-engine', 'v2', '--agent', KIRO_AGENT_NAME, '--model', 'm-fast'],
      ['acp', '--agent-engine', 'v2', '--agent', KIRO_AGENT_NAME],
    ]);
    expect(r.helps).toBe(1);
    expect(r.logged).toEqual([
      'Kiro CLI: using --agent-engine v2 (the managed read-only agent configs need the v2 engine).',
    ]);
  });

  it('leaves the arguments of an older CLI unchanged', async () => {
    const r = await run(false);
    expect(r.starts).toEqual([
      ['acp', '--agent', KIRO_AGENT_NAME, '--model', 'm-fast'],
      ['acp', '--agent', KIRO_AGENT_NAME],
    ]);
    expect(r.logged).toEqual([]);
  });
});

describe('an outdated Kiro CLI', () => {
  it('turns the service rejection into an actionable error', async () => {
    process.env.FAKE_MODE = 'unsupported';
    process.env.FAKE_KIRO_VERSION = 'kiro-cli 1.27.1';
    const provider = createKiroProvider({
      dataDir,
      tracker: new ProcessTracker(),
      homeDir: join(dir, 'home'),
    });
    try {
      const settings = makeSettings((s) => (s.providers.kiro.command = fakes.acp));
      const task = makeTask({
        folders: [{ alias: 'proj', path: project }],
        graph: makeEntry({ type: 'question' }, 'How?', { provider: 'kiro' }),
        settings,
      });
      const req = makeRequest(task);
      req.prompt = { ...req.prompt, agent: 'story' };
      const err = await provider.run(req).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AgentError);
      expect((err as AgentError).code).toBe('unavailable');
      expect((err as AgentError).message).toMatch(
        /^Kiro CLI \S+ is no longer supported by the Kiro service\. Update it with "kiro-cli update"/,
      );
    } finally {
      delete process.env.FAKE_MODE;
      delete process.env.FAKE_KIRO_VERSION;
    }
  });
});
