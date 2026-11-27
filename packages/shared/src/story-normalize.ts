/**
 * Lenient normalisers for story agent answers, in the `normalizeGraphSpec` style: common wrappers
 * are unwrapped, synonyms accepted, text squished and clipped to the limits with warnings, empty
 * parts dropped. They never throw. The same functions back the providers' `validate` (so the
 * single repair round fixes invalid answers) and the server's apply step.
 */
import { normalizeGraphSpec, parseRefs, type CodeRef } from './graph';
import { conceptKey, LEVELS, type Concept, type Level } from './knowledge';
import {
  blockCaps,
  capKind,
  toSnippetLanguage,
  type Block,
  type BlockScopeLimits,
  type BlockType,
} from './story-blocks';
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

/** One raw block → a draft block without id (or a warning). */
function normalizeBlock(item: unknown, warnings: string[]): DraftBlockNoId | undefined {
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
      return { type: 'diagram', spec: r.spec };
    }
    case 'code': {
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
): { blocks: DraftBlock[]; warnings: string[] } {
  const warnings: string[] = [];
  const caps = blockCaps(scope);
  const counts = { prose: 0, diagram: 0, code: 0, snippet: 0, html: 0 };
  const dropped = new Set<keyof typeof counts>();
  const kept: DraftBlockNoId[] = [];
  for (const item of arr(raw)) {
    const b = normalizeBlock(item, warnings);
    if (!b) continue;
    const k = capKind(b.type);
    if (k !== 'prose' && counts[k] >= caps[k]) {
      dropped.add(k);
      continue;
    }
    counts[k]++;
    kept.push(b);
  }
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
    const concept = toConcept(item.concept) ?? (textValue ? toConcept(textValue) : undefined);
    if (!textValue || !concept) {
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
    const why = str(pick(item, ['why', 'reason', 'rationale']));
    const kind = String(item.kind ?? item.type ?? '').toLowerCase();
    out.push({
      agentId: str(item.id),
      parent: str(pick(item, ['parentQuestionId', 'parentId', 'parent'])),
      question: {
        concept,
        text: clipChars(textValue, STORY_LIMITS.calibrationQuestionChars, `${n} text`, warnings),
        kind: kind === 'multi' || kind === 'multiple' ? 'multi' : 'single',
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
  const { blocks, warnings: blockWarnings } = normalizeBlocks(rawBlocks, 'chapter');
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
): NormalizeStoryResult<BlocksAnswerDraft> {
  const warnings: string[] = [];
  const root = Array.isArray(raw) ? { blocks: raw } : unwrap(raw, BLOCK_LIST_KEYS);
  if (!root) return { ok: false, error: 'Not a JSON object.', warnings };
  const { blocks, warnings: blockWarnings } = normalizeBlocks(blockListOf(root), scope);
  warnings.push(...blockWarnings);
  if (!blocks.length) return { ok: false, error: 'No usable block.', warnings };
  const { assumes, explains } = declarations(root, []);
  return { ok: true, value: { blocks, assumes, explains }, warnings };
}

export function normalizeFollowUpAnswer(
  raw: unknown,
  _ctx: StoryNormalizeContext,
): NormalizeStoryResult<BlocksAnswerDraft> {
  return blocksAnswer(raw, 'answer');
}

export function normalizeCatchUpAnswer(
  raw: unknown,
  _ctx: StoryNormalizeContext,
): NormalizeStoryResult<BlocksAnswerDraft> {
  return blocksAnswer(raw, 'catchUp');
}
