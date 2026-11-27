import { readdir, readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultSettings, storySchema, type Conversation } from '@codesplainer/shared';
import { memoryLogger } from '../src/log';
import {
  loadJsonFile,
  serialized,
  writeFileAtomic,
  writeFileSerialized,
} from '../src/storage/atomic';
import { ConversationStore } from '../src/storage/conversations';
import { ProfileStore } from '../src/storage/profiles';
import { RunStore } from '../src/storage/runs';
import { SettingsStore } from '../src/storage/settings';
import { WorkspaceStore } from '../src/storage/workspaces';
import { removeDir, tempDir } from './support';

let dir: string;
beforeEach(async () => {
  dir = await tempDir('cs-storage-');
});
afterEach(async () => {
  await removeDir(dir);
});

function conversation(id: string, patch: Partial<Conversation> = {}): Conversation {
  const now = new Date().toISOString();
  return {
    id,
    title: 'T',
    workspaceId: 'w1',
    createdAt: now,
    updatedAt: now,
    graphs: [],
    ...patch,
  };
}

describe('atomic files', () => {
  it('writes atomically and leaves no temp files behind', async () => {
    const file = join(dir, 'nested', 'a.json');
    await writeFileAtomic(file, '{"a":1}');
    expect(await readFile(file, 'utf8')).toBe('{"a":1}');
    await writeFileAtomic(file, '{"a":2}');
    expect(await readFile(file, 'utf8')).toBe('{"a":2}');
    expect(await readdir(join(dir, 'nested'))).toEqual(['a.json']);
  });

  it('serializes writes per path (last write wins)', async () => {
    const file = join(dir, 'b.json');
    await Promise.all(Array.from({ length: 20 }, (_, i) => writeFileSerialized(file, String(i))));
    expect(await readFile(file, 'utf8')).toBe('19');
    const order: number[] = [];
    await Promise.all([
      serialized(file, async () => {
        await new Promise((r) => setTimeout(r, 20));
        order.push(1);
      }),
      serialized(file, async () => {
        order.push(2);
      }),
    ]);
    expect(order).toEqual([1, 2]);
  });

  it('moves corrupted files aside and starts fresh', async () => {
    const log = memoryLogger();
    const file = join(dir, 'c.json');
    expect(await loadJsonFile(file, (v) => v, log)).toBeUndefined();
    expect(log.lines).toEqual([]);
    await writeFile(file, '{ not json');
    expect(await loadJsonFile(file, (v) => v, log)).toBeUndefined();
    expect(log.lines[0]).toMatch(/c\.json is corrupted/);
    const names = await readdir(dir);
    expect(names.some((n) => n.startsWith('c.json.corrupt-'))).toBe(true);
    expect(names).not.toContain('c.json');
  });
});

describe('settings store', () => {
  it('starts with defaults, merges and persists updates', async () => {
    const log = memoryLogger();
    const store = await SettingsStore.open(dir, log);
    expect(store.get()).toEqual(defaultSettings());
    await store.update({ maxConcurrentJobs: 4, providers: { claude: { model: 'opus' } } });
    const again = await SettingsStore.open(dir, log);
    expect(again.get().maxConcurrentJobs).toBe(4);
    expect(again.get().providers.claude).toMatchObject({ model: 'opus', enabled: true });
    expect(again.get().providers.kiro.model).toBe('');
  });

  it('drops invalid values but keeps the rest', async () => {
    await writeFile(
      join(dir, 'settings.json'),
      JSON.stringify({
        maxConcurrentJobs: 99,
        theme: 'dark',
        providers: { codex: { extraArgs: [1] } },
      }),
    );
    const log = memoryLogger();
    const store = await SettingsStore.open(dir, log);
    expect(store.get().theme).toBe('dark');
    expect(store.get().maxConcurrentJobs).toBe(2);
    expect(store.get().providers.codex.extraArgs).toEqual([]);
    expect(log.lines.join('\n')).toMatch(/ignored invalid values/);
  });

  it('recovers from a corrupted settings file', async () => {
    await writeFile(join(dir, 'settings.json'), '<<<');
    const log = memoryLogger();
    const store = await SettingsStore.open(dir, log);
    expect(store.get()).toEqual(defaultSettings());
    expect((await readdir(dir)).some((n) => n.startsWith('settings.json.corrupt-'))).toBe(true);
  });
});

describe('workspace store', () => {
  it('persists workspaces and skips invalid entries', async () => {
    const log = memoryLogger();
    const store = await WorkspaceStore.open(dir, log);
    const now = new Date().toISOString();
    await store.put({
      id: 'w1',
      name: 'One',
      folders: [{ alias: 'a', path: '/a' }],
      createdAt: now,
      updatedAt: now,
    });
    const raw = JSON.parse(await readFile(join(dir, 'workspaces.json'), 'utf8')) as {
      workspaces: unknown[];
    };
    raw.workspaces.push({ id: 'broken' });
    await writeFile(join(dir, 'workspaces.json'), JSON.stringify(raw));
    const again = await WorkspaceStore.open(dir, log);
    expect(again.list().map((w) => w.id)).toEqual(['w1']);
    expect(log.lines.join('\n')).toMatch(/skipped 1 invalid workspace/);
  });
});

describe('conversation store', () => {
  it('loads all conversations, debounces saves and flushes', async () => {
    const log = memoryLogger();
    const store = await ConversationStore.open(dir, log, { debounceMs: 50 });
    await store.add(conversation('c1'));
    const conv = store.get('c1') as Conversation;
    conv.title = 'Renamed';
    store.save('c1');
    const file = join(dir, 'conversations', 'c1.json');
    expect(JSON.parse(await readFile(file, 'utf8')).title).toBe('T');
    await store.flush();
    expect(JSON.parse(await readFile(file, 'utf8')).title).toBe('Renamed');

    await writeFile(join(dir, 'conversations', 'bad.json'), '{"id": 1}');
    const again = await ConversationStore.open(dir, log);
    expect(again.all().map((c) => c.id)).toEqual(['c1']);
    expect(log.lines.join('\n')).toMatch(/bad\.json is corrupted/);
    expect(
      (await readdir(join(dir, 'conversations'))).some((n) => n.startsWith('bad.json.corrupt-')),
    ).toBe(true);

    await again.delete('c1');
    expect(await readdir(join(dir, 'conversations'))).not.toContain('c1.json');
  });

  it('ignores saves after close', async () => {
    const store = await ConversationStore.open(dir, memoryLogger(), { debounceMs: 5 });
    await store.add(conversation('c2'));
    await store.close();
    (store.get('c2') as Conversation).title = 'Late';
    store.save('c2');
    await new Promise((r) => setTimeout(r, 30));
    const file = join(dir, 'conversations', 'c2.json');
    expect(JSON.parse(await readFile(file, 'utf8')).title).toBe('T');
  });
});

describe('run store', () => {
  it('saves, reads and deletes raw outputs', async () => {
    const runs = new RunStore(join(dir, 'runs'));
    expect(await runs.read('g1')).toBeNull();
    await runs.save('g1', 'raw answer');
    expect(await runs.read('g1')).toBe('raw answer');
    await runs.delete('g1');
    expect(await runs.read('g1')).toBeNull();
    await mkdir(join(dir, 'runs'), { recursive: true });
    await runs.save('../escape', 'nope');
    expect(await readdir(dir)).not.toContain('escape.txt');
  });
});

describe('run store close', () => {
  it('ignores a save queued behind another operation on the same file', async () => {
    const runs = new RunStore(join(dir, 'runs'));
    let release!: () => void;
    const held = serialized(
      join(dir, 'runs', 'r1.txt'),
      () => new Promise<void>((r) => (release = r)),
    );
    const save = runs.save('r1', 'late');
    const closing = runs.close();
    await new Promise((r) => setTimeout(r, 0));
    release();
    await Promise.all([held, save, closing]);
    expect(await runs.read('r1')).toBeNull();
    await runs.save('r2', 'after close');
    expect(await runs.read('r2')).toBeNull();
  });
});

function storyFile(id: string, profileId: string) {
  const now = new Date().toISOString();
  return {
    id,
    profileId,
    kind: 'code',
    workspaceId: 'w1',
    title: 'T',
    question: 'Q?',
    createdAt: now,
    updatedAt: now,
    provider: 'mock',
    detail: 'balanced',
    phase: 'outlining',
    outline: { run: null },
  };
}

describe('profile store', () => {
  it('creates Default on first start, with private directories', async () => {
    const store = await ProfileStore.open(dir, memoryLogger());
    expect(store.list().map((p) => [p.id, p.name])).toEqual([['default', 'Default']]);
    expect(store.lastUsedId).toBe('default');
    const file = JSON.parse(await readFile(join(dir, 'profiles.json'), 'utf8'));
    expect(file).toMatchObject({ format: 'codesplainer/profiles', version: 1 });
    expect(store.space('default')?.stories.all()).toEqual([]);
    if (process.platform !== 'win32') {
      expect((await stat(join(dir, 'profiles', 'default'))).mode & 0o777).toBe(0o700);
      expect((await stat(join(dir, 'profiles.json'))).mode & 0o777).toBe(0o600);
    }
  });

  it('rebuilds a corrupt registry from the profile directories', async () => {
    await mkdir(join(dir, 'profiles', 'alice', 'stories'), { recursive: true });
    await mkdir(join(dir, 'profiles', 'default'), { recursive: true });
    await mkdir(join(dir, 'profiles', 'bad id!'), { recursive: true });
    await writeFile(join(dir, 'profiles.json'), '{ nope');
    const log = memoryLogger();
    const store = await ProfileStore.open(dir, log);
    expect(store.list().map((p) => [p.id, p.name])).toEqual([
      ['alice', 'alice'],
      ['default', 'Default'],
    ]);
    expect(store.lastUsedId).toBe('default');
    expect(log.lines.some((l) => l.includes('profiles.json is corrupted'))).toBe(true);
    expect((await readdir(dir)).some((n) => n.startsWith('profiles.json.corrupt-'))).toBe(true);
  });

  it('loads stories and quarantines corrupt ones and ones of another profile', async () => {
    const stories = join(dir, 'profiles', 'default', 'stories');
    await mkdir(stories, { recursive: true });
    await writeFile(join(stories, 's1.json'), JSON.stringify(storyFile('s1', 'default')));
    await writeFile(join(stories, 's2.json'), JSON.stringify(storyFile('s2', 'alice')));
    await writeFile(join(stories, 's3.json'), '{ broken');
    const log = memoryLogger();
    const store = await ProfileStore.open(dir, log);
    expect(
      store
        .space('default')
        ?.stories.all()
        .map((s) => s.id),
    ).toEqual(['s1']);
    const names = await readdir(stories);
    expect(names.filter((n) => n.includes('.corrupt-'))).toHaveLength(2);
    expect(log.lines.some((l) => l.includes('belongs to another profile'))).toBe(true);
  });

  it('creates, renames, detaches and removes profiles', async () => {
    const store = await ProfileStore.open(dir, memoryLogger(), { debounceMs: 5 });
    const now = new Date().toISOString();
    await store.create({ id: 'p2', name: 'Bob', createdAt: now, updatedAt: now });
    expect(store.space('p2')).toBeDefined();
    expect((await store.rename('p2', 'Robert'))?.name).toBe('Robert');
    await store.setLastUsed('p2');
    expect(store.detach('p2')).toBeDefined();
    expect(store.space('p2')).toBeUndefined();
    await store.remove('p2');
    expect(store.lastUsedId).toBe('default');
    const reopened = await ProfileStore.open(dir, memoryLogger());
    expect(reopened.list().map((p) => p.id)).toEqual(['default']);
  });
});

describe('story store', () => {
  it('saves debounced, replaces for rollback and deletes', async () => {
    const store = await ProfileStore.open(dir, memoryLogger(), { debounceMs: 5 });
    const stories = store.space('default')!.stories;
    const parsed = storySchema.parse(storyFile('s1', 'default'));
    await stories.add(parsed);
    parsed.title = 'Changed';
    stories.save('s1');
    await stories.flush();
    const onDisk = JSON.parse(await readFile(join(stories.dir, 's1.json'), 'utf8'));
    expect(onDisk.title).toBe('Changed');
    const snapshot = structuredClone(parsed);
    parsed.title = 'Mutated';
    stories.replace('s1', snapshot);
    expect(stories.get('s1')?.title).toBe('Changed');
    expect(await stories.delete('s1')).toBe(true);
    expect(await readdir(stories.dir)).toEqual([]);
  });
});
