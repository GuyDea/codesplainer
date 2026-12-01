/**
 * StoryRunner: the run engine of story mode (outline, chapters, follow-ups, catch-ups).
 *
 * Every change of a story goes through one transaction (StoryTx): one user intent or one job
 * transition is exactly one commit, one revision and one change set. A commit validates the
 * touched units, bumps the revision, saves, emits `story.changed` + `story.summary`, releases the
 * story's lock, then starts the jobs it recorded and runs its after-commit tasks. Transactions are
 * synchronous from begin() to the lock release, so two never interleave.
 *
 * Jobs mirror GenerationService.run: status only moves forward within an attempt; after every
 * await the run is re-located by id (never by object identity: a rollback swaps objects) and a
 * stale attempt's result is discarded.
 */
import {
  PROVIDER_LABELS,
  PROVIDER_RUN_OPTIONS,
  catchUpSchema,
  changeSetOf,
  chapterContentSchema,
  checkUnitInvariants,
  findRun,
  followUpSchema,
  isQuestionClosed,
  isRunPending,
  mapRuns,
  quizSchema,
  squish,
  storyHeadOf,
  storyHeadSchema,
  storySchema,
  stripStoryForView,
  summarizeStory,
  truncate,
  type ActivityItem,
  type RunLocation,
  type RunPriority,
  type Settings,
  type Story,
  type StoryChangeSet,
  type StoryPurpose,
  type StoryRetryBody,
  type StoryRun,
  type StoryRunOptions,
  type UnitRef,
  type Workspace,
} from '@codesplainer/shared';
import type { z } from 'zod';
import { buildStoryPrompt } from '../agents/story-prompt';
import {
  AgentError,
  type ActivityInput,
  type AgentErrorCode,
  type ProviderRegistry,
} from '../agents/types';
import { HttpError, conflict, notFound } from '../errors';
import type { EventBus } from '../events';
import type { OverviewCache } from '../fs/overview';
import type { KnowledgeService } from '../knowledge/service';
import { STORED_ACTIVITY_LIMIT, pushActivity, type LiveRun } from '../jobs/activity';
import type { AbortReason, JobQueue } from '../jobs/queue';
import type { Logger } from '../log';
import type { ProfileSpace, ProfileStore } from '../storage/profiles';
import type { SettingsStore } from '../storage/settings';
import type { WorkspaceStore } from '../storage/workspaces';
import { laterIso, nowIso } from '../time';
import { HANDLERS } from './apply';
import { StoryCommitError, StoryRunError } from './errors';
import { forkSource } from './policy';
import { locateQuestion, syncAttempts, touchQuiz, touchRun } from './quizzes';
import { SCRATCH_ALIAS, ensureScratch } from './scratch';
import { buildStoryTask } from './task';

const MAX_ERROR_CHARS = 1200;

export const jobKey = (runId: string, attempt: number) => `${runId}#${attempt}`;
const oneLine = (text: string) => truncate(squish(text), MAX_ERROR_CHARS) || 'Unknown error.';
const unique = (items: string[]) => [...new Set(items.filter(Boolean))];
const repaired = (warnings: string[]) =>
  warnings.some((w) => /asked for a fix|repair round|parsed (?:its|the) text answer/i.test(w));
const lockKey = (story: Pick<Story, 'profileId' | 'id'>) => `${story.profileId}/${story.id}`;
/** Runs waiting for the story's open language question (queued, no job). */
export const heldRuns = (story: Story) => new Set(story.language?.question?.held ?? []);

/** Quiz and grading runs see answer keys: their agent-written texts never reach a view. */
export const isSecretPurpose = (purpose: StoryPurpose) =>
  purpose === 'story-quiz' || purpose === 'story-grade';

/** Provider repair warnings quote the validator's error; for quiz and grading runs only the gist stays. */
const SECRET_SAFE_WARNINGS: [RegExp, string][] = [
  [
    /^First answer was invalid \(.*\); asked for a fix\.$/s,
    'First answer was invalid; asked for a fix.',
  ],
  [
    /^Answer still invalid after the repair round: .*$/s,
    'Answer still invalid after the repair round.',
  ],
];
export const maskWarning = (w: string): string =>
  SECRET_SAFE_WARNINGS.find(([re]) => re.test(w))?.[1] ?? w;

/**
 * Messages of these codes are built from locate/spawn/timer/abort code, never from model text
 * (registry, util, ACP client, the providers' locate/spawn paths).
 */
const SAFE_ERROR_CODES = new Set<AgentErrorCode>(['timeout', 'cancelled', 'unavailable']);
const CODE_TEXT: Record<AgentErrorCode | 'internal', string> = {
  process: 'failed',
  parse: 'returned an unreadable answer',
  auth: 'needs you to sign in again',
  rate_limit: 'hit a rate limit',
  unknown: 'failed',
  internal: 'failed',
  timeout: 'timed out',
  cancelled: 'was cancelled',
  unavailable: 'is unavailable',
};

/**
 * The public error of a failed run. Quiz and grading runs replace provider errors (which can carry
 * agent text: the intended answers, the rubric, the sample) with a fixed sentence; the runner's
 * own fixed messages and the safe codes pass through.
 */
export const maskRunError = (purpose: StoryPurpose, e: unknown, providerLabel: string): string => {
  const msg = oneLine(e instanceof Error ? e.message : String(e));
  if (!isSecretPurpose(purpose)) return msg;
  if (e instanceof AgentError && SAFE_ERROR_CODES.has(e.code)) return msg;
  if (e instanceof StoryRunError) return msg;
  const code = e instanceof AgentError ? e.code : 'internal';
  return `${providerLabel} ${CODE_TEXT[code]} (${code}). Retry, or try another provider.`;
};

/** Thinking and message items of quiz and grading runs would think aloud about the answers. */
function maskActivity(purpose: StoryPurpose, input: ActivityInput): ActivityInput {
  if (!isSecretPurpose(purpose)) return input;
  if (input.kind === 'thinking') return { ...input, text: 'Thinking…' };
  if (input.kind === 'message') return { ...input, text: 'Writing…' };
  return input;
}

interface PendingJob {
  key: string;
  priority: RunPriority;
  run: (signal: AbortSignal) => Promise<void>;
}

export interface StoryRunnerDeps {
  profiles: ProfileStore;
  workspaces: WorkspaceStore;
  settings: SettingsStore;
  registry: ProviderRegistry;
  bus: EventBus;
  overview: OverviewCache;
  queue: JobQueue;
  knowledge: KnowledgeService;
  log: Logger;
}

/** One transaction of one story. Helpers mutate `story` and record units, jobs and tasks. */
export class StoryTx {
  private readonly snapshot: Story;
  private readonly touched: UnitRef[] = [];
  private readonly jobs: PendingJob[] = [];
  private readonly after: (() => unknown)[] = [];
  private done = false;

  constructor(
    private readonly runner: StoryRunner,
    readonly space: ProfileSpace,
    readonly story: Story,
  ) {
    this.snapshot = structuredClone(story);
  }

  touch(ref: UnitRef): void {
    this.touched.push(ref);
  }

  /**
   * Reset a run for a new attempt (status queued) and record its job. The job is handed to the
   * queue only after the commit saved, emitted and released the lock.
   */
  enqueue(run: StoryRun, priority: RunPriority, opts: { fresh?: boolean } = {}): void {
    run.attempt += 1;
    run.status = 'queued';
    run.queuedAt = nowIso();
    run.priority = priority;
    delete run.error;
    delete run.usage;
    delete run.session;
    delete run.startedAt;
    delete run.completedAt;
    run.warnings = [];
    run.activity = [];
    const runId = run.id;
    const attempt = run.attempt;
    const key = jobKey(runId, attempt);
    this.afterCommit(() => this.space.runs.delete(runId));
    // An open language question holds every new run until the learner answers it.
    const question = this.story.language?.question;
    if (question) {
      if (!question.held.includes(runId)) question.held.push(runId);
      return;
    }
    this.jobs.push({
      key,
      priority,
      run: (signal) =>
        this.runner.execute(this.space.id, this.story.id, runId, attempt, signal, opts),
    });
  }

  /** A waiting prefetch job becomes a user job. */
  promote(run: StoryRun): void {
    if (run.status !== 'queued' || run.priority === 'user') return;
    run.priority = 'user';
    const key = jobKey(run.id, run.attempt);
    this.afterCommit(() => this.runner.promote(key));
  }

  afterCommit(fn: () => unknown): void {
    this.after.push(fn);
  }

  private fail(issue: string): never {
    this.space.stories.replace(this.story.id, this.snapshot);
    this.done = true;
    this.runner.release(this.story);
    throw new StoryCommitError(issue);
  }

  private validate(): void {
    const check = (schema: z.ZodType, value: unknown, what: string) => {
      const r = schema.safeParse(value);
      if (!r.success) {
        const issue = r.error.issues[0];
        this.fail(`${what}: ${issue?.path.join('.') ?? ''} ${issue?.message ?? 'invalid'}`.trim());
      }
    };
    for (const t of this.touched) {
      const ch = this.story.chapters.find((c) => c.id === t.chapterId);
      if (!ch) continue;
      if (t.kind === 'content') {
        if (ch.content) check(chapterContentSchema, ch.content, 'chapter content');
      } else if (t.kind === 'followUp') {
        const f = ch.followUps.find((x) => x.id === t.id);
        if (f) check(followUpSchema, f, 'follow-up');
      } else if (t.kind === 'catchUp') {
        const c = ch.catchUps.find((x) => x.id === t.id);
        if (c) check(catchUpSchema, c, 'catch-up');
      } else {
        const q = ch.quizzes.find((x) => x.id === t.id);
        if (q) check(quizSchema, q, 'quiz');
      }
    }
    check(storyHeadSchema, storyHeadOf(this.story), 'story');
    if (process.env.NODE_ENV === 'test') {
      check(storySchema, this.story, 'story file');
      try {
        checkUnitInvariants(this.story);
      } catch (e) {
        this.fail(e instanceof Error ? e.message : String(e));
      }
    }
  }

  /** validate → revision + 1 → save → emit → release the lock → start jobs → after-commit tasks. */
  commit(opts: { silent?: boolean } = {}): StoryChangeSet {
    if (this.done) throw new Error('Transaction already finished.');
    if (opts.silent && this.jobs.length) throw new Error('A silent commit cannot start jobs.');
    this.validate();
    const story = this.story;
    story.revision += 1;
    story.updatedAt = laterIso(story.updatedAt);
    this.space.stories.save(story.id);
    const set = changeSetOf(this.runner.view(story), this.touched);
    if (!opts.silent) {
      this.runner.emitChanged(set);
      this.runner.emitSummary(story);
    }
    this.done = true;
    this.runner.release(story);
    for (const job of this.jobs) this.runner.startJob(job);
    for (const fn of this.after) {
      try {
        const r = fn();
        if (r instanceof Promise)
          r.catch((e: unknown) => this.runner.warn('Post-commit task failed', e));
      } catch (e) {
        this.runner.warn('Post-commit task failed', e);
      }
    }
    return set;
  }

  /** Drop the transaction without committing (nothing changed). */
  abort(): void {
    if (this.done) return;
    this.space.stories.replace(this.story.id, this.snapshot);
    this.done = true;
    this.runner.release(this.story);
  }
}

export class StoryRunner {
  private readonly open = new Set<string>();
  private readonly live = new Map<string, LiveRun>();
  /** Job keys that must not fork a session. */
  private readonly fresh = new Set<string>();
  private closing = false;

  constructor(private readonly deps: StoryRunnerDeps) {}

  get isClosing(): boolean {
    return this.closing;
  }

  /** The knowledge profile service (handlers record inferences after their commit). */
  get knowledge(): KnowledgeService {
    return this.deps.knowledge;
  }

  assertOpen(): void {
    if (this.closing) throw new HttpError(503, 'shutting_down', 'The server is shutting down.');
  }

  // ---- transactions --------------------------------------------------------------------------

  begin(story: Story): StoryTx {
    const space = this.deps.profiles.space(story.profileId);
    if (!space || space.stories.get(story.id) !== story) throw notFound('Story');
    const key = lockKey(story);
    if (this.open.has(key)) throw new Error(`Story ${story.id} already has an open transaction.`);
    this.open.add(key);
    return new StoryTx(this, space, story);
  }

  release(story: Story): void {
    this.open.delete(lockKey(story));
  }

  /** The client view (sessions removed, live activity for pending runs). */
  view(story: Story) {
    return stripStoryForView(story, {
      liveActivity: (runId) => {
        const live = this.live.get(runId);
        return live ? live.items.slice(-STORED_ACTIVITY_LIMIT) : undefined;
      },
    });
  }

  /** The current state as a change set (no-op intents return this). */
  snapshot(story: Story): StoryChangeSet {
    return changeSetOf(stripStoryForView(story), []);
  }

  emitChanged(set: StoryChangeSet): void {
    this.deps.bus.emit({ type: 'story.changed', ...set });
  }

  emitSummary(story: Story): void {
    this.deps.bus.emit({
      type: 'story.summary',
      profileId: story.profileId,
      summary: summarizeStory(story),
    });
  }

  warn(message: string, e: unknown): void {
    this.deps.log.warn(`${message}: ${e instanceof Error ? e.message : String(e)}`);
  }

  startJob(job: PendingJob): void {
    this.deps.queue.enqueue(job.key, job.run, job.priority);
  }

  promote(key: string): void {
    this.deps.queue.promote(key);
  }

  // ---- lookups -------------------------------------------------------------------------------

  private locate(profileId: string, storyId: string, runId: string) {
    const space = this.deps.profiles.space(profileId);
    const story = space?.stories.get(storyId);
    const found = story ? findRun(story, runId) : undefined;
    return space && story && found ? { space, story, ...found } : undefined;
  }

  /** Locate a run of a story for the run routes (404 for unknown ids and records). */
  runOf(story: Story, runId: string): { run: StoryRun; where: RunLocation } {
    const found = findRun(story, runId);
    if (!found) throw notFound('Run');
    return found;
  }

  // ---- intents on runs ----------------------------------------------------------------------

  private markCancelled(run: StoryRun, error?: string): void {
    run.status = 'cancelled';
    run.completedAt = nowIso();
    if (error) run.error = error;
    else delete run.error;
    const live = this.live.get(run.id);
    if (live && live.attempt === run.attempt) {
      run.activity = live.items.slice(-STORED_ACTIVITY_LIMIT);
      this.live.delete(run.id);
    }
  }

  /** Dequeue/abort one pending run and mark it cancelled on the given object (no commit). */
  stopRun(run: StoryRun, reason: AbortReason = 'cancelled', error?: string): void {
    if (!isRunPending(run)) return;
    this.deps.queue.cancel(jobKey(run.id, run.attempt), reason);
    this.markCancelled(run, error);
  }

  /** Stop every pending job of a story (never commits or emits). */
  stopStory(story: Story, opts: { except?: string } = {}): void {
    mapRuns(
      story,
      (run) => {
        if (run.id !== opts.except) this.stopRun(run);
      },
      { includeRecords: false },
    );
  }

  cancel(story: Story, runId: string): StoryChangeSet {
    const { run, where } = this.runOf(story, runId);
    if (!isRunPending(run)) return this.snapshot(story);
    const tx = this.begin(story);
    this.stopRun(run);
    this.afterRunChange(tx, story, where);
    return tx.commit();
  }

  /** The unit that owns a run is re-emitted; a grading that ended becomes an errored attempt. */
  afterRunChange(tx: StoryTx, story: Story, where: RunLocation): void {
    if ('chapterId' in where) {
      const chapter = story.chapters.find((c) => c.id === where.chapterId);
      if (chapter) syncAttempts(chapter);
    }
    touchRun(tx, story, where);
  }

  /** Apply retry options exactly like GenerationService.retry. */
  applyOptions(run: StoryRun, body: StoryRunOptions): void {
    if (body.provider && body.provider !== run.provider) {
      run.provider = body.provider;
      delete run.model;
      delete run.effort;
      delete run.fast;
    }
    if (body.model !== undefined) {
      const model = body.model.trim();
      if (model) run.model = model;
      else delete run.model;
    }
    if (body.effort !== undefined) {
      const effort = body.effort.trim();
      if (effort) run.effort = effort;
      else delete run.effort;
    }
    if (body.fast !== undefined) run.fast = body.fast;
    if (body.detail) run.detail = body.detail;
  }

  retry(story: Story, runId: string, body: StoryRetryBody): StoryChangeSet {
    this.assertOpen();
    const { run, where } = this.runOf(story, runId);
    if (isRunPending(run)) throw conflict('Still running.');
    if (where.kind === 'outline') {
      if (story.chapters.length > 0 && !body.discardChapters)
        throw new HttpError(
          409,
          'chapters_exist',
          'Retrying the outline replaces all chapters. Confirm to discard them.',
        );
    } else if (where.kind === 'round') {
      const rounds = story.calibration.rounds;
      const round = rounds.find((r) => r.id === where.roundId);
      if (
        round !== rounds[rounds.length - 1] ||
        round?.answers ||
        story.calibration.endedAt ||
        story.phase !== 'calibrating'
      )
        throw conflict('Only the latest unanswered warm-up round can be retried.');
      if (run.status === 'done') throw conflict('This round already finished.');
    } else if (run.status === 'done') {
      throw conflict(
        where.kind === 'quiz' || where.kind === 'grade'
          ? 'This run already finished.'
          : 'Use Explain differently to regenerate.',
      );
    } else if (run.status === 'idle') {
      throw conflict("This chapter hasn't been generated yet.");
    }
    let regrade: (() => void) | undefined;
    if (where.kind === 'grade') {
      const found = locateQuestion(story, where.quizId, where.questionId);
      const question = found?.question;
      const attempt = question?.attempts[question.attempts.length - 1];
      if (!question || !attempt || attempt.id !== where.attemptId)
        throw conflict('Only the latest answer can be graded again.');
      if (isQuestionClosed(question)) throw conflict('This question is closed.');
      if (attempt.grading.status !== 'error')
        throw conflict('This answer is not waiting for a grade.');
      const errored = attempt.grading;
      regrade = () => (attempt.grading = { status: 'grading', run: errored.run });
    }
    const tx = this.begin(story);
    if (where.kind === 'outline' && body.discardChapters) {
      this.stopStory(story, { except: run.id });
      story.phase = 'outlining';
    }
    this.applyOptions(run, body);
    tx.enqueue(run, 'user', { fresh: body.fresh === true });
    regrade?.();
    touchRun(tx, story, where);
    return tx.commit();
  }

  /** Full activity log: the live one while pending, else the stored one. */
  activity(story: Story, runId: string): ActivityItem[] {
    const { run } = this.runOf(story, runId);
    const live = this.live.get(runId);
    if (live && live.attempt === run.attempt && isRunPending(run)) return [...live.items];
    return run.activity;
  }

  // ---- lifecycle -----------------------------------------------------------------------------

  /** Runs left pending by a previous process can never finish: mark them failed (silently). */
  repairInterrupted(): number {
    let count = 0;
    for (const space of this.deps.profiles.allSpaces()) {
      for (const story of space.stories.all()) {
        let changed = 0;
        const held = heldRuns(story);
        mapRuns(
          story,
          (run) => {
            // Runs waiting for the language question never started: they still wait.
            if (!isRunPending(run) || held.has(run.id)) return;
            run.status = 'error';
            run.error = 'Interrupted (server restarted)';
            run.completedAt ??= nowIso();
            changed++;
          },
          { includeRecords: false },
        );
        if (!changed) continue;
        count += changed;
        for (const chapter of story.chapters) syncAttempts(chapter);
        const tx = new StoryTx(this, space, story);
        tx.commit({ silent: true });
      }
    }
    return count;
  }

  /** Server shutdown: pending runs → cancelled "Server stopped"; their jobs are aborted. */
  shutdown(): void {
    this.closing = true;
    for (const space of this.deps.profiles.allSpaces()) {
      for (const story of space.stories.all()) {
        let pending = false;
        const held = heldRuns(story);
        mapRuns(story, (run) => void (isRunPending(run) && !held.has(run.id) && (pending = true)), {
          includeRecords: false,
        });
        if (!pending) continue;
        try {
          const tx = this.begin(story);
          mapRuns(
            story,
            (run) => void (!held.has(run.id) && this.stopRun(run, 'shutdown', 'Server stopped')),
            { includeRecords: false },
          );
          for (const chapter of story.chapters) {
            syncAttempts(chapter);
            if (chapter.quizzes.length) touchQuiz(tx, chapter);
          }
          tx.commit();
        } catch (e) {
          this.warn(`Could not stop story ${story.id}`, e);
        }
      }
    }
  }

  // ---- running -------------------------------------------------------------------------------

  private resolveRunOptions(run: StoryRun, settings: Settings) {
    const providerSettings = settings.providers[run.provider];
    const model = run.model || providerSettings.model || undefined;
    const { efforts, fast: fastSupported } = PROVIDER_RUN_OPTIONS[run.provider];
    const effort = efforts.length ? run.effort || providerSettings.effort || undefined : undefined;
    const fast = fastSupported && (run.fast ?? providerSettings.fast);
    return { providerSettings, model, effort, fast };
  }

  /** Commit a terminal state in a fresh transaction (when the story still has this attempt). */
  private finishRun(
    located: { story: Story; run: StoryRun; where: RunLocation },
    attempt: number,
    patch: (run: StoryRun) => void,
  ): void {
    const { story, run, where } = located;
    if (run.attempt !== attempt || run.status !== 'running') return;
    const tx = this.begin(story);
    patch(run);
    this.afterRunChange(tx, story, where);
    tx.commit();
  }

  async execute(
    profileId: string,
    storyId: string,
    runId: string,
    attempt: number,
    signal: AbortSignal,
    opts: { fresh?: boolean } = {},
  ): Promise<void> {
    const key = jobKey(runId, attempt);
    if (opts.fresh) this.fresh.add(key);
    try {
      await this.executeOnce(profileId, storyId, runId, attempt, signal);
    } finally {
      this.fresh.delete(key);
    }
  }

  private async executeOnce(
    profileId: string,
    storyId: string,
    runId: string,
    attempt: number,
    signal: AbortSignal,
  ): Promise<void> {
    const first = this.locate(profileId, storyId, runId);
    if (!first || first.run.attempt !== attempt || first.run.status !== 'queued') return;
    const settings = this.deps.settings.get();
    const timeoutSec = settings.timeoutSec;
    const started = Date.now();
    const live: LiveRun = { attempt, items: [], lastTs: 0 };
    {
      const tx = this.begin(first.story);
      first.run.status = 'running';
      first.run.startedAt = nowIso();
      this.live.set(runId, live);
      touchRun(tx, first.story, first.where);
      tx.commit();
    }

    const current = () => {
      const l = this.locate(profileId, storyId, runId);
      return l && l.run.attempt === attempt && l.run.status === 'running' ? l : undefined;
    };
    const emitActivity = (input: ActivityInput) => {
      const item = pushActivity(live, input);
      this.deps.bus.emit({ type: 'story.activity', profileId, storyId, runId, item });
    };
    const purpose = first.run.purpose;
    const secret = isSecretPurpose(purpose);
    const onActivity = (input: ActivityInput) => {
      if (current()) emitActivity(maskActivity(purpose, input));
    };
    const providerLabel = StoryRunner.providerLabel(first.run.provider);
    const finalize = (run: StoryRun) => {
      run.completedAt = nowIso();
      run.activity = live.items.slice(-STORED_ACTIVITY_LIMIT);
      if (this.live.get(runId) === live) this.live.delete(runId);
    };

    try {
      const { story, run, where } = first;
      const handler = HANDLERS[run.purpose];
      if (!handler) throw new StoryRunError(`Runs of type ${run.purpose} are not supported yet.`);
      let workspace: Workspace | null = null;
      let folders: { alias: string; path: string }[];
      if (story.kind === 'code') {
        workspace = story.workspaceId
          ? (this.deps.workspaces.get(story.workspaceId) ?? null)
          : null;
        if (!workspace) throw new StoryRunError('The workspace of this story no longer exists.');
        folders = workspace.folders.map((f) => ({ alias: f.alias, path: f.path }));
      } else {
        // General stories: the agent runs in the story's empty scratch folder (read-only tools).
        let path: string;
        try {
          path = await ensureScratch(first.space, story.id);
        } catch (e) {
          this.deps.log.warn(
            `Scratch folder of story ${story.id} failed (${e instanceof Error ? e.message : String(e)}).`,
          );
          throw new StoryRunError("The story's working folder couldn't be created.");
        }
        if (!current()) return;
        folders = [{ alias: SCRATCH_ALIAS, path }];
      }
      const info = await this.deps.registry.info(run.provider, settings);
      if (!info.enabled)
        throw new StoryRunError(`${info.name} is disabled. Enable it in Settings → Providers.`);
      if (!info.available)
        throw new StoryRunError(
          `${info.name} is not available${info.reason ? `: ${info.reason}` : '.'}`,
        );
      if (!current()) return;
      const { providerSettings, model, effort, fast } = this.resolveRunOptions(run, settings);
      const optionText = [model, effort && `${effort} effort`, fast && 'fast'].filter(Boolean);
      onActivity({
        kind: 'status',
        text: `Starting ${info.name}${optionText.length ? ` (${optionText.join(', ')})` : ''}`,
      });
      const latest = current();
      if (!latest) return;
      const target = handler.target(latest.story, where);
      const task = await buildStoryTask(latest.story, target, {
        detail: run.detail,
        workspace,
        settings,
        overview: this.deps.overview,
        log: this.deps.log,
        knowledge: latest.space.knowledge.get().entries,
      });
      const ready = current();
      if (!ready) return;
      const source = forkSource(ready.story, where);
      const forkSessionId =
        providerSettings.reuseSessions &&
        info.capabilities.fork &&
        source?.provider === run.provider &&
        !this.fresh.has(jobKey(runId, attempt))
          ? source.id
          : undefined;
      const ctx = handler.context(ready.story, target, {
        confirmedKeys: this.deps.knowledge.confirmedKeys(ready.space),
      });
      const result = await this.deps.registry.get(run.provider).run({
        purpose: run.purpose,
        storyTask: task,
        prompt: buildStoryPrompt(task),
        outputSchema: handler.schema,
        folders,
        ...(model ? { model } : {}),
        ...(effort ? { effort } : {}),
        fast,
        providerSettings,
        settings,
        ...(forkSessionId ? { forkSessionId } : {}),
        timeoutMs: timeoutSec * 1000,
        signal,
        onActivity,
        validate: (output) => {
          const r = handler.normalize(output, ctx);
          if (!r.ok) return { ok: false, error: r.error };
          const problem = handler.lint?.(r.value, task);
          return problem === undefined ? { ok: true } : { ok: false, error: problem };
        },
      });
      if (!current()) return;
      const normalized = handler.normalize(result.output, ctx);
      if (!normalized.ok)
        throw new StoryRunError(
          `The answer is not a valid ${handler.name}: ${normalized.error}`,
          result,
        );
      const verified = await handler.verify(normalized.value, workspace);
      if (!current()) return;
      if (repaired(result.warnings) && result.rawText) {
        await ready.space.runs.save(runId, result.rawText).catch(() => undefined);
      }
      const done = current();
      if (!done) return;
      const tx = this.begin(done.story);
      try {
        const r = done.run;
        r.status = 'done';
        r.usage = { ...result.usage, durationMs: result.usage?.durationMs ?? Date.now() - started };
        if (result.session) r.session = result.session;
        const providerWarnings = secret ? result.warnings.map(maskWarning) : result.warnings;
        r.warnings = unique([...normalized.warnings, ...verified.warnings, ...providerWarnings]);
        finalize(r);
        delete r.error;
        const extra = handler.apply(tx, done.story, where, verified.value, this);
        if (extra?.length) r.warnings = unique([...r.warnings, ...extra]);
      } catch (e) {
        tx.abort();
        throw e;
      }
      try {
        tx.commit();
      } catch (e) {
        if (!(e instanceof StoryCommitError)) throw e;
        this.deps.log.error(`Story run ${runId} produced an invalid result`, e);
        const again = this.locate(profileId, storyId, runId);
        if (again && again.run.attempt === attempt && again.run.status === 'running') {
          const tx = this.begin(again.story);
          again.run.status = 'error';
          again.run.error = e.message;
          finalize(again.run);
          this.afterRunChange(tx, again.story, again.where);
          tx.commit();
        }
      }
    } catch (e) {
      if (!current()) return;
      const partial =
        e instanceof AgentError ? e.partial : e instanceof StoryRunError ? e.partial : undefined;
      const reasonNow = signal.aborted ? (signal.reason as AbortReason | undefined) : undefined;
      const errorCode = e instanceof AgentError ? e.code : undefined;
      const plain = reasonNow === undefined && errorCode !== 'timeout' && errorCode !== 'cancelled';
      const fullMessage = oneLine(e instanceof Error ? e.message : String(e));
      const publicMessage = maskRunError(purpose, e, providerLabel);
      const masked = plain && publicMessage !== fullMessage;
      if (masked || partial?.rawText) {
        // A masked failure keeps its full message in the raw output (behind the raw gate).
        const text = masked
          ? `Error: ${fullMessage}\n\n${partial?.rawText ?? ''}`
          : (partial?.rawText as string);
        const space = this.deps.profiles.space(profileId);
        await space?.runs.save(runId, text).catch(() => undefined);
      }
      const located = current();
      if (!located) return;
      const reason = signal.aborted ? (signal.reason as AbortReason | undefined) : undefined;
      const code = e instanceof AgentError ? e.code : undefined;
      this.finishRun(located, attempt, (run) => {
        if (partial?.usage) run.usage = { ...partial.usage };
        if (partial?.session) run.session = partial.session;
        if (partial?.warnings?.length)
          run.warnings = unique(secret ? partial.warnings.map(maskWarning) : partial.warnings);
        if (reason === 'timeout' || code === 'timeout') {
          const message = `Timed out after ${timeoutSec} s`;
          emitActivity({ kind: 'error', text: message });
          run.status = 'error';
          run.error = message;
          finalize(run);
        } else if (reason !== undefined || code === 'cancelled') {
          this.markCancelled(run, reason === 'shutdown' ? 'Server stopped' : undefined);
          finalize(run);
        } else {
          const message = publicMessage;
          if (!(e instanceof AgentError || e instanceof StoryRunError))
            this.deps.log.error(`Story run ${runId} failed unexpectedly`, e);
          emitActivity({ kind: 'error', text: message });
          run.status = 'error';
          run.error = message;
          finalize(run);
        }
      });
    }
  }

  /** Label of a provider (for messages). */
  static providerLabel(id: StoryRun['provider']): string {
    return PROVIDER_LABELS[id];
  }
}
