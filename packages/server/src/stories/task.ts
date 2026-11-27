/**
 * StoryTask: a deep-cloned snapshot of everything a story run needs (prompt building and the
 * offline mock read only this, so later mutations of the story never leak into a running job).
 */
import {
  stripStoryForView,
  type DetailLevel,
  type Settings,
  type Story,
  type StoryKind,
  type StoryView,
  type Workspace,
  type WorkspaceOverview,
} from '@codesplainer/shared';
import type { OverviewCache } from '../fs/overview';
import type { Logger } from '../log';

/** What the run is about. */
export type StoryTarget =
  | { purpose: 'story-outline' }
  | {
      purpose: 'story-chapter';
      chapterId: string;
      /** Mid-story questions are allowed (first run, not calibrated yet; M2). */
      allowQuestions: boolean;
      /** Set for "Explain differently / more simply". */
      variant?: 'different' | 'simpler';
    }
  | { purpose: 'story-followup'; chapterId: string; followUpId: string }
  | { purpose: 'story-catchup'; chapterId: string; catchUpId: string };

/** One line of the learner's knowledge digest (M2). */
export interface DigestLine {
  key: string;
  label: string;
  level: string;
  status: 'confirmed' | 'inferred';
}

/** A calibration question with the learner's answer (M2). */
export interface QaLine {
  question: string;
  answer: string;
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
  knowledge: DigestLine[];
  calibrationQa: QaLine[];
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
  },
): Promise<StoryTask> {
  const task: StoryTask = {
    story: stripStoryForView(story),
    kind: story.kind,
    workspace: opts.workspace ? structuredClone(opts.workspace) : null,
    target: structuredClone(target),
    detail: opts.detail,
    settings: opts.settings,
    knowledge: [],
    calibrationQa: [],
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
