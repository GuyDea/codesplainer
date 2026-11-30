/**
 * Verification of story blocks against the workspace (code stories): diagram refs go through
 * resolveSpecRefs, code blocks through the RefResolver (workspace-limited, `..` and outside
 * symlinks rejected) and finalizeCodeRange, so every stored code block has a concrete, valid range.
 */
import {
  STORY_LIMITS,
  codeBlockRefSchema,
  type Block,
  type CodeBlockRef,
  type CodeRef,
  type DraftBlock,
  type Workspace,
} from '@codesplainer/shared';
import { RefResolver, resolveSpecRefs, type ResolvedRef } from '../fs/refs';
import { checkScripts } from './scripts';

const MAX = STORY_LIMITS.codeRangeLines;

/** The final range of a code block, or why it can't be shown. */
export function finalizeCodeRange(
  ref: CodeRef,
  target: ResolvedRef,
): { ref: CodeBlockRef; warning?: string } | { warning: string } {
  const path = target.rel || ref.path;
  if (target.isDir) return { warning: `Code block: ${path} is a folder` };
  const lineCount = target.lineCount;
  let start = ref.startLine;
  let end = ref.endLine;
  let warning: string | undefined;
  if (start === undefined && end === undefined) {
    start = 1;
    end = Math.min(MAX, lineCount ?? MAX);
    warning = `Code block: no lines given, showing the start of ${path}`;
  } else if (start === undefined) start = end;
  else if (end === undefined) end = start;
  let s = start as number;
  let e = end as number;
  if (e < s) [s, e] = [e, s];
  if (lineCount !== undefined) {
    if (s > lineCount) return { warning: `Code block: ${path} has only ${lineCount} lines` };
    if (e > lineCount) e = lineCount;
  } else {
    e = Math.min(e, s + MAX - 1);
  }
  if (e - s >= MAX) {
    e = s + MAX - 1;
    warning ??= `Code block: ${path} was cut to ${MAX} lines`;
  }
  const out: CodeBlockRef = {
    folder: target.folder.alias,
    path: target.rel,
    startLine: s,
    endLine: e,
  };
  if (ref.symbol) out.symbol = ref.symbol.slice(0, STORY_LIMITS.symbolChars);
  return warning ? { ref: out, warning } : { ref: out };
}

/**
 * Turn normalised draft blocks into stored blocks. Code stories resolve every ref; general stories
 * (no workspace) lose code blocks.
 */
export async function verifyBlocks(
  drafts: DraftBlock[],
  workspace: Workspace | null,
): Promise<{ blocks: Block[]; warnings: string[] }> {
  const warnings: string[] = [];
  const resolver = workspace ? new RefResolver(workspace) : undefined;
  const out: Block[] = [];
  for (const draft of drafts) {
    if (draft.type === 'diagram') {
      if (!workspace) {
        out.push(draft);
        continue;
      }
      const checked = await resolveSpecRefs(draft.spec, workspace);
      warnings.push(...checked.warnings.map((w) => `Diagram: ${w}`));
      out.push({ ...draft, spec: checked.spec });
      continue;
    }
    if (draft.type === 'html' || draft.type === 'playground') {
      // The lint already asked for a fix; a script that still doesn't parse would do nothing.
      if (!checkScripts(draft.html).ok) {
        warnings.push(`Visualisation "${draft.title}": removed, its script has a syntax error.`);
        continue;
      }
      out.push(draft);
      continue;
    }
    if (draft.type !== 'code') {
      out.push(draft);
      continue;
    }
    const path = draft.ref.path || '.';
    const target = resolver ? await resolver.resolve(draft.ref) : undefined;
    if (!target) {
      warnings.push(`Code block: ${path} not found`);
      continue;
    }
    const final = finalizeCodeRange(draft.ref, target);
    if (final.warning) warnings.push(final.warning);
    if (!('ref' in final)) continue;
    const range = final.ref;
    if (!codeBlockRefSchema.safeParse(range).success) {
      warnings.push(`Code block: ${path} has no valid range`);
      continue;
    }
    const highlight = [...new Set(draft.highlight)]
      .filter((n) => n >= range.startLine && n <= range.endLine)
      .sort((a, b) => a - b);
    out.push({
      type: 'code',
      id: draft.id,
      ref: range,
      highlight,
      ...(draft.caption ? { caption: draft.caption } : {}),
    });
  }
  // Ids stay b1…bn in order after drops.
  return { blocks: out.map((b, i) => ({ ...b, id: `b${i + 1}` })), warnings };
}
