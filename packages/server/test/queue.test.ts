/** JobQueue: priorities, promote, shared concurrency; GenerationService with an injected queue. */
import { describe, expect, it, vi } from 'vitest';
import { GenerationService, type GenerationDeps } from '../src/jobs/generation';
import { JobQueue } from '../src/jobs/queue';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

function recorder(queue: JobQueue) {
  const started: string[] = [];
  const gates = new Map<string, () => void>();
  const add = (key: string, priority?: 'user' | 'prefetch') =>
    queue.enqueue(
      key,
      async () => {
        started.push(key);
        const d = deferred();
        gates.set(key, d.resolve);
        await d.promise;
      },
      priority,
    );
  const finish = async (key: string) => {
    gates.get(key)?.();
    await new Promise((r) => setTimeout(r, 0));
  };
  return { started, add, finish };
}

describe('JobQueue priorities', () => {
  it('starts waiting user jobs before prefetch jobs, FIFO within a priority', async () => {
    const queue = new JobQueue({ concurrency: () => 1, timeoutMs: () => 60_000 });
    const r = recorder(queue);
    r.add('a');
    r.add('p1', 'prefetch');
    r.add('p2', 'prefetch');
    r.add('u1');
    r.add('u2');
    expect(r.started).toEqual(['a']);
    for (const key of ['a', 'u1', 'u2', 'p1']) await r.finish(key);
    expect(r.started).toEqual(['a', 'u1', 'u2', 'p1', 'p2']);
  });

  it('promote turns a waiting prefetch job into a user job', async () => {
    const queue = new JobQueue({ concurrency: () => 1, timeoutMs: () => 60_000 });
    const r = recorder(queue);
    r.add('a');
    r.add('p1', 'prefetch');
    r.add('p2', 'prefetch');
    r.add('u1');
    expect(queue.promote('p2')).toBe(true);
    expect(queue.promote('nope')).toBe(false);
    await r.finish('a');
    // p2 was enqueued before u1, so it is first among the user jobs now.
    await r.finish('p2');
    await r.finish('u1');
    expect(r.started).toEqual(['a', 'p2', 'u1', 'p1']);
  });

  it('never exceeds the shared concurrency limit', async () => {
    let limit = 2;
    const queue = new JobQueue({ concurrency: () => limit, timeoutMs: () => 60_000 });
    const r = recorder(queue);
    for (const k of ['d1', 's1', 's2', 's3']) r.add(k, k === 's3' ? 'prefetch' : 'user');
    expect(queue.runningCount).toBe(2);
    limit = 3;
    queue.reschedule();
    expect(r.started).toEqual(['d1', 's1', 's2']);
  });
});

describe('GenerationService with a shared queue', () => {
  const deps = (queue?: JobQueue) =>
    ({
      conversations: { all: () => [] },
      settings: { get: () => ({ maxConcurrentJobs: 1, timeoutSec: 60 }) },
      log: { error: () => undefined },
      ...(queue ? { queue } : {}),
    }) as unknown as GenerationDeps;

  it('does not cancel an injected queue on shutdown', () => {
    const queue = new JobQueue({ concurrency: () => 1, timeoutMs: () => 60_000 });
    const spy = vi.spyOn(queue, 'cancelAll');
    new GenerationService(deps(queue)).shutdown();
    expect(spy).not.toHaveBeenCalled();
  });

  it('cancels its own queue on shutdown', () => {
    const spy = vi.spyOn(JobQueue.prototype, 'cancelAll');
    new GenerationService(deps()).shutdown();
    expect(spy).toHaveBeenCalledWith('shutdown');
    spy.mockRestore();
  });
});
