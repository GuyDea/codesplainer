/**
 * Images attached to questions: <dataDir>/attachments/<conversationId>/<attachmentId>.<ext>.
 * Graph entries only hold the metadata (GraphEntry.attachments). Unsafe ids are ignored, so a
 * path can never leave the attachments directory.
 */
import { cp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { IMAGE_EXTENSIONS, type Attachment } from '@codesplainer/shared';
import { removeFileSerialized, serialized, writeFileAtomic } from './atomic';

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

type Ref = Pick<Attachment, 'id' | 'mimeType'>;

export class AttachmentStore {
  constructor(readonly dir: string) {}

  private dirOf(conversationId: string): string | undefined {
    return SAFE_ID.test(conversationId) ? join(this.dir, conversationId) : undefined;
  }

  /** Absolute path of a stored attachment (undefined for unsafe ids). The file may not exist. */
  pathOf(conversationId: string, attachment: Ref): string | undefined {
    const dir = this.dirOf(conversationId);
    if (!dir || !SAFE_ID.test(attachment.id)) return undefined;
    return join(dir, `${attachment.id}.${IMAGE_EXTENSIONS[attachment.mimeType]}`);
  }

  async save(conversationId: string, attachment: Ref, bytes: Uint8Array): Promise<void> {
    const file = this.pathOf(conversationId, attachment);
    if (!file) throw new Error('Unsafe attachment id.');
    await serialized(file, () => writeFileAtomic(file, bytes));
  }

  /** The bytes, or null when the file is missing or the ids are unsafe. */
  async read(conversationId: string, attachment: Ref): Promise<Buffer | null> {
    const file = this.pathOf(conversationId, attachment);
    if (!file) return null;
    try {
      return await serialized(file, () => readFile(file));
    } catch {
      return null;
    }
  }

  async delete(conversationId: string, attachments: Ref[]): Promise<void> {
    await Promise.all(
      attachments.map((a) => {
        const file = this.pathOf(conversationId, a);
        return file ? removeFileSerialized(file).catch(() => undefined) : undefined;
      }),
    );
  }

  /** Delete every attachment of a conversation. */
  async removeConversation(conversationId: string): Promise<void> {
    const dir = this.dirOf(conversationId);
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }

  /** Copy every attachment of a conversation to another one (duplicate keeps attachment ids). */
  async copyConversation(fromId: string, toId: string): Promise<void> {
    const from = this.dirOf(fromId);
    const to = this.dirOf(toId);
    if (!from || !to) return;
    try {
      await cp(from, to, { recursive: true, errorOnExist: false, force: true });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
  }
}
