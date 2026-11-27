/**
 * Messages from sandboxed frames. Accepted only from the frame's own window, with the mount's
 * nonce and a valid shape; rate-limited per type. The parent never evaluates, navigates or renders
 * HTML from a message: resize heights are clamped, answers are only reported (and shown as text).
 */
import { STORY_LIMITS, frameMessageSchema, type FrameMessage } from '@codesplainer/shared';

export type { FrameMessage };

export const clampHeight = (h: number) =>
  Math.min(STORY_LIMITS.htmlHeightMax, Math.max(STORY_LIMITS.htmlHeightMin, Math.round(h)));

/** Messages per second per type. */
const RATES: Record<FrameMessage['type'], number> = {
  'cs:resize': 20,
  'cs:answer': 5,
  'cs:escape': 5,
};
/** After this many dropped messages the frame is stopped. */
export const FLOOD_LIMIT = 200;

class TokenBucket {
  private tokens: number;
  private last: number;
  constructor(
    private readonly rate: number,
    now: number,
  ) {
    this.tokens = rate;
    this.last = now;
  }
  take(now: number): boolean {
    this.tokens = Math.min(this.rate, this.tokens + ((now - this.last) / 1000) * this.rate);
    this.last = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

export interface FrameMessageFilter {
  /** The accepted message, or null (ignored / dropped). */
  accept(event: Pick<MessageEvent, 'source' | 'data'>): FrameMessage | null;
  readonly dropped: number;
  readonly flooded: boolean;
}

export function createFrameMessageFilter(opts: {
  nonce: string;
  mode: 'view' | 'widget';
  source: () => unknown;
  now?: () => number;
}): FrameMessageFilter {
  const now = opts.now ?? (() => Date.now());
  const buckets = new Map<string, TokenBucket>();
  let dropped = 0;
  return {
    get dropped() {
      return dropped;
    },
    get flooded() {
      return dropped > FLOOD_LIMIT;
    },
    accept(event) {
      const source = opts.source();
      if (!source || event.source !== source) return null;
      const data = event.data as { nonce?: unknown } | null;
      if (!data || typeof data !== 'object' || data.nonce !== opts.nonce) return null;
      const parsed = frameMessageSchema.safeParse(data);
      if (!parsed.success) return null;
      const msg = parsed.data;
      if (msg.type === 'cs:answer' && opts.mode !== 'widget') return null;
      let bucket = buckets.get(msg.type);
      if (!bucket) {
        bucket = new TokenBucket(RATES[msg.type], now());
        buckets.set(msg.type, bucket);
      }
      if (!bucket.take(now())) {
        dropped++;
        return null;
      }
      return msg.type === 'cs:resize' ? { ...msg, height: clampHeight(msg.height) } : msg;
    },
  };
}
