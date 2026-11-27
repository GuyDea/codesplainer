import { z } from 'zod';
import { graphSpecSchema } from './graph';
import { STORY_LIMITS, utf8Bytes } from './story-limits';

/**
 * Story content blocks. A chapter, a follow-up answer and a catch-up are lists of these.
 * `html` and `playground` blocks are agent-authored HTML and are only ever rendered inside the
 * sandboxed frame of the web app.
 */

export const BLOCK_TYPES = ['prose', 'diagram', 'code', 'snippet', 'html', 'playground'] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];

/** Snippet language id → file extension used to pick the CodeMirror language. */
export const SNIPPET_LANGUAGES = {
  typescript: 'ts',
  javascript: 'js',
  tsx: 'tsx',
  jsx: 'jsx',
  python: 'py',
  go: 'go',
  rust: 'rs',
  java: 'java',
  kotlin: 'kt',
  ruby: 'rb',
  php: 'php',
  csharp: 'cs',
  swift: 'swift',
  c: 'c',
  cpp: 'cpp',
  json: 'json',
  yaml: 'yaml',
  toml: 'toml',
  sql: 'sql',
  shell: 'sh',
  html: 'html',
  css: 'css',
  markdown: 'md',
} as const;
export type SnippetLanguage = keyof typeof SNIPPET_LANGUAGES | 'text';
export const SNIPPET_LANGUAGE_IDS = [
  'text',
  ...(Object.keys(SNIPPET_LANGUAGES) as (keyof typeof SNIPPET_LANGUAGES)[]),
] as [SnippetLanguage, ...SnippetLanguage[]];

const LANGUAGE_SYNONYMS: Record<string, SnippetLanguage> = {
  ts: 'typescript',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  node: 'javascript',
  py: 'python',
  golang: 'go',
  rs: 'rust',
  kt: 'kotlin',
  rb: 'ruby',
  'c#': 'csharp',
  cs: 'csharp',
  'c++': 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  h: 'c',
  yml: 'yaml',
  md: 'markdown',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  console: 'shell',
  shellscript: 'shell',
  htm: 'html',
  xml: 'html',
  plaintext: 'text',
  txt: 'text',
};

/** Map an agent's language name to a supported snippet language ('text' when unknown). */
export function toSnippetLanguage(value: unknown): SnippetLanguage {
  if (typeof value !== 'string') return 'text';
  const v = value.trim().toLowerCase();
  if (!v) return 'text';
  if (v in SNIPPET_LANGUAGES) return v as SnippetLanguage;
  return LANGUAGE_SYNONYMS[v] ?? 'text';
}

const htmlString = z
  .string()
  .min(1)
  .refine((s) => utf8Bytes(s) <= STORY_LIMITS.htmlBytes, {
    message: `HTML must be at most ${STORY_LIMITS.htmlBytes} bytes.`,
  });
const height = z.number().int().min(STORY_LIMITS.htmlHeightMin).max(STORY_LIMITS.htmlHeightMax);
const blockId = z.string().min(1).max(40);

/** Plain object (no refinement) so variants can be derived from it. */
export const codeBlockRefObject = z.object({
  folder: z.string().min(1),
  path: z.string().min(1),
  startLine: z.number().int().min(1),
  endLine: z.number().int().min(1),
  symbol: z.string().max(STORY_LIMITS.symbolChars).optional(),
});

export function codeRangeCheck(
  ref: { startLine: number; endLine: number },
  ctx: z.RefinementCtx,
): void {
  if (ref.endLine < ref.startLine)
    ctx.addIssue({ code: 'custom', path: ['endLine'], message: 'endLine must be ≥ startLine.' });
  else if (ref.endLine - ref.startLine >= STORY_LIMITS.codeRangeLines)
    ctx.addIssue({
      code: 'custom',
      path: ['endLine'],
      message: `A code block shows at most ${STORY_LIMITS.codeRangeLines} lines.`,
    });
}

export const codeBlockRefSchema = codeBlockRefObject.superRefine(codeRangeCheck);
export type CodeBlockRef = z.infer<typeof codeBlockRefSchema>;

export const proseBlockSchema = z.object({
  type: z.literal('prose'),
  id: blockId,
  markdown: z.string().min(1).max(STORY_LIMITS.proseChars),
});

export const diagramBlockSchema = z.object({
  type: z.literal('diagram'),
  id: blockId,
  spec: graphSpecSchema,
});

export const codeBlockSchema = z
  .object({
    type: z.literal('code'),
    id: blockId,
    ref: codeBlockRefSchema,
    caption: z.string().max(STORY_LIMITS.captionChars).optional(),
    highlight: z.array(z.number().int().min(1)).max(STORY_LIMITS.codeRangeLines).default([]),
  })
  .superRefine((b, ctx) => {
    if (b.highlight.some((n) => n < b.ref.startLine || n > b.ref.endLine))
      ctx.addIssue({
        code: 'custom',
        path: ['highlight'],
        message: 'Highlighted lines must be inside the range.',
      });
  });

export const snippetBlockSchema = z.object({
  type: z.literal('snippet'),
  id: blockId,
  language: z.enum(SNIPPET_LANGUAGE_IDS),
  code: z
    .string()
    .min(1)
    .max(STORY_LIMITS.snippetChars)
    .refine((s) => s.split('\n').length <= STORY_LIMITS.snippetLines, {
      message: `A snippet has at most ${STORY_LIMITS.snippetLines} lines.`,
    }),
  caption: z.string().max(STORY_LIMITS.captionChars).optional(),
});

export const htmlBlockSchema = z.object({
  type: z.literal('html'),
  id: blockId,
  title: z.string().min(1).max(STORY_LIMITS.htmlTitleChars),
  html: htmlString,
  height,
});

export const playgroundBlockSchema = z.object({
  type: z.literal('playground'),
  id: blockId,
  title: z.string().min(1).max(STORY_LIMITS.htmlTitleChars),
  html: htmlString,
  instructions: z.string().max(STORY_LIMITS.instructionsChars).optional(),
  height,
});

export const blockSchema = z.discriminatedUnion('type', [
  proseBlockSchema,
  diagramBlockSchema,
  codeBlockSchema,
  snippetBlockSchema,
  htmlBlockSchema,
  playgroundBlockSchema,
]);
export type Block = z.infer<typeof blockSchema>;
export type ProseBlock = z.infer<typeof proseBlockSchema>;
export type DiagramBlock = z.infer<typeof diagramBlockSchema>;
export type CodeBlock = z.infer<typeof codeBlockSchema>;
export type SnippetBlock = z.infer<typeof snippetBlockSchema>;
export type HtmlBlock = z.infer<typeof htmlBlockSchema>;
export type PlaygroundBlock = z.infer<typeof playgroundBlockSchema>;

/** Which block caps apply: a chapter, a follow-up answer or a catch-up. */
export type BlockScopeLimits = 'chapter' | 'answer' | 'catchUp';

export function blockCaps(scope: BlockScopeLimits) {
  const chapter = scope === 'chapter';
  return {
    blocks:
      scope === 'chapter'
        ? STORY_LIMITS.blocksPerChapter
        : scope === 'answer'
          ? STORY_LIMITS.blocksPerAnswer
          : STORY_LIMITS.blocksPerCatchUp,
    prose: chapter ? STORY_LIMITS.proseTotalChapter : STORY_LIMITS.proseTotalAnswer,
    diagram: chapter ? STORY_LIMITS.diagramsPerChapter : STORY_LIMITS.diagramsPerAnswer,
    code: STORY_LIMITS.codeBlocksPerChapter,
    snippet: STORY_LIMITS.snippetsPerChapter,
    html: chapter ? STORY_LIMITS.htmlPerChapter : STORY_LIMITS.htmlPerAnswer,
  };
}

/** Kind used for per-type caps (html and playground share one cap). */
export const capKind = (t: BlockType): 'prose' | 'diagram' | 'code' | 'snippet' | 'html' =>
  t === 'playground' ? 'html' : t;

/** zod check of the per-type and total caps of a block list. */
export function blockListCheck(scope: BlockScopeLimits) {
  return (blocks: Block[], ctx: z.RefinementCtx) => {
    const caps = blockCaps(scope);
    const counts = { prose: 0, diagram: 0, code: 0, snippet: 0, html: 0 };
    let prose = 0;
    const ids = new Set<string>();
    for (const b of blocks) {
      counts[capKind(b.type)]++;
      if (b.type === 'prose') prose += b.markdown.length;
      if (ids.has(b.id)) ctx.addIssue({ code: 'custom', message: `Duplicate block id ${b.id}.` });
      ids.add(b.id);
    }
    for (const k of Object.keys(counts) as (keyof typeof counts)[]) {
      if (k !== 'prose' && counts[k] > caps[k])
        ctx.addIssue({ code: 'custom', message: `Too many ${k} blocks (max ${caps[k]}).` });
    }
    if (prose > caps.prose)
      ctx.addIssue({ code: 'custom', message: `Too much prose (max ${caps.prose} chars).` });
  };
}

export const blockListSchema = (scope: BlockScopeLimits, min = 1) =>
  z.array(blockSchema).min(min).max(blockCaps(scope).blocks).superRefine(blockListCheck(scope));
