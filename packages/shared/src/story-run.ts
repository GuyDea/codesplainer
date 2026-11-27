import { z } from 'zod';
import { activityItemSchema, agentSessionSchema, usageSchema } from './conversation';
import { DETAIL_LEVELS } from './kinds';
import { effortSchema, providerIdSchema } from './providers';

/**
 * Story runs: one agent generation (outline, chapter, follow-up, quiz, grading, …) with the same
 * lifecycle as a diagram. Its own module so story.ts and quiz.ts can both use it without a cycle.
 */

export const STORY_PURPOSES = [
  'story-calibration',
  'story-outline',
  'story-chapter',
  'story-followup',
  'story-catchup',
  'story-quiz',
  'story-grade',
] as const;
export type StoryPurpose = (typeof STORY_PURPOSES)[number];

/**
 * 'idle' = not started (chapters only). Named 'idle', not 'pending', because `isPending()` already
 * means queued|running.
 */
export const STORY_RUN_STATUSES = [
  'idle',
  'queued',
  'running',
  'done',
  'error',
  'cancelled',
] as const;
export type StoryRunStatus = (typeof STORY_RUN_STATUSES)[number];

export const RUN_PRIORITIES = ['user', 'prefetch'] as const;
export type RunPriority = (typeof RUN_PRIORITIES)[number];

export const storyRunSchema = z.object({
  /** Unique across the server; the job key is `${id}#${attempt}`. */
  id: z.string().min(1),
  purpose: z.enum(STORY_PURPOSES),
  status: z.enum(STORY_RUN_STATUSES),
  /** 0 while idle, ≥ 1 once enqueued. */
  attempt: z.number().int().nonnegative().default(0),
  provider: providerIdSchema,
  model: z.string().optional(),
  detail: z.enum(DETAIL_LEVELS),
  effort: z.string().optional(),
  fast: z.boolean().optional(),
  error: z.string().optional(),
  warnings: z.array(z.string()).default([]),
  createdAt: z.string(),
  startedAt: z.string().optional(),
  completedAt: z.string().optional(),
  /** Set on every enqueue: "queued for" is measured from here, not from createdAt. */
  queuedAt: z.string().optional(),
  priority: z.enum(RUN_PRIORITIES).optional(),
  usage: usageSchema.optional(),
  session: agentSessionSchema.optional(),
  activity: z.array(activityItemSchema).default([]),
});
export type StoryRun = z.infer<typeof storyRunSchema>;

export const isRunPending = (r: { status: StoryRunStatus }): boolean =>
  r.status === 'queued' || r.status === 'running';

/** Per-request overrides of the story's run defaults. */
export const storyRunOptionsSchema = z.object({
  provider: providerIdSchema.optional(),
  model: z.string().max(200).optional(),
  detail: z.enum(DETAIL_LEVELS).optional(),
  effort: effortSchema.optional(),
  fast: z.boolean().optional(),
});
export type StoryRunOptions = z.infer<typeof storyRunOptionsSchema>;
