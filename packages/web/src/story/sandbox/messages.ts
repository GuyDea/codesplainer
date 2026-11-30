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
  'cs:error': 2,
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
  /**
   * The latest answer that was dropped by the rate limit, once a token is available again (else
   * null). Lets the parent deliver the widget's final value after a burst (a dragged slider), so
   * the reported answer never lags behind what the widget shows.
   */
  takePendingAnswer(): FrameMessage | null;
  readonly hasPendingAnswer: boolean;
  readonly dropped: number;
  readonly flooded: boolean;
}

/** Delay before retrying a rate-limited answer (one token of the answer rate). */
export const PENDING_ANSWER_DELAY_MS = Math.ceil(1000 / RATES['cs:answer']);

export function createFrameMessageFilter(opts: {
  nonce: string;
  mode: 'view' | 'widget';
  source: () => unknown;
  now?: () => number;
}): FrameMessageFilter {
  const now = opts.now ?? (() => Date.now());
  const buckets = new Map<string, TokenBucket>();
  const bucketFor = (type: FrameMessage['type']) => {
    let bucket = buckets.get(type);
    if (!bucket) {
      bucket = new TokenBucket(RATES[type], now());
      buckets.set(type, bucket);
    }
    return bucket;
  };
  let dropped = 0;
  let pendingAnswer: FrameMessage | null = null;
  return {
    get dropped() {
      return dropped;
    },
    get flooded() {
      return dropped > FLOOD_LIMIT;
    },
    get hasPendingAnswer() {
      return pendingAnswer !== null;
    },
    takePendingAnswer() {
      if (!pendingAnswer || !bucketFor('cs:answer').take(now())) return null;
      const msg = pendingAnswer;
      pendingAnswer = null;
      return msg;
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
      if (!bucketFor(msg.type).take(now())) {
        dropped++;
        // Keep only the newest dropped answer; it is delivered later by takePendingAnswer.
        if (msg.type === 'cs:answer') pendingAnswer = msg;
        return null;
      }
      if (msg.type === 'cs:answer') pendingAnswer = null;
      return msg.type === 'cs:resize' ? { ...msg, height: clampHeight(msg.height) } : msg;
    },
  };
}
