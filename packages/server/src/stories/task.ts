/**
 * StoryTask: a deep-cloned snapshot of everything a story run needs (prompt building and the
 * offline mock read only this, so later mutations of the story never leak into a running job).
 */
import {
  stripStoryForView,
  type DetailLevel,
  type KnowledgeEntry,
  type Settings,
  type Story,
  type StoryKind,
  type StoryView,
  type Workspace,
  type WorkspaceOverview,
} from '@codesplainer/shared';
import type { OverviewCache } from '../fs/overview';
import { calibrationQa, profileDigest, type DigestLine, type QaLine } from '../knowledge/digest';
import type { Logger } from '../log';

export type { DigestLine, QaLine };

/** What the run is about. */
export type StoryTarget =
  | { purpose: 'story-calibration'; roundId: string }
  | { purpose: 'story-outline' }
  | {
      purpose: 'story-chapter';
      chapterId: string;
      /** Mid-story questions are allowed (the chapter hasn't asked before). */
      allowQuestions: boolean;
      /** This run follows the chapter's answered (or skipped) mid-story questions. */
      afterQuestions?: boolean;
      /** Set for "Explain differently / more simply". */
      variant?: 'different' | 'simpler';
    }
  | { purpose: 'story-followup'; chapterId: string; followUpId: string }
  | { purpose: 'story-catchup'; chapterId: string; catchUpId: string };

/** An "Other" free-text answer the run should interpret (`inferences` with `otherOf`). */
export interface OtherAnswer {
  questionId: string;
  concept: { key: string; label: string };
  question: string;
  text: string;
}

export interface StoryTask {
  story: StoryView;
  kind: StoryKind;
  /** null for general stories. */
  workspace: Workspace | null;
  target: StoryTarget;
  /** Detail level of this run. */
  detail: DetailLevel;
  settings: Settings;
  overview?: WorkspaceOverview;
  tree?: string;
  /** Learner digest (≤ 150 profile entries, relevant first). */
  knowledge: DigestLine[];
  /** The story's calibration questions and answers. */
  calibrationQa: QaLine[];
  /** "Other" answers this run interprets. */
  otherAnswers: OtherAnswer[];
}

/** The "Other" answers a run should interpret (each is interpreted by the first run that sees it). */
export function otherAnswersFor(story: Story, target: StoryTarget): OtherAnswer[] {
  let round: Story['calibration']['rounds'][number] | undefined;
  const rounds = story.calibration.rounds;
  if (target.purpose === 'story-calibration') {
    const index = rounds.findIndex((r) => r.id === target.roundId);
    round = index > 0 ? rounds[index - 1] : undefined;
  } else if (target.purpose === 'story-outline') {
    // The last answered round, unless a later round ran (and interpreted it) already.
    const index = rounds.findLastIndex((r) => r.answers);
    const interpreted = rounds.slice(index + 1).some((r) => r.run.status === 'done');
    round = index >= 0 && !interpreted ? rounds[index] : undefined;
  } else if (target.purpose === 'story-chapter' && target.afterQuestions) {
    // Every run after the answers until one of them finished with content (retries included).
    const record = story.chapters.find((c) => c.id === target.chapterId)?.needsInput;
    round = record?.interpretedAt ? undefined : record;
  }
  if (!round?.answers) return [];
  return round.answers.flatMap((a) => {
    const q = round.questions.find((x) => x.id === a.questionId);
    const text = a.other?.trim();
    return q && text && !a.skipped
      ? [{ questionId: q.id, concept: q.concept, question: q.text, text }]
      : [];
  });
}

export async function buildStoryTask(
  story: Story,
  target: StoryTarget,
  opts: {
    detail: DetailLevel;
    workspace: Workspace | null;
    settings: Settings;
    overview: OverviewCache;
    log: Logger;
    knowledge: readonly KnowledgeEntry[];
  },
): Promise<StoryTask> {
  const task: StoryTask = {
    story: stripStoryForView(story),
    kind: story.kind,
    workspace: opts.workspace ? structuredClone(opts.workspace) : null,
    target: structuredClone(target),
    detail: opts.detail,
    settings: opts.settings,
    knowledge: profileDigest(opts.knowledge, story),
    calibrationQa: calibrationQa(story),
    otherAnswers: otherAnswersFor(story, target),
  };
  if (opts.workspace && story.kind === 'code') {
    try {
      const scan = await opts.overview.get(opts.workspace);
      task.overview = scan.overview;
      task.tree = scan.tree;
    } catch (e) {
      opts.log.warn(`Workspace scan failed (${e instanceof Error ? e.message : String(e)}).`);
    }
  }
  return task;
}
