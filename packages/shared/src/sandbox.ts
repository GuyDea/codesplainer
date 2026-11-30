import { z } from 'zod';
import { STORY_LIMITS } from './story-limits';

/**
 * Messages from sandboxed frames to the app (validated by the web client before use) and the
 * value a quiz widget may report.
 */

const scalar = z.union([z.string().max(200), z.number().finite(), z.boolean()]);

/** A widget's answer value (≤ 4 KiB as JSON). */
export const widgetValueSchema = z
  .union([
    z.string().max(1000),
    z.number().finite(),
    z.boolean(),
    z.array(scalar).max(50),
    z.record(z.string().max(40), scalar).refine((r) => Object.keys(r).length <= 50),
  ])
  .refine((v) => JSON.stringify(v).length <= STORY_LIMITS.widgetValueBytes);
export type WidgetValue = z.infer<typeof widgetValueSchema>;

export const frameMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('cs:resize'), nonce: z.string(), height: z.number().finite() }),
  z.object({ type: z.literal('cs:answer'), nonce: z.string(), value: widgetValueSchema }),
  z.object({ type: z.literal('cs:escape'), nonce: z.string() }),
  /** The first script error of a mount (shown as text below the frame). */
  z.object({ type: z.literal('cs:error'), nonce: z.string(), message: z.string().max(200) }),
]);
export type FrameMessage = z.infer<typeof frameMessageSchema>;
