import { access, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AttachmentStore } from '../src/storage/attachments';
import { removeDir, tempDir } from './support';

let dir: string;
let store: AttachmentStore;
const png = { id: 'a1', mimeType: 'image/png' as const };
const jpeg = { id: 'a2', mimeType: 'image/jpeg' as const };
const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const exists = (p: string) =>
  access(p).then(
    () => true,
    () => false,
  );

beforeEach(async () => {
  dir = await tempDir('cs-attach-');
  store = new AttachmentStore(join(dir, 'attachments'));
});
afterEach(() => removeDir(dir));

describe('AttachmentStore', () => {
  it('saves and reads attachments per conversation, named by id and type', async () => {
    await store.save('c1', png, bytes);
    await store.save('c1', jpeg, Buffer.from([0xff, 0xd8, 0xff]));
    expect(await store.read('c1', png)).toEqual(bytes);
    expect(store.pathOf('c1', png)).toBe(join(dir, 'attachments', 'c1', 'a1.png'));
    expect((await readdir(join(dir, 'attachments', 'c1'))).sort()).toEqual(['a1.png', 'a2.jpg']);
    expect(await store.read('c2', png)).toBeNull();
  });

  it('ignores unsafe ids', async () => {
    expect(store.pathOf('../x', png)).toBeUndefined();
    expect(store.pathOf('c1', { id: '../../etc', mimeType: 'image/png' })).toBeUndefined();
    await expect(store.save('c1', { id: 'a/b', mimeType: 'image/png' }, bytes)).rejects.toThrow();
    expect(await store.read('..', png)).toBeNull();
    await store.removeConversation('..');
    expect(await exists(dir)).toBe(true);
  });

  it('deletes single files, whole conversations and copies conversations', async () => {
    await store.save('c1', png, bytes);
    await store.save('c1', jpeg, bytes);
    await store.delete('c1', [jpeg]);
    expect(await store.read('c1', jpeg)).toBeNull();
    expect(await store.read('c1', png)).toEqual(bytes);

    await store.copyConversation('c1', 'c2');
    expect(await store.read('c2', png)).toEqual(bytes);
    await store.copyConversation('nothing-here', 'c3'); // no attachments: no error
    expect(await exists(join(dir, 'attachments', 'c3'))).toBe(false);

    await store.removeConversation('c1');
    expect(await exists(join(dir, 'attachments', 'c1'))).toBe(false);
    expect(await store.read('c2', png)).toEqual(bytes);
  });
});
