/**
 * Lenient normalisers for story agent answers, in the `normalizeGraphSpec` style: common wrappers
 * are unwrapped, synonyms accepted, text squished and clipped to the limits with warnings, empty
 * parts dropped. They never throw. The same functions back the providers' `validate` (so the
 * single repair round fixes invalid answers) and the server's apply step.
 */
import { normalizeGraphSpec, parseRefs, type CodeRef, type GraphSpec } from './graph';
import { conceptKey, LEVELS, type Concept, type Level } from './knowledge';
import {
  blockCaps,
  capKind,
  toSnippetLanguage,
  type Block,
  type BlockScopeLimits,
  type BlockType,
} from './story-blocks';
import {
  clickSpec,
  namesAny,
  publicIds,
  shuffleSeeded,
  widgetValueSchema,
  type QuizKey,
  type QuizKind,
  type QuizQuestion,
  type QuizVerdict,
  type WidgetCheck,
  type WidgetValue,
} from './quiz';
import { STORY_LIMITS, utf8Bytes } from './story-limits';
import type { CalibrationQuestion, StoryKind } from './story';
import { squish } from './text';
import type { DetailLevel } from './kinds';

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

export type NormalizeStoryResult<T> =
  { ok: true; value: T; warnings: string[] } | { ok: false; error: string; warnings: string[] };

export interface StoryNormalizeContext {
  kind: StoryKind;
  detail?: DetailLevel;
  /** Mid-story questions are accepted only while the chapter hasn't asked before. */
  allowQuestions?: boolean;
  /** Concept keys confirmed in the learner's profile (questions about them are dropped unless they drill down). */
  confirmedKeys?: ReadonlySet<string>;
  /** Questions the story's calibration already asked (the story total stays ≤ 12). */
  askedCount?: number;
  /** Prefix of this round's question ids ("r2" → r2q1, r2q2, …). */
  questionIdPrefix?: string;
  /** Question ids of earlier rounds (valid `parentQuestionId` values). */
  knownQuestionIds?: ReadonlySet<string>;
  /** Quiz runs: fallback concept and question count. */
  quiz?: QuizContext;
}

// ---- small helpers ---------------------------------------------------------------------------

function pick(obj: Json, keys: readonly string[]): unknown {
  for (const k of keys) {
    const v = obj[k];
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return undefined;
}

function has(obj: Json, keys: readonly string[]): boolean {
  return keys.some((k) => obj[k] !== undefined);
}

function str(v: unknown): string | undefined {
  if (typeof v === 'string') {
    const s = squish(v);
    return s || undefined;
  }
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return undefined;
}

/** Multi-line text (markdown, code): trimmed, line endings normalised, not squished. */
function text(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.replace(/\r\n?/g, '\n').trim();
  return t || undefined;
}

function rawText(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  return v.trim() ? v : undefined;
}

function bool(v: unknown): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') return ['true', 'yes', '1'].includes(v.trim().toLowerCase());
  return false;
}

function arr(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  if (v === undefined || v === null || v === '') return [];
  return [v];
}

function int(v: unknown): number | undefined {
  const n = typeof v === 'string' ? Number.parseInt(v, 10) : v;
  return typeof n === 'number' && Number.isFinite(n) ? Math.round(n) : undefined;
}

const WRAPPERS = [
  'result',
  'data',
  'output',
  'answer',
  'response',
  'story',
  'chapter',
  'outline',
  'structured_output',
  'structuredOutput',
];

/** Parse a JSON string and descend into wrapper objects until one has any of `keys`. */
function unwrap(raw: unknown, keys: readonly string[], depth = 0): Json | undefined {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return undefined;
    }
  }
  if (!isObj(value)) return undefined;
  if (has(value, keys) || depth > 3) return value;
  for (const w of WRAPPERS) {
    const inner = value[w];
    if (isObj(inner) || typeof inner === 'string') {
      const found = unwrap(inner, keys, depth + 1);
      if (found && has(found, keys)) return found;
    }
  }
  return value;
}

function words(value: string): string[] {
  return value.split(' ').filter(Boolean);
}

/** Clip to `max` words (adds "…"), recording a warning. */
function clipWords(value: string, max: number, what: string, warnings: string[]): string {
  const w = words(value);
  if (w.length <= max) return value;
  warnings.push(`${what} was longer than ${max} words; clipped.`);
  return `${w
    .slice(0, max)
    .join(' ')
    .replace(/[\s,;:.-]+$/, '')}…`;
}

function clipChars(value: string, max: number, what: string, warnings: string[]): string {
  if (value.length <= max) return value;
  warnings.push(`${what} was longer than ${max} characters; clipped.`);
  return `${value.slice(0, max - 1).trimEnd()}…`;
}

/**
 * Clip markdown to `max` chars at a paragraph boundary when one is in the second half, else at a
 * line break or sentence end, else at a word. The result is always ≤ max.
 */
export function clipAtParagraph(value: string, max: number): string {
  if (value.length <= max) return value;
  if (max <= 1) return value.slice(0, Math.max(0, max));
  const room = value.slice(0, max - 1);
  const candidates = [room.lastIndexOf('\n\n'), room.lastIndexOf('\n')];
  const sentence = Math.max(room.lastIndexOf('. '), room.lastIndexOf('! '), room.lastIndexOf('? '));
  if (sentence > 0) candidates.push(sentence + 1);
  candidates.push(room.lastIndexOf(' '));
  const cut = candidates.find((i) => i > max / 2) ?? room.length;
  return `${room.slice(0, cut).trimEnd()}…`;
}

// ---- HTML ------------------------------------------------------------------------------------

/** Bounded tag scan (linear: every alternative starts with a different character). */
const TAG_BODY = `(?:[^>"']|"[^"]{0,2048}"|'[^']{0,2048}'){0,2048}`;
const META_RE = new RegExp(`<meta\\b${TAG_BODY}>?`, 'gi');
const BASE_RE = new RegExp(`<base\\b${TAG_BODY}>?`, 'gi');
const LINK_RE = new RegExp(`<link\\b${TAG_BODY}>?`, 'gi');

/** `<` starting a meta/base/link tag name (used to neutralise input that never settles). */
const TAG_START_RE = /<(?=(?:meta|base|link)\b)/gi;
const SANITIZE_PASSES = 8;

function sanitizePass(html: string): string {
  return html
    .replace(META_RE, (tag) => (/http-equiv/i.test(tag) ? '' : tag))
    .replace(BASE_RE, '')
    .replace(LINK_RE, '');
}

/**
 * Second layer for agent HTML (the sandbox and its CSP are the boundary): removes every
 * `<meta http-equiv>` (refresh, CSP, …), `<base>` and `<link>` tag, also inside comments.
 * Passes repeat until the output stops changing, so a removal can't rebuild a tag
 * (`<me<meta http-equiv>ta http-equiv=…>`). Input still changing after a few passes is
 * adversarial: every remaining `<meta`, `<base` and `<link` is then turned into text (`&lt;`),
 * which can't form a tag again.
 */
export function sanitizeAgentHtml(html: string): string {
  let current = html;
  for (let pass = 0; pass < SANITIZE_PASSES; pass++) {
    const next = sanitizePass(current);
    if (next === current) return current;
    current = next;
  }
  return current.replace(TAG_START_RE, '&lt;');
}

// ---- concepts --------------------------------------------------------------------------------

export interface AssumptionDecl {
  key: string;
  label: string;
  level: Level;
  treatment: 'skipped' | 'abbreviated';
}

export interface InferenceDecl {
  key: string;
  label: string;
  level: Level;
  otherOf: string | null;
}

const LEVEL_SYNONYMS: Record<string, Level> = {
  none: 'none',
  never: 'none',
  unknown: 'none',
  beginner: 'idea',
  idea: 'idea',
  basic: 'idea',
  familiar: 'idea',
  aware: 'idea',
  used: 'used',
  intermediate: 'used',
  working: 'used',
  expert: 'expert',
  advanced: 'expert',
  well: 'expert',
};

function toLevel(v: unknown, fallback: Level): Level {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  if ((LEVELS as readonly string[]).includes(s)) return s as Level;
  return LEVEL_SYNONYMS[s] ?? fallback;
}

function conceptLabel(value: string): string {
  const w = words(squish(value));
  const label = w.slice(0, STORY_LIMITS.conceptLabelWords).join(' ');
  return label.length > STORY_LIMITS.conceptLabelChars
    ? label.slice(0, STORY_LIMITS.conceptLabelChars).trimEnd()
    : label;
}

function toConcept(v: unknown): Concept | undefined {
  if (typeof v === 'string') {
    const label = str(v);
    return label ? { key: conceptKey(label), label: conceptLabel(label) } : undefined;
  }
  if (!isObj(v)) return undefined;
  const rawLabel = str(pick(v, ['label', 'name', 'title', 'concept', 'conceptLabel', 'key']));
  if (!rawLabel) return undefined;
  const label = conceptLabel(rawLabel);
  const key = conceptKey(str(pick(v, ['key', 'conceptKey', 'id'])) ?? label);
  return { key, label };
}

function conceptList(v: unknown, what: string, warnings: string[]): Concept[] {
  const out: Concept[] = [];
  const seen = new Set<string>();
  for (const item of arr(v)) {
    const c = toConcept(item);
    if (!c || seen.has(c.key)) continue;
    seen.add(c.key);
    out.push(c);
  }
  if (out.length > STORY_LIMITS.explains) {
    warnings.push(`${what}: kept the first ${STORY_LIMITS.explains} of ${out.length} concepts.`);
    out.length = STORY_LIMITS.explains;
  }
  return out;
}

function assumptionList(v: unknown, warnings: string[]): AssumptionDecl[] {
  const out: AssumptionDecl[] = [];
  const seen = new Set<string>();
  for (const item of arr(v)) {
    const c = toConcept(item);
    if (!c || seen.has(c.key)) continue;
    seen.add(c.key);
    const o = isObj(item) ? item : {};
    const t = String(o.treatment ?? '').toLowerCase();
    out.push({
      ...c,
      level: toLevel(o.level, 'used'),
      treatment: t.startsWith('skip') ? 'skipped' : 'abbreviated',
    });
  }
  if (out.length > STORY_LIMITS.assumes) {
    warnings.push(`Assumptions: kept the first ${STORY_LIMITS.assumes} of ${out.length}.`);
    out.length = STORY_LIMITS.assumes;
  }
  return out;
}

function inferenceList(v: unknown): InferenceDecl[] {
  const out: InferenceDecl[] = [];
  for (const item of arr(v)) {
    const c = toConcept(item);
    if (!c) continue;
    const o = isObj(item) ? item : {};
    out.push({ ...c, level: toLevel(o.level, 'idea'), otherOf: str(o.otherOf) ?? null });
  }
  return out.slice(0, STORY_LIMITS.assumes);
}

const ASSUMES_KEYS = ['assumes', 'assumptions', 'prerequisites', 'assumedKnowledge'];
const EXPLAINS_KEYS = ['explains', 'concepts', 'teaches', 'explainedConcepts'];

function declarations(root: Json, warnings: string[]) {
  const declared = has(root, ASSUMES_KEYS) || has(root, EXPLAINS_KEYS);
  if (!declared) warnings.push('The agent declared no assumptions.');
  return {
    assumes: assumptionList(pick(root, ASSUMES_KEYS), warnings),
    explains: conceptList(pick(root, EXPLAINS_KEYS), 'Explains', warnings),
    inferences: inferenceList(root.inferences),
  };
}

// ---- outline ---------------------------------------------------------------------------------

export interface OutlineChapterDraft {
  title: string;
  goal: string;
  why: string;
  assumes: AssumptionDecl[];
  explains: Concept[];
}

export interface OutlineDraft {
  title?: string;
  summary?: string;
  prerequisites: AssumptionDecl[];
  chapters: OutlineChapterDraft[];
  inferences: InferenceDecl[];
}

const CHAPTER_LIST_KEYS = ['chapters', 'steps', 'parts', 'sections', 'lessons'];

export function normalizeOutline(
  raw: unknown,
  _ctx: StoryNormalizeContext,
): NormalizeStoryResult<OutlineDraft> {
  const warnings: string[] = [];
  const root = unwrap(raw, CHAPTER_LIST_KEYS);
  if (!root) return { ok: false, error: 'Not a JSON object.', warnings };
  const chapters: OutlineChapterDraft[] = [];
  arr(pick(root, CHAPTER_LIST_KEYS)).forEach((item, i) => {
    const o = isObj(item) ? item : typeof item === 'string' ? { title: item } : undefined;
    const title = o && str(pick(o, ['title', 'name', 'heading', 'label']));
    if (!o || !title) return;
    const goal = str(pick(o, ['goal', 'objective', 'aim', 'summary', 'description']));
    if (!goal) {
      warnings.push(`Chapter ${i + 1} had no goal; dropped.`);
      return;
    }
    const why = str(pick(o, ['why', 'rationale', 'whyItMatters', 'why_it_matters', 'reason']));
    const n = `Chapter ${i + 1}`;
    const chapterWarnings: string[] = [];
    chapters.push({
      title: clipChars(
        clipWords(title, STORY_LIMITS.chapterTitleWords, `${n} title`, warnings),
        STORY_LIMITS.chapterTitleChars,
        `${n} title`,
        warnings,
      ),
      goal: clipChars(
        clipWords(goal, STORY_LIMITS.goalWords, `${n} goal`, warnings),
        STORY_LIMITS.goalChars,
        `${n} goal`,
        warnings,
      ),
      why: clipChars(
        clipWords(why ?? goal, STORY_LIMITS.whyWords, `${n} why`, warnings),
        STORY_LIMITS.goalChars,
        `${n} why`,
        warnings,
      ),
      assumes: assumptionList(pick(o, ASSUMES_KEYS), chapterWarnings),
      explains: conceptList(pick(o, EXPLAINS_KEYS), `${n} explains`, chapterWarnings),
    });
    warnings.push(...chapterWarnings);
  });
  if (chapters.length < STORY_LIMITS.chaptersMin)
    return {
      ok: false,
      error: `The outline needs at least ${STORY_LIMITS.chaptersMin} chapters with a title and a goal (got ${chapters.length}).`,
      warnings,
    };
  if (chapters.length > STORY_LIMITS.chaptersMax) {
    warnings.push(
      `The outline had ${chapters.length} chapters; kept the first ${STORY_LIMITS.chaptersMax}.`,
    );
    chapters.length = STORY_LIMITS.chaptersMax;
  }
  const title = str(pick(root, ['title', 'name', 'storyTitle']));
  const summary = str(pick(root, ['summary', 'description', 'overview']));
  return {
    ok: true,
    value: {
      ...(title
        ? {
            title: clipChars(
              clipWords(title, STORY_LIMITS.titleWords, 'Title', warnings),
              STORY_LIMITS.titleChars,
              'Title',
              warnings,
            ),
          }
        : {}),
      ...(summary
        ? {
            summary: clipChars(summary, STORY_LIMITS.outlineSummaryChars, 'Summary', warnings),
          }
        : {}),
      prerequisites: assumptionList(pick(root, ['prerequisites', 'assumes']), warnings),
      chapters,
      inferences: inferenceList(root.inferences),
    },
    warnings,
  };
}

// ---- blocks ----------------------------------------------------------------------------------

/** A code block before verification: the ref may still lack lines or a folder. */
export interface DraftCodeBlock {
  type: 'code';
  id: string;
  ref: CodeRef;
  caption?: string;
  highlight: number[];
}
export type DraftBlock = Exclude<Block, { type: 'code' }> | DraftCodeBlock;
type NoId<T> = T extends unknown ? Omit<T, 'id'> : never;
type DraftBlockNoId = NoId<DraftBlock>;

const TYPE_SYNONYMS: Record<string, BlockType> = {
  prose: 'prose',
  text: 'prose',
  markdown: 'prose',
  paragraph: 'prose',
  explanation: 'prose',
  diagram: 'diagram',
  graph: 'diagram',
  code: 'code',
  coderef: 'code',
  excerpt: 'code',
  snippet: 'snippet',
  example: 'snippet',
  html: 'html',
  visualization: 'html',
  visualisation: 'html',
  chart: 'html',
  playground: 'playground',
  interactive: 'playground',
  widget: 'playground',
};

function nonEmptyDiagram(v: unknown): boolean {
  return isObj(v) && Array.isArray(v.nodes) && v.nodes.length > 0;
}

function nonEmptyRef(v: unknown): boolean {
  if (typeof v === 'string') return v.trim() !== '';
  return isObj(v) && typeof v.path === 'string' && v.path.trim() !== '';
}

function inferType(b: Json): BlockType | undefined {
  const explicit = TYPE_SYNONYMS[String(pick(b, ['type', 'kind']) ?? '').toLowerCase()];
  if (explicit) return explicit;
  if (nonEmptyDiagram(b.diagram) || nonEmptyDiagram(b.spec) || nonEmptyDiagram(b)) return 'diagram';
  if (nonEmptyRef(b.ref)) return 'code';
  const html = rawText(pick(b, ['html', 'markup', 'document']));
  if (html && str(b.instructions)) return 'playground';
  if (html) return 'html';
  if (rawText(b.code)) return 'snippet';
  if (text(pick(b, ['markdown', 'text', 'body']))) return 'prose';
  return undefined;
}

function clampHeight(v: unknown): number {
  const n = int(v);
  if (n === undefined || n <= 0) return STORY_LIMITS.htmlHeightDefault;
  return Math.min(STORY_LIMITS.htmlHeightMax, Math.max(STORY_LIMITS.htmlHeightMin, n));
}

function cutSnippet(code: string, warnings: string[]): string {
  let out = code;
  const lines = out.split('\n');
  if (lines.length > STORY_LIMITS.snippetLines) {
    out = lines.slice(0, STORY_LIMITS.snippetLines).join('\n');
    warnings.push(`Snippet had ${lines.length} lines; cut to ${STORY_LIMITS.snippetLines}.`);
  }
  if (out.length > STORY_LIMITS.snippetChars) {
    const nl = out.lastIndexOf('\n', STORY_LIMITS.snippetChars);
    out = out.slice(0, nl > STORY_LIMITS.snippetChars / 2 ? nl : STORY_LIMITS.snippetChars);
    warnings.push(`Snippet was longer than ${STORY_LIMITS.snippetChars} characters; cut.`);
  }
  return out.trimEnd();
}

/** The one warning of a general story's answer whose diagrams carried code refs. */
export const GENERAL_REFS_WARNING = 'Removed code refs (general story)';

/** A diagram without node and edge refs (general stories have no codebase to point at). */
export function clearSpecRefs(spec: GraphSpec): { spec: GraphSpec; removed: boolean } {
  let removed = false;
  const nodes = spec.nodes.map((n) => {
    if (!n.refs.length) return n;
    removed = true;
    return { ...n, refs: [] };
  });
  const edges = spec.edges.map((e) => {
    if (e.refs === undefined) return e;
    removed = true;
    const { refs: _refs, ...rest } = e;
    return rest;
  });
  return { spec: { ...spec, nodes, edges }, removed };
}

/** Per-list state of normalizeBlocks: the story kind and whether refs were removed. */
interface BlockState {
  general: boolean;
  refsRemoved: boolean;
}

/** One raw block → a draft block without id (or a warning). */
function normalizeBlock(
  item: unknown,
  warnings: string[],
  state: BlockState = { general: false, refsRemoved: false },
): DraftBlockNoId | undefined {
  if (typeof item === 'string') {
    const md = text(item);
    return md ? { type: 'prose', markdown: md } : undefined;
  }
  if (!isObj(item)) return undefined;
  const type = inferType(item);
  switch (type) {
    case 'prose': {
      const md = text(pick(item, ['markdown', 'text', 'body', 'content']));
      if (!md) return undefined;
      if (md.length > STORY_LIMITS.proseChars)
        warnings.push(
          `A prose block was longer than ${STORY_LIMITS.proseChars} characters; clipped.`,
        );
      return { type: 'prose', markdown: clipAtParagraph(md, STORY_LIMITS.proseChars) };
    }
    case 'diagram': {
      const input = nonEmptyDiagram(item.diagram)
        ? item.diagram
        : nonEmptyDiagram(item.spec)
          ? item.spec
          : item;
      const r = normalizeGraphSpec(input);
      if (!r.ok) {
        warnings.push(`Diagram: ${r.error} The diagram was dropped.`);
        warnings.push(...r.warnings.map((w) => `Diagram: ${w}`));
        return undefined;
      }
      warnings.push(...r.warnings.map((w) => `Diagram: ${w}`));
      if (!state.general) return { type: 'diagram', spec: r.spec };
      const cleared = clearSpecRefs(r.spec);
      if (cleared.removed) state.refsRemoved = true;
      return { type: 'diagram', spec: cleared.spec };
    }
    case 'code': {
      if (state.general) {
        // General stories have no codebase: inline code becomes an illustrative snippet.
        const code = rawText(pick(item, ['code', 'source']));
        if (!code) {
          warnings.push('Code block: dropped, a general story has no codebase.');
          return undefined;
        }
        warnings.push(
          'Code block: shown as an illustrative snippet, a general story has no codebase.',
        );
        const caption = str(item.caption);
        return {
          type: 'snippet',
          language: toSnippetLanguage(pick(item, ['language', 'lang'])),
          code: cutSnippet(code.replace(/\r\n?/g, '\n').replace(/^\n+/, ''), warnings),
          ...(caption
            ? { caption: clipChars(caption, STORY_LIMITS.captionChars, 'Caption', warnings) }
            : {}),
        };
      }
      const ref = parseRefs(item.ref ?? item, 1)[0];
      if (!ref || !ref.path) {
        warnings.push('Code block: no file path; dropped.');
        return undefined;
      }
      const highlight = arr(item.highlight)
        .map(int)
        .filter((n): n is number => n !== undefined && n >= 1)
        .slice(0, STORY_LIMITS.codeRangeLines);
      const caption = str(item.caption);
      return {
        type: 'code',
        ref,
        highlight,
        ...(caption
          ? { caption: clipChars(caption, STORY_LIMITS.captionChars, 'Caption', warnings) }
          : {}),
      };
    }
    case 'snippet': {
      const code = rawText(item.code);
      if (!code) return undefined;
      const caption = str(item.caption);
      return {
        type: 'snippet',
        language: toSnippetLanguage(pick(item, ['language', 'lang'])),
        code: cutSnippet(code.replace(/\r\n?/g, '\n').replace(/^\n+/, ''), warnings),
        ...(caption
          ? { caption: clipChars(caption, STORY_LIMITS.captionChars, 'Caption', warnings) }
          : {}),
      };
    }
    case 'html':
    case 'playground': {
      const source = rawText(pick(item, ['html', 'markup', 'document']));
      if (!source) return undefined;
      const html = sanitizeAgentHtml(source);
      const kind = type === 'html' ? 'visualisation' : 'playground';
      if (utf8Bytes(html) > STORY_LIMITS.htmlBytes) {
        warnings.push(`A ${kind} was larger than 64 KiB and was dropped.`);
        return undefined;
      }
      const title = clipChars(
        str(item.title) ?? (type === 'html' ? 'Visualisation' : 'Playground'),
        STORY_LIMITS.htmlTitleChars,
        'Title',
        warnings,
      );
      const height = clampHeight(item.height);
      if (type === 'html') return { type: 'html', title, html, height };
      const instructions = str(item.instructions);
      return {
        type: 'playground',
        title,
        html,
        height,
        ...(instructions
          ? {
              instructions: clipChars(
                instructions,
                STORY_LIMITS.instructionsChars,
                'Instructions',
                warnings,
              ),
            }
          : {}),
      };
    }
    default:
      return undefined;
  }
}

const TYPE_NAMES = {
  prose: 'prose',
  diagram: 'diagram',
  code: 'code',
  snippet: 'snippet',
  html: 'visualisation/playground',
} as const;

/**
 * Normalise a block list: per-type caps, then the total block cap, then the prose budget (clipped
 * at paragraph boundaries). Ids are assigned `b1…bn`.
 */
export function normalizeBlocks(
  raw: unknown,
  scope: BlockScopeLimits,
  kind: StoryKind = 'code',
): { blocks: DraftBlock[]; warnings: string[] } {
  const warnings: string[] = [];
  const caps = blockCaps(scope);
  const counts = { prose: 0, diagram: 0, code: 0, snippet: 0, html: 0 };
  const dropped = new Set<keyof typeof counts>();
  const kept: DraftBlockNoId[] = [];
  const state: BlockState = { general: kind === 'general', refsRemoved: false };
  for (const item of arr(raw)) {
    const b = normalizeBlock(item, warnings, state);
    if (!b) continue;
    const k = capKind(b.type);
    if (k !== 'prose' && counts[k] >= caps[k]) {
      dropped.add(k);
      continue;
    }
    counts[k]++;
    kept.push(b);
  }
  if (state.refsRemoved) warnings.push(GENERAL_REFS_WARNING);
  for (const k of dropped)
    warnings.push(`Dropped surplus ${TYPE_NAMES[k]} blocks (max ${caps[k]}).`);
  if (kept.length > caps.blocks) {
    warnings.push(`The answer had ${kept.length} blocks; kept the first ${caps.blocks}.`);
    kept.length = caps.blocks;
  }
  let budget = caps.prose;
  let clipped = false;
  const blocks: DraftBlock[] = [];
  for (const b of kept) {
    if (b.type === 'prose') {
      if (budget <= 1) {
        clipped = true;
        continue;
      }
      const md = clipAtParagraph(b.markdown, budget);
      if (md !== b.markdown) clipped = true;
      budget -= md.length;
      blocks.push({ ...b, markdown: md, id: `b${blocks.length + 1}` });
    } else blocks.push({ ...b, id: `b${blocks.length + 1}` });
  }
  if (clipped)
    warnings.push(`The text was longer than ${caps.prose} characters in total; clipped.`);
  return { blocks, warnings };
}

// ---- chapter, follow-up and catch-up answers ---------------------------------------------------

export interface ChapterContentDraft {
  summary?: string;
  keyPoints: string[];
  blocks: DraftBlock[];
  suggestQuiz: boolean;
}

export type ChapterAnswerDraft =
  | {
      status: 'content';
      content: ChapterContentDraft;
      assumes: AssumptionDecl[];
      explains: Concept[];
      inferences: InferenceDecl[];
    }
  | { status: 'questions'; questions: CalibrationQuestion[]; inferences: InferenceDecl[] };

const BLOCK_LIST_KEYS = ['blocks', 'content', 'sections'];

/** The raw block list, also when nested as `{ content: { blocks } }`. */
function blockListOf(root: Json): unknown[] {
  const v = pick(root, BLOCK_LIST_KEYS);
  if (isObj(v) && Array.isArray(v.blocks)) return v.blocks;
  return arr(v);
}

function keyPoints(v: unknown, warnings: string[]): string[] {
  const all = arr(v)
    .map(str)
    .filter((s): s is string => !!s);
  if (all.length > STORY_LIMITS.keyPoints)
    warnings.push(`Kept the first ${STORY_LIMITS.keyPoints} of ${all.length} key points.`);
  return all
    .slice(0, STORY_LIMITS.keyPoints)
    .map((k) =>
      clipChars(
        clipWords(k, STORY_LIMITS.keyPointWords, 'A key point', warnings),
        STORY_LIMITS.keyPointChars,
        'A key point',
        warnings,
      ),
    );
}

// ---- calibration questions ---------------------------------------------------------------------

const QUESTION_LIST_KEYS = ['questions', 'items', 'ask'];

/** A level option value; null, '' and unknown words mean "no level" (option-specific choices). */
function optionalLevel(v: unknown): Level | undefined {
  if (v === null || v === undefined) return undefined;
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  if (!s) return undefined;
  if ((LEVELS as readonly string[]).includes(s)) return s as Level;
  return LEVEL_SYNONYMS[s];
}

function optionConcept(o: Json): Concept | undefined {
  if (o.concept !== undefined && o.concept !== null) return toConcept(o.concept);
  const label = str(o.conceptLabel);
  const key = str(o.conceptKey);
  if (!label && !key) return undefined;
  const l = conceptLabel(label ?? key ?? '');
  return l ? { key: conceptKey(key ?? l), label: l } : undefined;
}

/** A "None of these" option: it has no level (so it records nothing about the learner). */
export const isNoneOption = (o: { level?: Level }): boolean => !o.level;

const SINGLE_KINDS = new Set(['single', 'one', 'single-choice', 'radio', 'pick-one']);
const MULTI_KINDS = new Set([
  'multi',
  'multiple',
  'multi-select',
  'multiselect',
  'multiple-choice',
  'checkbox',
  'checkboxes',
  'many',
  'pick-all',
]);

/**
 * The question kind: an explicit one, else multi for option-specific questions ("Which of these
 * have you used?": every option with a level names its own concept, at least two distinct ones;
 * options without a level are "None of these"), else single.
 */
function calibrationKind(
  raw: unknown,
  options: CalibrationQuestion['options'],
): CalibrationQuestion['kind'] {
  const word = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-');
  if (SINGLE_KINDS.has(word)) return 'single';
  if (MULTI_KINDS.has(word)) return 'multi';
  const levelled = options.filter((o) => !isNoneOption(o));
  const keys = new Set(levelled.flatMap((o) => (o.concept ? [o.concept.key] : [])));
  return keys.size >= 2 && levelled.every((o) => o.concept) ? 'multi' : 'single';
}

/** The concept every option shares, if any. */
function sharedOptionConcept(options: CalibrationQuestion['options']): Concept | undefined {
  const first = options[0]?.concept;
  return first && options.every((o) => o.concept?.key === first.key) ? first : undefined;
}

interface RawQuestion {
  agentId?: string;
  parent?: string;
  question: Omit<CalibrationQuestion, 'id' | 'parentQuestionId'>;
}

/** Structurally valid questions (text, concept, 2-6 options), in order. */
function structuralQuestions(v: unknown, warnings: string[]): RawQuestion[] {
  const out: RawQuestion[] = [];
  arr(v).forEach((item, i) => {
    if (!isObj(item)) return;
    const n = `Question ${i + 1}`;
    const textValue = str(pick(item, ['text', 'question', 'prompt']));
    if (!textValue) {
      warnings.push(`${n}: no text or concept; dropped.`);
      return;
    }
    const seen = new Set<string>();
    const options: CalibrationQuestion['options'] = [];
    for (const o of arr(item.options)) {
      const obj = isObj(o) ? o : {};
      const label = isObj(o) ? str(pick(o, ['label', 'text', 'name'])) : str(o);
      if (!label) continue;
      const clipped = label.slice(0, STORY_LIMITS.calibrationOptionChars);
      if (seen.has(clipped.toLowerCase())) continue;
      seen.add(clipped.toLowerCase());
      const level = optionalLevel(obj.level);
      const oc = optionConcept(obj);
      options.push({
        id: `o${options.length + 1}`,
        label: clipped,
        ...(level ? { level } : {}),
        ...(oc ? { concept: oc } : {}),
      });
    }
    if (options.length < STORY_LIMITS.calibrationOptionsMin) {
      warnings.push(`${n}: fewer than ${STORY_LIMITS.calibrationOptionsMin} options; dropped.`);
      return;
    }
    if (options.length > STORY_LIMITS.calibrationOptionsMax) {
      warnings.push(`${n}: kept the first ${STORY_LIMITS.calibrationOptionsMax} options.`);
      options.length = STORY_LIMITS.calibrationOptionsMax;
    }
    // The question's concept: declared (an object, or conceptKey/conceptLabel at question level),
    // else the one all options share, else the question text.
    const concept = (toConcept(item.concept) ??
      optionConcept(item) ??
      sharedOptionConcept(options) ??
      toConcept(textValue)) as Concept;
    const why = str(pick(item, ['why', 'reason', 'rationale']));
    out.push({
      agentId: str(item.id),
      parent: str(pick(item, ['parentQuestionId', 'parentId', 'parent'])),
      question: {
        concept,
        text: clipChars(textValue, STORY_LIMITS.calibrationQuestionChars, `${n} text`, warnings),
        kind: calibrationKind(item.kind ?? item.type, options),
        options,
        ...(why
          ? { why: clipChars(why, STORY_LIMITS.calibrationWhyChars, `${n} why`, warnings) }
          : {}),
      },
    });
  });
  return out;
}

/** Final ids (`<prefix>q<k>`) and parent references (earlier rounds or this round). */
function assignQuestionIds(raw: RawQuestion[], ctx: StoryNormalizeContext): CalibrationQuestion[] {
  const prefix = ctx.questionIdPrefix ?? '';
  const known = ctx.knownQuestionIds ?? new Set<string>();
  const local = new Map<string, string>();
  raw.forEach((r, i) => {
    if (r.agentId && !local.has(r.agentId)) local.set(r.agentId, `${prefix}q${i + 1}`);
  });
  return raw.map((r, i) => {
    const id = `${prefix}q${i + 1}`;
    const parent =
      r.parent && known.has(r.parent)
        ? r.parent
        : r.parent && local.get(r.parent) !== id
          ? (local.get(r.parent) ?? null)
          : null;
    return { id, ...r.question, parentQuestionId: parent };
  });
}

/** Drop questions about concepts the learner confirmed (unless they drill into a parent). */
function dropConfirmed(raw: RawQuestion[], ctx: StoryNormalizeContext): RawQuestion[] {
  const confirmed = ctx.confirmedKeys;
  if (!confirmed?.size) return raw;
  const known = ctx.knownQuestionIds ?? new Set<string>();
  const agentIds = new Set(raw.map((r) => r.agentId).filter(Boolean));
  return raw.filter(
    (r) =>
      !confirmed.has(r.question.concept.key) ||
      (!!r.parent && (known.has(r.parent) || agentIds.has(r.parent))),
  );
}

export const CONFIRMED_SKIP_WARNING = 'Skipped questions about concepts you already confirmed.';
export const QUESTION_CAP_WARNING = 'The warm-up question limit was reached.';

export interface CalibrationDraft {
  outcome: 'ask' | 'ready';
  questions: CalibrationQuestion[];
  inferences: InferenceDecl[];
}

/**
 * A calibration round's answer: `ready`, or `ask` with 1-5 questions. `ready` with questions is
 * treated as `ask`. An `ask` without a structurally valid question is invalid (repair round);
 * when the confirmed-concept filter or the story's 12-question cap leaves nothing, the round is
 * `ready` with a warning instead, so returning learners are never stuck.
 */
export function normalizeCalibrationAnswer(
  raw: unknown,
  ctx: StoryNormalizeContext,
): NormalizeStoryResult<CalibrationDraft> {
  const warnings: string[] = [];
  const root = Array.isArray(raw)
    ? { questions: raw }
    : unwrap(raw, [...QUESTION_LIST_KEYS, 'status']);
  if (!root) return { ok: false, error: 'Not a JSON object.', warnings };
  const status = String(root.status ?? '').toLowerCase();
  const rawQuestions = arr(pick(root, QUESTION_LIST_KEYS));
  const inferences = inferenceList(root.inferences);
  if (rawQuestions.length === 0) {
    if (status === 'ready' || status === 'done')
      return { ok: true, value: { outcome: 'ready', questions: [], inferences }, warnings };
    return {
      ok: false,
      error: 'Reply with status "ask" and 1-5 questions, or status "ready".',
      warnings,
    };
  }
  const structural = structuralQuestions(rawQuestions, warnings);
  if (!structural.length)
    return {
      ok: false,
      error: 'No valid question: each needs text, a concept and 2-6 options.',
      warnings,
    };
  let kept = dropConfirmed(structural, ctx);
  if (kept.length < structural.length) warnings.push(CONFIRMED_SKIP_WARNING);
  if (kept.length > STORY_LIMITS.calibrationQuestionsPerRound) {
    warnings.push(
      `Kept the first ${STORY_LIMITS.calibrationQuestionsPerRound} of ${kept.length} questions.`,
    );
    kept = kept.slice(0, STORY_LIMITS.calibrationQuestionsPerRound);
  }
  const room = Math.max(0, STORY_LIMITS.calibrationQuestionsTotal - (ctx.askedCount ?? 0));
  if (kept.length > room) {
    warnings.push(QUESTION_CAP_WARNING);
    kept = kept.slice(0, room);
  }
  if (!kept.length)
    return { ok: true, value: { outcome: 'ready', questions: [], inferences }, warnings };
  return {
    ok: true,
    value: { outcome: 'ask', questions: assignQuestionIds(kept, ctx), inferences },
    warnings,
  };
}

/** Mid-story questions of a chapter answer (≤ 3, confirmed concepts dropped). */
function chapterQuestions(
  v: unknown,
  ctx: StoryNormalizeContext,
  warnings: string[],
): NormalizeStoryResult<CalibrationQuestion[]> {
  const structural = structuralQuestions(v, warnings);
  if (!structural.length) return { ok: false, error: 'No valid question.', warnings };
  let kept = dropConfirmed(structural, ctx);
  if (!kept.length)
    return {
      ok: false,
      error: 'The questions are about concepts the learner already confirmed; reply with content.',
      warnings,
    };
  if (kept.length < structural.length) warnings.push(CONFIRMED_SKIP_WARNING);
  if (kept.length > STORY_LIMITS.midStoryQuestions) {
    warnings.push(`Kept the first ${STORY_LIMITS.midStoryQuestions} questions.`);
    kept = kept.slice(0, STORY_LIMITS.midStoryQuestions);
  }
  return { ok: true, value: assignQuestionIds(kept, ctx), warnings };
}

export function normalizeChapterAnswer(
  raw: unknown,
  ctx: StoryNormalizeContext,
): NormalizeStoryResult<ChapterAnswerDraft> {
  const warnings: string[] = [];
  const root = unwrap(raw, [...BLOCK_LIST_KEYS, 'questions', 'status']);
  if (!root) return { ok: false, error: 'Not a JSON object.', warnings };
  const status = String(root.status ?? '').toLowerCase();
  const rawBlocks = blockListOf(root);
  const asksQuestions =
    status === 'questions' || (rawBlocks.length === 0 && arr(root.questions).length > 0);
  if (asksQuestions) {
    if (!ctx.allowQuestions)
      return {
        ok: false,
        error: 'Questions are not allowed now; reply with content.',
        warnings,
      };
    const questions = chapterQuestions(root.questions, ctx, warnings);
    if (!questions.ok) return questions;
    return {
      ok: true,
      value: {
        status: 'questions',
        questions: questions.value,
        inferences: inferenceList(root.inferences),
      },
      warnings,
    };
  }
  const { blocks, warnings: blockWarnings } = normalizeBlocks(rawBlocks, 'chapter', ctx.kind);
  warnings.push(...blockWarnings);
  if (!blocks.length) return { ok: false, error: 'No usable block.', warnings };
  const summary = str(root.summary);
  const decl = declarations(root, warnings);
  return {
    ok: true,
    value: {
      status: 'content',
      content: {
        ...(summary
          ? { summary: clipChars(summary, STORY_LIMITS.summaryChars, 'Summary', warnings) }
          : {}),
        keyPoints: keyPoints(pick(root, ['keyPoints', 'key_points', 'takeaways']), warnings),
        blocks,
        suggestQuiz: bool(root.suggestQuiz),
      },
      ...decl,
    },
    warnings,
  };
}

export interface BlocksAnswerDraft {
  blocks: DraftBlock[];
  assumes: AssumptionDecl[];
  explains: Concept[];
}

function blocksAnswer(
  raw: unknown,
  scope: 'answer' | 'catchUp',
  kind: StoryKind,
): NormalizeStoryResult<BlocksAnswerDraft> {
  const warnings: string[] = [];
  const root = Array.isArray(raw) ? { blocks: raw } : unwrap(raw, BLOCK_LIST_KEYS);
  if (!root) return { ok: false, error: 'Not a JSON object.', warnings };
  const { blocks, warnings: blockWarnings } = normalizeBlocks(blockListOf(root), scope, kind);
  warnings.push(...blockWarnings);
  if (!blocks.length) return { ok: false, error: 'No usable block.', warnings };
  const { assumes, explains } = declarations(root, []);
  return { ok: true, value: { blocks, assumes, explains }, warnings };
}

export function normalizeFollowUpAnswer(
  raw: unknown,
  ctx: StoryNormalizeContext,
): NormalizeStoryResult<BlocksAnswerDraft> {
  return blocksAnswer(raw, 'answer', ctx.kind);
}

export function normalizeCatchUpAnswer(
  raw: unknown,
  ctx: StoryNormalizeContext,
): NormalizeStoryResult<BlocksAnswerDraft> {
  return blocksAnswer(raw, 'catchUp', ctx.kind);
}

// ---- quizzes -----------------------------------------------------------------------------------

/**
 * Fixed sentences of quiz errors. Provider repair warnings and run errors quote the validator's
 * error, and run warnings are public, so an error never contains agent text (labels, ids,
 * prompts, rubrics, samples or explanations): only a question number and one of these reasons.
 */
export const QUIZ_ERRORS = {
  notObject: 'Not a JSON object.',
  none: 'No valid question.',
  reasons: {
    noCorrect: 'the correct option is missing',
    twoCorrect: 'more than one option is marked correct',
    options: 'it needs 2 to 6 options',
    noBox: 'the correct box is missing from the diagram',
    order: 'the order needs 2 to 8 items',
    match: 'every right item needs exactly one match',
    noCheck: 'the widget has no check',
    badCheck: 'the check value is not valid',
    duplicateId: 'an id is used twice',
    noPrompt: 'the question has no prompt',
    noRubric: 'the rubric is missing',
    kind: 'unknown question kind',
    placeholder: 'it still contains a placeholder',
    widgetScript: 'the widget script has a syntax error',
    extraWidget: 'a quiz has at most one interactive question',
    extraDiagram: 'a quiz has at most one diagram question',
  },
  /** The end of a repair request for dropped questions (after their "Question n: reason." list). */
  fixDropped: 'Fix or replace these questions; keep the other questions as they are.',
} as const;
type QuizReason = keyof typeof QUIZ_ERRORS.reasons;

export const GRADE_ERRORS = {
  notObject: 'Not a JSON object.',
  verdict: 'The verdict is missing or unknown.',
  feedback: 'The feedback is empty.',
} as const;

/** Replacement of a "why this is tricky" that names the answer. */
export const NEUTRAL_WHY_HARD = 'This is a commonly confused point.';
const DEFAULT_EXPLANATION = 'See the chapter for the reasoning behind this answer.';

export interface QuizContext {
  /** Concept used when a question declares none (the focus, or the chapter's first `explains`). */
  fallbackConcept: Concept;
  /** At most this many questions (1-4). */
  count: number;
}

export interface QuizDraft {
  questions: QuizQuestion[];
  keys: Record<string, QuizKey>;
  /**
   * Questions the agent wrote that couldn't be used, as fixed sentences ("Question 2: the correct
   * option is missing."): a repair asks for them again, and their number is shown to the learner.
   */
  dropped?: string[];
}

const QUIZ_KIND_SYNONYMS: Record<string, QuizKind | 'truefalse'> = {
  choice: 'choice',
  single: 'choice',
  'single-choice': 'choice',
  mcq: 'choice',
  multi: 'multi',
  multiple: 'multi',
  'multi-select': 'multi',
  'multiple-choice': 'multi',
  checkbox: 'multi',
  truefalse: 'truefalse',
  'true-false': 'truefalse',
  boolean: 'truefalse',
  order: 'order',
  ordering: 'order',
  sequence: 'order',
  sort: 'order',
  match: 'match',
  matching: 'match',
  pairs: 'match',
  'diagram-click': 'diagram-click',
  diagram: 'diagram-click',
  click: 'diagram-click',
  'free-text': 'free-text',
  freetext: 'free-text',
  free: 'free-text',
  open: 'free-text',
  text: 'free-text',
  'interactive-html': 'interactive-html',
  interactive: 'interactive-html',
  widget: 'interactive-html',
  html: 'interactive-html',
};

class QuizReject extends Error {
  constructor(readonly reason: QuizReason) {
    super(reason);
  }
}
const reject = (reason: QuizReason): never => {
  throw new QuizReject(reason);
};

interface LabelItem {
  agentId: string;
  label: string;
}

/** Labelled items (squished, clipped, de-duplicated case-insensitively). */
function labelItems(v: unknown, max: number): (LabelItem & { raw: Json })[] {
  const out: (LabelItem & { raw: Json })[] = [];
  const seen = new Set<string>();
  arr(v).forEach((item, i) => {
    const o = isObj(item) ? item : { label: item };
    const label = str(pick(o, ['label', 'text', 'name', 'value']));
    if (!label) return;
    const clipped = label.length > max ? `${label.slice(0, max - 1).trimEnd()}…` : label;
    if (seen.has(clipped.toLowerCase())) return;
    seen.add(clipped.toLowerCase());
    out.push({ agentId: str(o.id) ?? `#${i + 1}`, label: clipped, raw: o });
  });
  return out;
}

function assertUniqueIds(items: LabelItem[]): void {
  if (new Set(items.map((i) => i.agentId)).size !== items.length) reject('duplicateId');
}

const strip = (spec: GraphSpec): GraphSpec => {
  const { summary: _s, ...rest } = spec;
  return {
    ...rest,
    nodes: spec.nodes.map((n) => {
      const { highlight: _h, ...node } = n;
      return node;
    }),
  };
};

/** One kind's public part (with agent-order lists) and its key, before ids are final. */
interface QuestionParts {
  kind: QuizKind;
  /** Builds the public question and the key once the question id is known. */
  build(questionId: string): { pub: Record<string, unknown>; key: QuizKey };
  /** Correct labels (for the whyHard / concept checks). */
  correct: string[];
}

function choiceParts(
  raw: Json,
  explanation: string,
  n: string,
  warnings: string[],
  truefalse: boolean,
): QuestionParts {
  const items = labelItems(raw.options, 120);
  let labels: string[];
  let correctIndex: number;
  let whyWrongAt: (index: number) => string | undefined;
  if (truefalse) {
    const flagged = items.filter((o) => bool(o.raw.correct));
    if (flagged.length > 1) reject('twoCorrect');
    const word = flagged[0]?.label.toLowerCase() ?? str(raw.correct)?.toLowerCase() ?? '';
    const value = /^(true|yes|richtig|wahr)/.test(word)
      ? true
      : /^(false|no|falsch)/.test(word)
        ? false
        : reject('noCorrect');
    labels = ['True', 'False'];
    correctIndex = value ? 0 : 1;
    const wrong = items.find((o) => !bool(o.raw.correct));
    whyWrongAt = (i) => (i === correctIndex ? undefined : str(wrong?.raw.whyWrong));
  } else {
    if (items.length < 2) reject('options');
    if (items.length > 6) {
      warnings.push(`${n}: kept the first 6 options.`);
      items.length = 6;
    }
    assertUniqueIds(items);
    const flagged = items.map((o, i) => (bool(o.raw.correct) ? i : -1)).filter((i) => i >= 0);
    if (!flagged.length) reject('noCorrect');
    if (flagged.length > 1) reject('twoCorrect');
    labels = items.map((o) => o.label);
    correctIndex = flagged[0] as number;
    whyWrongAt = (i) => str(items[i]?.raw.whyWrong);
  }
  const correctLabel = labels[correctIndex] as string;
  return {
    kind: 'choice',
    correct: [truefalse ? correctLabel.toLowerCase() : correctLabel],
    build(qid) {
      const ids = publicIds(qid, 'o', labels);
      const options = labels.map((label, i) => ({ id: ids[i] as string, label }));
      const whyWrong: Record<string, string> = {};
      let dropped = false;
      labels.forEach((_l, i) => {
        if (i === correctIndex) return;
        const text = whyWrongAt(i);
        if (!text) return;
        if (namesAny(text, [correctLabel])) {
          dropped = true;
          return;
        }
        whyWrong[ids[i] as string] = text.length > 200 ? `${text.slice(0, 199)}…` : text;
      });
      if (dropped) warnings.push(`${n}: dropped an explanation that gave the answer away.`);
      return {
        pub: {
          kind: 'choice',
          options: truefalse ? options : shuffleSeeded(options, `${qid}:o`),
        },
        key: { kind: 'choice', correct: ids[correctIndex] as string, whyWrong, explanation },
      };
    },
  };
}

function multiParts(raw: Json, explanation: string, n: string, warnings: string[]): QuestionParts {
  const items = labelItems(raw.options, 120);
  if (items.length < 2) reject('options');
  if (items.length > 8) {
    warnings.push(`${n}: kept the first 8 options.`);
    items.length = 8;
  }
  assertUniqueIds(items);
  const correct = items.filter((o) => bool(o.raw.correct)).map((o) => o.label);
  if (!correct.length) reject('noCorrect');
  return {
    kind: 'multi',
    correct,
    build(qid) {
      const labels = items.map((o) => o.label);
      const ids = publicIds(qid, 'o', labels);
      const options = labels.map((label, i) => ({ id: ids[i] as string, label }));
      return {
        pub: { kind: 'multi', options: shuffleSeeded(options, `${qid}:o`) },
        key: {
          kind: 'multi',
          correct: items.flatMap((o, i) => (bool(o.raw.correct) ? [ids[i] as string] : [])),
          explanation,
        },
      };
    },
  };
}

/** Shuffle; if the result equals the correct order, rotate by one. */
function shuffleAway<T extends { id: string }>(list: T[], seed: string, correct: string[]): T[] {
  const out = shuffleSeeded(list, seed);
  if (out.length > 1 && out.every((x, i) => x.id === correct[i])) out.push(out.shift() as T);
  return out;
}

function orderParts(raw: Json, explanation: string): QuestionParts {
  const items = labelItems(raw.items, 120);
  if (items.length < 2 || items.length > 8) reject('order');
  assertUniqueIds(items);
  return {
    kind: 'order',
    correct: [],
    build(qid) {
      const labels = items.map((o) => o.label);
      const ids = publicIds(qid, 'i', labels);
      const list = labels.map((label, i) => ({ id: ids[i] as string, label }));
      return {
        pub: { kind: 'order', items: shuffleAway(list, `${qid}:i`, ids) },
        key: { kind: 'order', order: ids, explanation },
      };
    },
  };
}

function matchParts(raw: Json, explanation: string): QuestionParts {
  const left = labelItems(raw.left, 80);
  const right = labelItems(raw.right, 80);
  if (left.length < 2 || left.length > 6 || right.length !== left.length) reject('match');
  assertUniqueIds(left);
  assertUniqueIds(right);
  const leftOf = right.map((r) => str(pick(r.raw, ['matchesLeftId', 'matches', 'leftId'])));
  const used = new Set(leftOf);
  if (leftOf.some((l) => !l || !left.some((x) => x.agentId === l)) || used.size !== left.length)
    reject('match');
  return {
    kind: 'match',
    correct: [],
    build(qid) {
      const lIds = publicIds(
        qid,
        'l',
        left.map((x) => x.label),
      );
      const rIds = publicIds(
        qid,
        'r',
        right.map((x) => x.label),
      );
      const pairs: Record<string, string> = {};
      right.forEach((_r, i) => {
        const li = left.findIndex((x) => x.agentId === leftOf[i]);
        pairs[lIds[li] as string] = rIds[i] as string;
      });
      const rightList = right.map((r, i) => ({ id: rIds[i] as string, label: r.label }));
      // In left order, the right list in pair order would be the answer: shuffle it away from it.
      const pairOrder = lIds.map((l) => pairs[l] as string);
      return {
        pub: {
          kind: 'match',
          left: left.map((l, i) => ({ id: lIds[i] as string, label: l.label })),
          right: shuffleAway(rightList, `${qid}:r`, pairOrder),
        },
        key: { kind: 'match', pairs, explanation },
      };
    },
  };
}

function diagramParts(
  raw: Json,
  explanation: string,
  n: string,
  warnings: string[],
  kind: StoryKind,
): QuestionParts {
  const input = nonEmptyDiagram(raw.diagram)
    ? raw.diagram
    : nonEmptyDiagram(raw.spec)
      ? raw.spec
      : undefined;
  if (!input) return reject('noBox');
  const r = normalizeGraphSpec(input);
  if (!r.ok) return reject('noBox');
  const cleared = kind === 'general' ? clearSpecRefs(r.spec) : { spec: r.spec, removed: false };
  if (r.warnings.length || cleared.removed) warnings.push(`${n}: the diagram needed fixes.`);
  const spec = clickSpec(cleared.spec);
  const want = str(pick(raw, ['correctNodeId', 'nodeId', 'correct']));
  if (!want) return reject('noBox');
  const rawNode = arr((input as Json).nodes).find((x) => isObj(x) && str(x.id) === want) as
    Json | undefined;
  const rawLabel = rawNode ? str(pick(rawNode, ['label', 'name', 'title'])) : undefined;
  const node =
    spec.nodes.find((x) => x.id === want) ??
    (rawLabel ? spec.nodes.find((x) => x.label === rawLabel) : undefined) ??
    spec.nodes.find((x) => x.label.toLowerCase() === want.toLowerCase());
  if (!node) return reject('noBox');
  return {
    kind: 'diagram-click',
    correct: [node.label],
    build: () => ({
      pub: { kind: 'diagram-click', spec },
      key: { kind: 'diagram-click', nodeId: node.id, explanation },
    }),
  };
}

function freeTextParts(raw: Json, explanation: string): QuestionParts {
  const rubric = str(raw.rubric);
  const sample = str(pick(raw, ['sample', 'sampleAnswer', 'example'])) ?? '';
  if (!rubric) reject('noRubric');
  const maxChars = Math.min(STORY_LIMITS.freeTextChars, Math.max(50, int(raw.maxChars) ?? 800));
  return {
    kind: 'free-text',
    correct: [],
    build: () => ({
      pub: { kind: 'free-text', maxChars },
      key: {
        kind: 'free-text',
        rubric: (rubric as string).slice(0, 1000),
        sample: sample.slice(0, 1000),
        explanation,
      },
    }),
  };
}

function parseWidgetValue(v: unknown): WidgetValue | undefined {
  let value: unknown = v;
  if (typeof v === 'string') {
    try {
      value = JSON.parse(v);
    } catch {
      return undefined;
    }
  }
  const r = widgetValueSchema.safeParse(value);
  return r.success ? r.data : undefined;
}

function widgetParts(raw: Json, explanation: string, warnings: string[], n: string): QuestionParts {
  const source = rawText(pick(raw, ['html', 'markup', 'document']));
  if (!source) return reject('noCheck');
  const html = sanitizeAgentHtml(source);
  if (utf8Bytes(html) > STORY_LIMITS.htmlBytes) return reject('noCheck');
  const c = isObj(raw.check) ? raw.check : {};
  const type = String(c.type ?? '').toLowerCase();
  let check: WidgetCheck;
  if (type === 'equals') {
    const value = parseWidgetValue(c.value);
    if (value === undefined || value === '') return reject('badCheck');
    check = { type: 'equals', value };
  } else if (type === 'range') {
    const min = typeof c.min === 'number' ? c.min : Number(c.min);
    const max = typeof c.max === 'number' ? c.max : Number(c.max);
    if (!Number.isFinite(min) || !Number.isFinite(max) || min > max) return reject('badCheck');
    check = { type: 'range', min, max };
  } else if (type === 'set') {
    const value = parseWidgetValue(c.value);
    if (!Array.isArray(value) || !value.length) return reject('badCheck');
    const values = value.filter((x): x is string | number => typeof x !== 'boolean');
    check = { type: 'set', values };
  } else if (type === 'agent') {
    const rubric = str(c.rubric) ?? str(raw.rubric);
    if (!rubric) return reject('noCheck');
    check = { type: 'agent', rubric: rubric.slice(0, 1000) };
  } else return reject('noCheck');
  const title = clipChars(
    str(raw.title) ?? 'Widget',
    STORY_LIMITS.htmlTitleChars,
    `${n} title`,
    warnings,
  );
  const instructions = str(raw.instructions);
  return {
    kind: 'interactive-html',
    correct: [],
    build: () => ({
      pub: {
        kind: 'interactive-html',
        title,
        html,
        height: clampHeight(raw.height),
        ...(instructions
          ? {
              instructions: clipChars(
                instructions,
                STORY_LIMITS.instructionsChars,
                `${n} instructions`,
                warnings,
              ),
            }
          : {}),
      },
      key: { kind: 'interactive-html', check, explanation },
    }),
  };
}

/** A quiz illustration: a diagram (no highlights, no summary) or an html block; else none. */
function illustrationOf(v: unknown, n: string, warnings: string[], kind: StoryKind) {
  if (!isObj(v)) return undefined;
  const type = inferType(v);
  if (type !== 'diagram' && type !== 'html' && type !== 'playground') return undefined;
  const inner: string[] = [];
  const b = normalizeBlocks([type === 'playground' ? { ...v, type: 'html' } : v], 'catchUp', kind);
  inner.push(...b.warnings);
  if (inner.length) warnings.push(`${n}: the illustration needed fixes.`);
  const first = b.blocks[0];
  if (first?.type === 'diagram') return { ...first, id: 'illustration', spec: strip(first.spec) };
  if (first?.type === 'html') return { ...first, id: 'illustration' };
  return undefined;
}

const QUIZ_LIST_KEYS = ['questions', 'quiz', 'items'];

/**
 * A quiz answer: 1-4 questions of the seven kinds (true/false becomes a two-option choice). Each
 * question is split into its public part and its key; public ids come from content and the public
 * lists are shuffled after the key was derived, so neither ids nor order give the answer away.
 * Diagram questions and illustrations lose highlights and the summary; a `whyWrong` naming the
 * correct option is dropped, a `whyHard` naming it replaced, and a concept overlapping the answer
 * is marked hidden. Warnings and errors are fixed sentences with question numbers only.
 */
export function normalizeQuizAnswer(
  raw: unknown,
  context: StoryNormalizeContext,
): NormalizeStoryResult<QuizDraft> {
  const ctx = {
    quiz: context.quiz ?? {
      fallbackConcept: { key: 'chapter', label: 'This chapter' },
      count: STORY_LIMITS.questionsPerQuiz,
    },
  };
  const warnings: string[] = [];
  const root = Array.isArray(raw) ? { questions: raw } : unwrap(raw, QUIZ_LIST_KEYS);
  if (!root) return { ok: false, error: QUIZ_ERRORS.notObject, warnings };
  const reasons: string[] = [];
  type Built = {
    parts: QuestionParts;
    base: {
      concept: Concept;
      conceptHidden: boolean;
      whyHard: string;
      prompt: string;
      illustration?: QuizQuestion['illustration'];
    };
  };
  const built: Built[] = [];
  let widgets = 0;
  let diagrams = 0;
  arr(pick(root, QUIZ_LIST_KEYS)).forEach((item, i) => {
    const n = `Question ${i + 1}`;
    try {
      if (!isObj(item)) reject('noPrompt');
      const q = item as Json;
      const kindWord = String(q.kind ?? q.type ?? '')
        .trim()
        .toLowerCase()
        .replace(/[\s_]+/g, '-');
      const kind = QUIZ_KIND_SYNONYMS[kindWord] ?? QUIZ_KIND_SYNONYMS[kindWord.replace(/-/g, '')];
      if (!kind) reject('kind');
      const promptText = text(pick(q, ['prompt', 'question', 'text']));
      if (!promptText) reject('noPrompt');
      const explanationText = str(pick(q, ['explanation', 'why', 'reasoning']));
      if (!explanationText) warnings.push(`${n}: had no explanation; used a default.`);
      const explanation = clipChars(
        explanationText ?? DEFAULT_EXPLANATION,
        800,
        `${n} explanation`,
        warnings,
      );
      const local: string[] = [];
      const parts =
        kind === 'choice' || kind === 'truefalse'
          ? choiceParts(q, explanation, n, local, kind === 'truefalse')
          : kind === 'multi'
            ? multiParts(q, explanation, n, local)
            : kind === 'order'
              ? orderParts(q, explanation)
              : kind === 'match'
                ? matchParts(q, explanation)
                : kind === 'diagram-click'
                  ? diagramParts(q, explanation, n, local, context.kind)
                  : kind === 'free-text'
                    ? freeTextParts(q, explanation)
                    : widgetParts(q, explanation, local, n);
      if (parts.kind === 'interactive-html' && widgets >= 1) reject('extraWidget');
      if (parts.kind === 'diagram-click' && diagrams >= 1) reject('extraDiagram');
      let concept = toConcept(q.concept);
      if (!concept) {
        concept = ctx.quiz.fallbackConcept;
        warnings.push(`${n}: had no concept; used the chapter's.`);
      }
      let whyHard = str(pick(q, ['whyHard', 'why_hard', 'tricky', 'difficulty']));
      if (!whyHard) {
        whyHard = NEUTRAL_WHY_HARD;
        warnings.push(`${n}: had no "why this is tricky"; used a default.`);
      } else if (namesAny(whyHard, parts.correct)) {
        whyHard = NEUTRAL_WHY_HARD;
        warnings.push(`${n}: replaced a hint that gave the answer away.`);
      }
      whyHard = clipChars(whyHard, 160, `${n} hint`, warnings);
      const label = concept.label;
      const conceptHidden =
        namesAny(label, parts.correct) || parts.correct.some((c) => namesAny(c, [label]));
      const illustration = illustrationOf(q.illustration, n, local, context.kind);
      warnings.push(...local);
      if (parts.kind === 'interactive-html') widgets++;
      if (parts.kind === 'diagram-click') diagrams++;
      built.push({
        parts,
        base: {
          concept,
          conceptHidden,
          whyHard,
          prompt: clipChars(promptText as string, 600, `${n} prompt`, warnings),
          ...(illustration ? { illustration } : {}),
        },
      });
    } catch (e) {
      if (!(e instanceof QuizReject)) throw e;
      reasons.push(`${n}: ${QUIZ_ERRORS.reasons[e.reason]}.`);
    }
  });
  const max = Math.max(1, Math.min(STORY_LIMITS.questionsPerQuiz, ctx.quiz.count));
  if (built.length > max) {
    warnings.push(`Kept the first ${max} questions.`);
    built.length = max;
  }
  if (!built.length)
    return {
      ok: false,
      error: [QUIZ_ERRORS.none, ...reasons.slice(0, STORY_LIMITS.questionsPerQuiz)].join(' '),
      warnings,
    };
  warnings.push(...reasons.map((r) => r.replace(/\.$/, '; dropped.')));
  const questions: QuizQuestion[] = [];
  const keys: Record<string, QuizKey> = {};
  built.forEach((b, i) => {
    const qid = `q${i + 1}`;
    const { pub, key } = b.parts.build(qid);
    questions.push({ id: qid, ...b.base, ...pub, attempts: [] } as unknown as QuizQuestion);
    keys[qid] = key;
  });
  return {
    ok: true,
    value: { questions, keys, ...(reasons.length ? { dropped: reasons } : {}) },
    warnings,
  };
}

// ---- grading -------------------------------------------------------------------------------------

export interface GradeDraft {
  verdict: QuizVerdict;
  score: number;
  feedback: string;
  blocks: DraftBlock[];
  misconception?: string;
}

const VERDICT_SYNONYMS: Record<string, QuizVerdict> = {
  correct: 'correct',
  right: 'correct',
  pass: 'correct',
  passed: 'correct',
  yes: 'correct',
  partial: 'partial',
  partially: 'partial',
  'partially-correct': 'partial',
  partly: 'partial',
  incorrect: 'incorrect',
  wrong: 'incorrect',
  fail: 'incorrect',
  failed: 'incorrect',
  no: 'incorrect',
};

/** A grading answer: verdict, score (0..1), prose feedback (≤ 1200) + ≤ 2 diagram/snippet blocks. */
export function normalizeGradeAnswer(
  raw: unknown,
  ctx: StoryNormalizeContext,
): NormalizeStoryResult<GradeDraft> {
  const warnings: string[] = [];
  const root = unwrap(raw, ['verdict', 'result', 'grade']);
  if (!root) return { ok: false, error: GRADE_ERRORS.notObject, warnings };
  const word = String(pick(root, ['verdict', 'result', 'grade']) ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-');
  const verdict = VERDICT_SYNONYMS[word];
  if (!verdict) return { ok: false, error: GRADE_ERRORS.verdict, warnings };
  const scoreRaw = typeof root.score === 'number' ? root.score : Number(root.score);
  const score = Number.isFinite(scoreRaw)
    ? Math.min(1, Math.max(0, scoreRaw))
    : verdict === 'correct'
      ? 1
      : verdict === 'partial'
        ? 0.5
        : 0;
  const feedbackText = text(pick(root, ['feedback', 'explanation', 'comment']));
  const { blocks: all } = normalizeBlocks(arr(root.blocks), 'answer', ctx.kind);
  const blocks = all.filter((b) => b.type === 'diagram' || b.type === 'snippet').slice(0, 2);
  if (!feedbackText && !blocks.length) return { ok: false, error: GRADE_ERRORS.feedback, warnings };
  const misconception = str(root.misconception);
  return {
    ok: true,
    value: {
      verdict,
      score,
      feedback: feedbackText ? clipAtParagraph(feedbackText, 1200) : '',
      blocks,
      ...(misconception
        ? {
            misconception: clipChars(
              misconception,
              STORY_LIMITS.misconceptionChars,
              'Misconception',
              warnings,
            ),
          }
        : {}),
    },
    warnings,
  };
}
