/**
 * Story flows: load/open stories and run every user intent through the API. Mutation responses
 * are change sets and go through the same revision rules as SSE events (idempotent). Flows never
 * throw; errors become toasts.
 */
import {
  exportFileName,
  PROVIDER_RUN_OPTIONS,
  summarizeStory,
  type CalibrationBody,
  type StoryLanguageBody,
  type Level,
  type QuizAnswer,
  type RegenerateBody,
  type StoryChangeSet,
  type StoryRetryBody,
  type StoryRunOptions,
  type StorySummary,
} from '@codesplainer/shared';
import { api, ApiRequestError, download, errorMessage } from '../lib/api';
import { navigate, routes } from '../lib/router';
import { effectiveAskChoice } from './selectors';
import { getState, setState } from './store';
import {
  applyChangeSet,
  applyFetchedStory,
  applyFetchedStoryActivity,
  upsertStorySummary,
} from './storyReducers';
import { confirmAction, jumpToCatchUp, openDialog, promptText, reportError, toast } from './ui';

/** Provider / model / detail of the ask bar, as story run options. */
export function storyRunChoice(): StoryRunOptions {
  const s = getState();
  const choice = effectiveAskChoice(s.askPrefs, s.settings, s.providers);
  const options = PROVIDER_RUN_OPTIONS[choice.provider];
  return {
    provider: choice.provider,
    ...(choice.model ? { model: choice.model } : {}),
    detail: choice.detail,
    ...(options.efforts.includes(choice.effort) ? { effort: choice.effort } : {}),
    ...(options.fast ? { fast: choice.fast } : {}),
  };
}

// ---- loading ---------------------------------------------------------------------------------

export async function loadStories(): Promise<void> {
  const profileId = getState().profileId;
  if (!profileId) return;
  try {
    const { stories } = await api.listStories();
    if (getState().profileId !== profileId) return;
    setState((s) => {
      let list = stories;
      // Summaries from events that are newer than this snapshot win.
      for (const local of s.storySummaries) list = upsertStorySummary(list, local);
      return {
        storySummaries: list.filter((x) => stories.some((y) => y.id === x.id)),
        storySummariesLoaded: true,
      };
    });
  } catch (err) {
    reportError(err, "Couldn't load the stories");
  }
}

export async function loadStory(id: string): Promise<void> {
  try {
    const view = await api.getStory(id);
    setState((s) => ({ ...applyFetchedStory(s, view), storyStatus: 'ready', storyError: null }));
  } catch (err) {
    if (getState().storyId !== id) return;
    const status = err instanceof ApiRequestError ? err.status : 0;
    setState({ storyStatus: 'error', storyError: { message: errorMessage(err), status } });
  }
}

/** Show a story: clear the previous one, buffer events until the fetch arrives. */
export async function openStory(id: string): Promise<void> {
  if (getState().storyId === id && getState().story) return;
  setState({
    storyId: id,
    story: null,
    storyBuffer: [],
    storyStale: false,
    storyDeleted: false,
    storyActivity: {},
    storyStatus: 'loading',
    storyError: null,
  });
  await loadStory(id);
}

export function closeStory(): void {
  setState({ storyId: null, story: null, storyBuffer: [], storyStatus: 'idle', storyError: null });
}

/** Apply a mutation response (a change set) to the open story. */
export function applyStoryResponse(set: StoryChangeSet): void {
  const { state, effects } = applyChangeSet(getState(), set);
  if (state !== getState()) setState(state);
  if (effects.some((e) => e.type === 'story-stale')) void loadStory(set.storyId);
}

export async function loadStoryActivity(storyId: string, runId: string): Promise<void> {
  try {
    const { activity } = await api.getStoryRunActivity(storyId, runId);
    if (getState().storyId !== storyId) return;
    setState((s) => applyFetchedStoryActivity(s, runId, activity));
  } catch {
    // Live events keep coming; a failed fetch is not worth a toast.
  }
}

// ---- intents ----------------------------------------------------------------------------------

async function mutate(
  title: string,
  call: () => Promise<StoryChangeSet>,
): Promise<StoryChangeSet | null> {
  try {
    const set = await call();
    applyStoryResponse(set);
    return set;
  } catch (err) {
    reportError(err, title);
    return null;
  }
}

/** Create a story and open it: a code story in a workspace, or a general one (no workspace). */
export async function createStory(workspaceId: string | null, question: string): Promise<boolean> {
  try {
    const view = await api.createStory({
      ...(workspaceId ? { kind: 'code' as const, workspaceId } : { kind: 'general' as const }),
      question,
      calibrate: !getState().skipWarmUp,
      ...storyRunChoice(),
    });
    setState((s) => ({
      storySummaries: upsertStorySummary(s.storySummaries, summarizeStory(view)),
    }));
    navigate(routes.story(view.id));
    return true;
  } catch (err) {
    reportError(err, "Couldn't start the story");
    return false;
  }
}

export const setCurrentChapter = (storyId: string, chapterId: string) =>
  mutate("Couldn't open the chapter", () =>
    api.updateStory(storyId, { currentChapterId: chapterId }),
  );

export const generateChapter = (storyId: string, chapterId: string) =>
  mutate("Couldn't start the chapter", () =>
    api.generateChapter(storyId, chapterId, storyRunChoice()),
  );

export const setUnderstood = (storyId: string, chapterId: string, understood: boolean) =>
  mutate("Couldn't update the chapter", () => api.setUnderstood(storyId, chapterId, understood));

export const askChapter = (storyId: string, chapterId: string, question: string) =>
  mutate("Couldn't ask the question", () =>
    api.askChapter(storyId, chapterId, { question, ...storyRunChoice() }),
  );

export const regenerateChapter = (
  storyId: string,
  chapterId: string,
  variant: RegenerateBody['variant'],
) =>
  mutate("Couldn't rewrite the chapter", () =>
    api.regenerateChapter(storyId, chapterId, { variant }),
  );

export const retryStoryRun = (storyId: string, runId: string, body: StoryRetryBody = {}) =>
  mutate("Couldn't retry", () => api.retryStoryRun(storyId, runId, body));

export const cancelStoryRun = (storyId: string, runId: string) =>
  mutate("Couldn't cancel", () => api.cancelStoryRun(storyId, runId));

export const deleteFollowUp = (storyId: string, followUpId: string) =>
  mutate("Couldn't delete the question", () => api.deleteFollowUp(storyId, followUpId));

export const deleteCatchUp = (storyId: string, catchUpId: string) =>
  mutate("Couldn't remove the catch-up", () => api.deleteCatchUp(storyId, catchUpId));

// ---- warm-up questions and assumed knowledge -----------------------------------------------

/** Where the calibration card of a round is (question index; the summary after the last). */
export function setCalibrationCursor(roundId: string, index: number): void {
  setState((s) => ({ calibrationCursor: { ...s.calibrationCursor, [roundId]: index } }));
}

/** Submit a round's answers: the story round, or a chapter's mid-story round. */
export const submitCalibration = (storyId: string, body: CalibrationBody, chapterId?: string) =>
  mutate("Couldn't send your answers", () =>
    chapterId
      ? api.submitChapterCalibration(storyId, chapterId, body)
      : api.submitCalibration(storyId, body),
  );

/**
 * The story's answer language: answer its open language question (an option or a typed name), or
 * change it from the header (a name; null = automatic).
 */
export const setStoryLanguage = (storyId: string, body: StoryLanguageBody) =>
  mutate("Couldn't change the answer language", () => api.setStoryLanguage(storyId, body));

/** "Skip, just explain" (story) or skip a chapter's questions. */
export const skipCalibration = (storyId: string, chapterId?: string) =>
  mutate("Couldn't skip the questions", () =>
    chapterId ? api.skipChapterCalibration(storyId, chapterId) : api.skipCalibration(storyId),
  );

/** "I don't actually know this": catch-up, prerequisite chapter or just the profile. */
export async function correctAssumption(
  storyId: string,
  assumptionId: string,
  level: Level = 'none',
): Promise<void> {
  const set = await mutate("Couldn't record that", () =>
    api.correctAssumption(storyId, assumptionId, level),
  );
  if (set) toast({ title: 'Noted. Codesplainer will explain it.' });
}

/** "Yes, I know this": confirm the concept in the knowledge profile. */
export const confirmAssumption = (storyId: string, assumptionId: string) =>
  mutate("Couldn't confirm that", () => api.confirmAssumption(storyId, assumptionId));

/** Outline retry: confirm when chapters with progress would be discarded. */
export async function retryOutline(storyId: string): Promise<void> {
  const story = getState().story;
  if (!story || story.id !== storyId || !story.outline.run) return;
  const chapters = story.chapters;
  const needsConfirm = chapters.some((c) => c.content || c.followUps.length > 0 || c.understoodAt);
  if (
    needsConfirm &&
    !(await confirmAction({
      title: `Replace all ${chapters.length} chapters?`,
      message: 'Their content, questions and progress are lost.',
      confirmLabel: 'Replace',
      danger: true,
    }))
  )
    return;
  await retryStoryRun(storyId, story.outline.run.id, {
    ...(chapters.length ? { discardChapters: true } : {}),
  });
}

export async function renameStory(storyId: string, title: string): Promise<void> {
  const trimmed = title.trim();
  if (!trimmed) return;
  await mutate("Couldn't rename the story", () => api.updateStory(storyId, { title: trimmed }));
  setState((s) => ({
    storySummaries: s.storySummaries.map((x) => (x.id === storyId ? { ...x, title: trimmed } : x)),
  }));
}

export async function renameStoryFlow(story: Pick<StorySummary, 'id' | 'title'>): Promise<void> {
  const title = await promptText({
    title: 'Rename story',
    label: 'Title',
    initialValue: story.title,
    submitLabel: 'Rename',
    maxLength: 200,
  });
  if (title) await renameStory(story.id, title);
}

export async function exportStory(story: Pick<StorySummary, 'id' | 'title'>): Promise<void> {
  try {
    await download(api.storyExportUrl(story.id), exportFileName(story.title, 'story'));
  } catch (err) {
    reportError(err, "Couldn't export the story");
  }
}

export async function deleteStoryFlow(
  story: Pick<StorySummary, 'id' | 'title' | 'workspaceId'>,
): Promise<boolean> {
  const ok = await confirmAction({
    title: `Delete “${story.title}”?`,
    message: 'Its chapters, questions and progress are deleted. This cannot be undone.',
    confirmLabel: 'Delete',
    danger: true,
  });
  if (!ok) return false;
  try {
    await api.deleteStory(story.id);
    setState((s) => ({ storySummaries: s.storySummaries.filter((x) => x.id !== story.id) }));
    if (getState().storyId === story.id) {
      closeStory();
      navigate(story.workspaceId ? routes.workspace(story.workspaceId) : routes.stories());
    }
    toast({ title: 'Story deleted' });
    return true;
  } catch (err) {
    reportError(err, "Couldn't delete the story");
    return false;
  }
}

export function showStoryRawOutput(
  storyId: string,
  runId: string,
  title: string,
  note?: string,
): void {
  openDialog({ type: 'story-raw-output', storyId, runId, title, ...(note ? { note } : {}) });
}

// ---- control questions -----------------------------------------------------------------------

export const quizDraftKey = (quizId: string, questionId: string) => `${quizId}:${questionId}`;

export function setQuizDraft(quizId: string, questionId: string, answer: QuizAnswer): void {
  setState((s) => ({
    quizDrafts: { ...s.quizDrafts, [quizDraftKey(quizId, questionId)]: answer },
  }));
}

/** "Test my understanding". */
export const startQuiz = (storyId: string, chapterId: string) =>
  mutate("Couldn't start the quiz", () => api.createQuiz(storyId, chapterId, storyRunChoice()));

/** "Try another question": shows this question's answer and asks a new one on its concept. */
export const tryAnotherQuestion = (
  storyId: string,
  chapterId: string,
  quizId: string,
  questionId: string,
) =>
  mutate("Couldn't ask another question", () =>
    api.createQuiz(storyId, chapterId, { anotherOf: { quizId, questionId }, ...storyRunChoice() }),
  );

/** "Add another question": one extra question for a question the quiz had to skip. */
export const addQuizQuestion = (storyId: string, chapterId: string, quizId: string) =>
  mutate("Couldn't add a question", () =>
    api.createQuiz(storyId, chapterId, { extraFor: quizId, ...storyRunChoice() }),
  );
/** Check answer: graded on the server (typed kinds at once, free text by a grading run). */
export const answerQuestion = (
  storyId: string,
  quizId: string,
  questionId: string,
  answer: QuizAnswer,
) =>
  mutate("Couldn't check the answer", () =>
    api.answerQuestion(storyId, quizId, questionId, answer),
  );

/** Show the answer (also "Move on"). */
export const revealQuestion = (storyId: string, quizId: string, questionId: string) =>
  mutate("Couldn't show the answer", () => api.revealQuestion(storyId, quizId, questionId));

/** "Re-explain differently": a catch-up aimed at the misconception. */
/** "Re-explain differently": the new catch-up is added above the chapter; the reader jumps to it. */
export async function reexplainQuestion(storyId: string, quizId: string, questionId: string) {
  const before = new Set(
    getState().story?.chapters.flatMap((c) => c.catchUps.map((u) => u.id)) ?? [],
  );
  const set = await mutate("Couldn't start the re-explanation", () =>
    api.reexplainQuestion(storyId, quizId, questionId, storyRunChoice()),
  );
  const added = set?.changes.find((c) => c.kind === 'catchUp' && !before.has(c.catchUp.id));
  if (added?.kind === 'catchUp') jumpToCatchUp(added.catchUp.id);
  return set;
}
