import { z } from 'zod';
import { STORY_LIMITS } from './story-limits';

/**
 * Concepts and knowledge levels. M1 ships the concept shape used by chapters (`explains`) and
 * assumptions; the knowledge profile itself (entries, evidence) arrives with calibration.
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
