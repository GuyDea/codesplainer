import { z } from 'zod';
import { STORY_LIMITS } from './story-limits';
import { squish, truncate } from './text';

/**
 * Concepts, knowledge levels and the knowledge profile of a user profile
 * (<dataDir>/profiles/<id>/knowledge.json). Entries are either `confirmed` (the learner said so)
 * or `inferred` (an agent or the app guessed); only the learner promotes an inference. The merge
 * rules live in the server's KnowledgeService; this module holds the shapes and pure helpers.
 */

export const LEVELS = ['none', 'idea', 'used', 'expert'] as const;
export type Level = (typeof LEVELS)[number];

export const LEVEL_LABELS: Record<Level, string> = {
  none: 'Never heard of it',
  idea: 'Know the idea',
  used: 'Used it',
  expert: 'Know it well',
};

export const levelSchema = z.enum(LEVELS);

export const conceptSchema = z.object({
  key: z.string().min(1).max(STORY_LIMITS.conceptKeyChars),
  label: z.string().min(1).max(STORY_LIMITS.conceptLabelChars),
});
export type Concept = z.infer<typeof conceptSchema>;

/**
 * Stable key of a concept label: NFKD, diacritics stripped, lower-case, runs of anything else
 * than [a-z0-9] → '-', trimmed, ≤ 60 chars. Separate from `slugify` (which caps at 48).
 */
export function conceptKey(label: string, fallback = 'concept'): string {
  const key = label
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, STORY_LIMITS.conceptKeyChars)
    .replace(/-+$/g, '');
  return key || fallback;
}

/** Position of a level (none 0 … expert 3). */
export const levelRank = (level: Level): number => LEVELS.indexOf(level);

// ---- knowledge profile -------------------------------------------------------------------------

export const KNOWLEDGE_FORMAT = 'codesplainer/knowledge-profile';

export const EVIDENCE_SOURCES = [
  'calibration',
  'manual',
  'inferred',
  'correction',
  'understood',
  'quiz',
] as const;
export type EvidenceSource = (typeof EVIDENCE_SOURCES)[number];

export const KNOWLEDGE_STATUSES = ['confirmed', 'inferred'] as const;
export type KnowledgeStatus = (typeof KNOWLEDGE_STATUSES)[number];

export const evidenceSchema = z.object({
  source: z.enum(EVIDENCE_SOURCES),
  at: z.string(),
  storyId: z.string().optional(),
  /** Snapshot: shown even after the story is deleted. */
  storyTitle: z.string().max(200).optional(),
  chapterTitle: z.string().max(200).optional(),
  question: z.string().max(STORY_LIMITS.calibrationQuestionChars).optional(),
  answer: z.string().max(STORY_LIMITS.otherChars).optional(),
  /** The level this evidence speaks for (calibration, manual, correction, inferred). */
  level: levelSchema.optional(),
  result: z.enum(['correct', 'partial', 'incorrect']).optional(),
});
export type Evidence = z.infer<typeof evidenceSchema>;

export const knowledgeEntrySchema = z.object({
  id: z.string().min(1),
  key: z.string().min(1).max(STORY_LIMITS.conceptKeyChars),
  label: z.string().min(1).max(STORY_LIMITS.conceptLabelChars),
  level: levelSchema,
  status: z.enum(KNOWLEDGE_STATUSES),
  quiz: z.object({ state: z.enum(['passed', 'failed']), at: z.string() }).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** Newest first, at most 10. */
  evidence: z.array(evidenceSchema).max(STORY_LIMITS.evidencePerEntry).default([]),
});
export type KnowledgeEntry = z.infer<typeof knowledgeEntrySchema>;

export const knowledgeFileSchema = z.object({
  format: z.literal(KNOWLEDGE_FORMAT),
  version: z.literal(1),
  revision: z.number().int().nonnegative().default(0),
  entries: z
    .array(knowledgeEntrySchema)
    .max(STORY_LIMITS.profileEntries)
    .default([])
    .refine((entries) => new Set(entries.map((e) => e.key)).size === entries.length, {
      message: 'Knowledge entries must have unique keys.',
    }),
});
export type KnowledgeFile = z.infer<typeof knowledgeFileSchema>;

export const emptyKnowledgeFile = (): KnowledgeFile => ({
  format: KNOWLEDGE_FORMAT,
  version: 1,
  revision: 0,
  entries: [],
});

/** What GET /api/knowledge returns (the whole profile; `knowledge.updated` carries only the revision). */
export interface KnowledgeView {
  revision: number;
  entries: KnowledgeEntry[];
}

/**
 * A concept label as stored: squished, ≤ 60 chars, a longer one cut at a word boundary (when
 * there is one) with "…". Empty when nothing is left. Chips shorten it further (`shortConceptLabel`).
 */
export function cleanConceptLabel(value: string): string {
  return truncate(value, STORY_LIMITS.conceptLabelChars);
}

/** Longest concept label a chip shows in full (characters). */
export const CHIP_LABEL_CHARS = 40;

/**
 * A concept label for a chip: ≤ 6 words and ≤ 40 chars, cut at a word boundary with "…". The chip
 * keeps the full label as its tooltip and accessible name.
 */
export function shortConceptLabel(label: string): string {
  const full = squish(label);
  const w = full.split(' ');
  const byWords = w.slice(0, STORY_LIMITS.conceptLabelWords).join(' ');
  if (byWords.length > CHIP_LABEL_CHARS) return truncate(byWords, CHIP_LABEL_CHARS);
  if (byWords.length === full.length) return full;
  return `${byWords.replace(/[\s,;:.-]+$/, '')}…`;
}

/**
 * A label that is really a key ("http-api", "placeholder_entry"): equal to its key, or one
 * lower-case word with a dash or underscore. Agents declare concepts by key only; such labels get
 * a real one. Terms with a capital ("UTF-8", "SHA-256", "Wi-Fi") are real labels.
 */
export function isSlugLabel(key: string, label: string): boolean {
  const l = label.trim();
  return l === key || (!/\s/.test(l) && /[-_]/.test(l) && l === l.toLowerCase());
}

/** "placeholder-entry" → "placeholder entry" (the first letter kept as written). */
export function humanizeSlug(label: string): string {
  return label.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim() || label;
}

export const ASSUMPTION_CLASSES = ['backed', 'inferred', 'unbacked', 'conflict'] as const;
export type AssumptionClass = (typeof ASSUMPTION_CLASSES)[number];

/** Map of entries by concept key. */
export function entriesByKey(
  entries: readonly KnowledgeEntry[],
): ReadonlyMap<string, KnowledgeEntry> {
  return new Map(entries.map((e) => [e.key, e]));
}

/**
 * Class of a declared assumption against a profile (FR-64):
 * - backed: a confirmed entry at or above the assumed level;
 * - conflict: a confirmed entry below the assumed level ("Assumed, but you said “Know the idea”");
 * - inferred: only an inferred entry (it isn't confirmed, whatever its level);
 * - unbacked: no entry at all.
 * The server stores the class at generation time; the UI re-evaluates it with the live profile.
 */
export function classifyAssumption(
  a: { key: string; level: Level },
  byKey: ReadonlyMap<string, Pick<KnowledgeEntry, 'level' | 'status'>>,
): AssumptionClass {
  const entry = byKey.get(a.key);
  if (!entry) return 'unbacked';
  if (entry.status === 'inferred') return 'inferred';
  return levelRank(entry.level) >= levelRank(a.level) ? 'backed' : 'conflict';
}
