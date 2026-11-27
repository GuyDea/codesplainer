/** Story screen shortcuts (see ShortcutsDialog): [ ] chapters, g understood + next, t quiz, Esc, mod+b. */
import { canUseChapter, isRunPending, type StoryView } from '@codesplainer/shared';
import { useHotkeys } from '../../lib/hotkeys';
import { navigate, routes } from '../../lib/router';
import { closeRightPanel, getState, setUnderstood, startQuiz, toggleSidebar } from '../../store';
import { followCurrent } from './ChapterActions';

export function useStoryHotkeys(story: StoryView | null, shownChapterId: string | null): void {
  const go = (delta: -1 | 1) => {
    if (!story) return;
    const index = story.chapters.findIndex((c) => c.id === shownChapterId);
    const next = story.chapters[index + delta];
    if (next) navigate(routes.story(story.id, next.id));
  };
  useHotkeys([
    { combo: '[', handler: () => go(-1) },
    { combo: ']', handler: () => go(1) },
    {
      combo: 'g',
      handler: () => {
        const chapter = story?.chapters.find((c) => c.id === shownChapterId);
        if (!story || !chapter || !canUseChapter(chapter) || chapter.understoodAt) return;
        void setUnderstood(story.id, chapter.id, true).then((set) => followCurrent(story, set));
      },
    },
    {
      combo: 'escape',
      preventDefault: false,
      handler: () => {
        if (getState().rightPanel) closeRightPanel();
        else (document.activeElement as HTMLElement | null)?.blur?.();
      },
    },
    {
      combo: 't',
      handler: () => {
        const chapter = story?.chapters.find((c) => c.id === shownChapterId);
        if (!story || !chapter || !canUseChapter(chapter)) return;
        if (chapter.quizzes.some((q) => isRunPending(q.run))) return;
        void startQuiz(story.id, chapter.id);
      },
    },
    { combo: 'mod+b', handler: () => toggleSidebar() },
  ]);
}
