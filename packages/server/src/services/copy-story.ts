/**
 * Copying an exported story into a profile (import): new ids for the story and every unit and
 * run, every reference rewritten through one id map per kind, sessions dropped, pending runs
 * cancelled, quizzes emptied, folder aliases of diagram and code refs remapped, agent HTML
 * sanitised again (zod limits don't strip markup). General stories (no workspace) lose code blocks
 * and diagram refs, as their normaliser would remove them.
 */
import {
  STORY_LIMITS,
  clearSpecRefs,
  isRunPending,
  mapRuns,
  sanitizeAgentHtml,
  storySchema,
  utf8Bytes,
  type Block,
  type CodeRef,
  type Story,
  type StoryExport,
} from '@codesplainer/shared';
import { newId } from '../ids';
import type { Logger } from '../log';
import { laterIso } from '../time';

export interface CopyStoryOptions {
  profileId: string;
  /** Target workspace id (code stories) or null (general stories). */
  workspaceId: string | null;
  /** Exported alias -> local alias. */
  aliasMap?: Map<string, string>;
  pendingError?: string;
  log?: Logger;
}

const REMOVED_ON_IMPORT = 'This visualisation was removed on import.';

function mapRef<T extends Pick<CodeRef, 'folder'>>(ref: T, aliasMap?: Map<string, string>): T {
  if (!aliasMap || !ref.folder) return ref;
  const alias = aliasMap.get(ref.folder);
  return alias ? { ...ref, folder: alias } : ref;
}

/** Remap aliases and re-sanitise HTML; blocks over the HTML limit are dropped. */
function copyBlocks(
  blocks: Block[],
  opts: CopyStoryOptions,
  storyId: string,
): { blocks: Block[]; dropped: number } {
  let dropped = 0;
  const out: Block[] = [];
  const general = opts.workspaceId === null;
  for (const b of blocks) {
    if (general && b.type === 'code') {
      // A general story has no codebase to show code from.
      dropped++;
      continue;
    }
    if (b.type === 'diagram' && general) {
      out.push({ ...b, spec: clearSpecRefs(b.spec).spec });
    } else if (b.type === 'diagram') {
      const spec = structuredClone(b.spec);
      for (const n of spec.nodes) n.refs = n.refs.map((r) => mapRef(r, opts.aliasMap));
      for (const e of spec.edges) if (e.refs) e.refs = e.refs.map((r) => mapRef(r, opts.aliasMap));
      out.push({ ...b, spec });
    } else if (b.type === 'code') {
      out.push({ ...b, ref: mapRef(b.ref, opts.aliasMap) });
    } else if (b.type === 'html' || b.type === 'playground') {
      const html = sanitizeAgentHtml(b.html);
      if (!html.trim() || utf8Bytes(html) > STORY_LIMITS.htmlBytes) {
        dropped++;
        opts.log?.warn(`Imported story ${storyId}: dropped a visualisation over the size limit.`);
        continue;
      }
      out.push({ ...b, html });
    } else out.push(b);
  }
  return { blocks: out.map((b, i) => ({ ...b, id: `b${i + 1}` })), dropped };
}

/** Like copyBlocks, but never leaves a unit without blocks. */
function keepNonEmpty(blocks: Block[], opts: CopyStoryOptions, storyId: string): Block[] {
  const r = copyBlocks(blocks, opts, storyId);
  return r.blocks.length ? r.blocks : [{ type: 'prose', id: 'b1', markdown: REMOVED_ON_IMPORT }];
}

export function copyStory(source: StoryExport, opts: CopyStoryOptions): Story {
  const story = structuredClone(source) as Story;
  const id = newId();
  story.id = id;
  story.profileId = opts.profileId;
  story.workspaceId = opts.workspaceId;
  story.kind = opts.workspaceId === null ? 'general' : 'code';
  story.revision = 0;
  story.updatedAt = laterIso();

  // One id map per kind, built first; every reference goes through it.
  const chapterIds = new Map<string, string>();
  for (const c of story.chapters) if (!chapterIds.has(c.id)) chapterIds.set(c.id, newId());
  const runIds = new Map<string, string>();
  mapRuns(story, (run) => void runIds.set(run.id, newId()));

  const seenChapters = new Set<string>();
  story.chapters = story.chapters.filter((c) => {
    if (seenChapters.has(c.id)) return false;
    seenChapters.add(c.id);
    return true;
  });
  for (const c of story.chapters) {
    c.id = chapterIds.get(c.id) as string;
    c.quizzes = [];
    if (c.needsInput) c.needsInput.id = newId();
    if (c.content) c.content.blocks = keepNonEmpty(c.content.blocks, opts, id);
    for (const f of c.followUps) {
      f.id = newId();
      if (f.answer) f.answer.blocks = keepNonEmpty(f.answer.blocks, opts, id);
    }
    for (const u of c.catchUps) {
      u.id = newId();
      delete u.quizQuestionId;
      if (u.blocks) u.blocks = keepNonEmpty(u.blocks, opts, id);
    }
  }
  for (const r of story.calibration.rounds) r.id = newId();
  for (const a of story.assumptions) {
    a.id = newId();
    if (a.scope !== 'story') a.scope = chapterIds.get(a.scope) ?? 'story';
  }
  mapRuns(story, (run) => {
    const next = { ...run, id: runIds.get(run.id) ?? newId() };
    delete next.session;
    next.activity = [];
    if (isRunPending(next)) {
      next.status = 'cancelled';
      next.error = opts.pendingError ?? 'Not finished when exported.';
    }
    return next;
  });
  const current = story.currentChapterId ? chapterIds.get(story.currentChapterId) : undefined;
  story.currentChapterId = current ?? story.chapters[0]?.id ?? null;
  return storySchema.parse(story);
}
