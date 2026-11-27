import { describe, expect, it } from 'vitest';
import {
  createStoryBodySchema,
  exportFileName,
  importedConversations,
  isGeneralStoryImport,
  parseImportPayload,
  toStoryExport,
  toWorkspaceBundle,
  updateStoryBodySchema,
} from '../src';
import { chapter, story } from './story-fixtures';

const workspace = { name: 'Demo', folders: [{ alias: 'demo', path: '/repo/demo' }] };

describe('story export files', () => {
  it('parse without profileId, and a file with profileId is accepted (key ignored)', () => {
    const file = toStoryExport(story({ chapters: [chapter()] }), workspace);
    expect('profileId' in file.story).toBe(false);
    const r = parseImportPayload(JSON.parse(JSON.stringify(file)));
    expect(r.ok && r.payload.kind).toBe('story');
    const withProfile = { ...file, story: { ...file.story, profileId: 'someone' } };
    const r2 = parseImportPayload(withProfile);
    expect(r2.ok).toBe(true);
    if (r2.ok && r2.payload.kind === 'story')
      expect('profileId' in r2.payload.data.story).toBe(false);
    if (r2.ok) expect(importedConversations(r2.payload)).toEqual([]);
  });

  it('rejects files over the limits', () => {
    const file = toStoryExport(story(), workspace);
    const bad = { ...file, story: { ...file.story, question: 'x'.repeat(4001) } };
    const r = parseImportPayload(bad);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/^Invalid story file/);
  });
});

describe('general story files (M4)', () => {
  it('a story file without a workspace (or of a general story) is a general import', () => {
    const general = toStoryExport(story({ kind: 'general', workspaceId: null }), null);
    expect(general.workspace).toBeNull();
    const r = parseImportPayload(JSON.parse(JSON.stringify(general)));
    if (!r.ok) throw new Error(r.error);
    expect(isGeneralStoryImport(r.payload)).toBe(true);
    const code = parseImportPayload(toStoryExport(story(), workspace));
    expect(code.ok && isGeneralStoryImport(code.payload)).toBe(false);
    const bundle = parseImportPayload(toWorkspaceBundle([], workspace));
    expect(bundle.ok && isGeneralStoryImport(bundle.payload)).toBe(false);
  });
});
describe('bundles', () => {
  it('with and without stories', () => {
    const without = toWorkspaceBundle([], workspace);
    expect('stories' in without).toBe(false);
    expect(parseImportPayload(without).ok).toBe(true);
    const withStories = toWorkspaceBundle([], workspace, new Date(), [story()]);
    expect(withStories.stories).toHaveLength(1);
    const r = parseImportPayload(JSON.parse(JSON.stringify(withStories)));
    expect(r.ok && r.payload.kind === 'bundle' && r.payload.data.stories?.length).toBe(1);
  });
});

describe('exportFileName', () => {
  it('story names and unchanged json/md names', () => {
    expect(exportFileName('How it works', 'story')).toBe('how-it-works.codesplainer-story.json');
    expect(exportFileName('', 'story')).toBe('story.codesplainer-story.json');
    expect(exportFileName('My Talk')).toBe('my-talk.codesplainer.json');
    expect(exportFileName('My Talk', 'md')).toBe('my-talk.md');
    expect(exportFileName('', 'json')).toBe('conversation.codesplainer.json');
  });
});

describe('story request bodies', () => {
  it('derives kind and checks the workspace rule', () => {
    expect(createStoryBodySchema.parse({ workspaceId: 'w', question: ' Q ' })).toMatchObject({
      kind: 'code',
      question: 'Q',
      calibrate: true,
    });
    expect(createStoryBodySchema.safeParse({ kind: 'code', question: 'Q' }).success).toBe(false);
    expect(
      createStoryBodySchema.safeParse({ kind: 'general', workspaceId: 'w', question: 'Q' }).success,
    ).toBe(false);
    expect(createStoryBodySchema.parse({ question: 'Q' }).kind).toBe('general');
    expect(createStoryBodySchema.safeParse({ workspaceId: 'w', question: '  ' }).success).toBe(
      false,
    );
  });

  it('PATCH story needs at least one key', () => {
    const r = updateStoryBodySchema.safeParse({});
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe('Nothing to change.');
    expect(updateStoryBodySchema.safeParse({ title: 'x' }).success).toBe(true);
  });
});
