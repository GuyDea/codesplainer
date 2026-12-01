/** The story's answer language: the language question card, where it shows, the header control. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  LanguageQuestion,
  LanguageSwitch,
  StoryChangeSet,
  StoryView,
} from '@codesplainer/shared';
import { api } from '../../src/lib/api';
import { setState } from '../../src/store';
import { initialDataState } from '../../src/store/reducers';
import { FollowUpThread } from '../../src/screens/story/FollowUpThread';
import {
  LanguageQuestionCard,
  languageQuestionInline,
} from '../../src/screens/story/LanguageQuestionCard';
import { StoryLanguageControl } from '../../src/screens/story/StoryLanguageControl';
import {
  LanguageSwitchNote,
  languageSwitchInline,
} from '../../src/screens/story/LanguageSwitchNote';
import { AT, chapter, followUp, run, storyView } from './fixtures';

const set: StoryChangeSet = { profileId: 'default', storyId: 's1', revision: 9, changes: [] };
let language: ReturnType<typeof vi.spyOn>;
let regenerate: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  setState({ ...initialDataState(), toasts: [] });
  language = vi.spyOn(api, 'setStoryLanguage').mockResolvedValue(set);
  regenerate = vi.spyOn(api, 'regenerateChapter').mockResolvedValue(set);
  vi.spyOn(api, 'getStoryRunActivity').mockResolvedValue({ activity: [] });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const start: LanguageQuestion = {
  id: 'lq1',
  kind: 'start',
  suggested: 'Czech',
  current: 'English',
  text: 'Explain TCP in Czech',
  options: [
    { id: 'suggested', label: 'Czech', language: 'Czech' },
    { id: 'current', label: 'English (the language of your question)', language: 'English' },
  ],
  trigger: {},
  held: [],
  askedAt: AT,
};
const key = (k: string) =>
  act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })));

describe('LanguageQuestionCard', () => {
  it('asks in the warm-up card; a number key answers in one go', async () => {
    const story = storyView({ id: 's1', language: { question: start } });
    render(<LanguageQuestionCard story={story} />);
    const card = screen.getByRole('region', { name: 'Answer language question' });
    expect(card.textContent).toContain('Which language should I answer in?');
    expect(card.textContent).toContain('English (the language of your question)');
    // Not a knowledge question: no skipping, no "About:" concept line.
    expect(screen.queryByRole('button', { name: /Skip/ })).toBeNull();
    expect(card.textContent).not.toContain('About:');
    await act(async () => key('1'));
    expect(language).toHaveBeenCalledWith('s1', { questionId: 'lq1', optionId: 'suggested' });
  });

  it('"Other…" sends a typed language name', async () => {
    render(<LanguageQuestionCard story={storyView({ id: 's1', language: { question: start } })} />);
    fireEvent.click(screen.getByRole('button', { name: /Other/ }));
    fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'Slovak' } });
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Answer in this language' })),
    );
    expect(language).toHaveBeenCalledWith('s1', { questionId: 'lq1', other: 'Slovak' });
  });

  it('a switch question names both languages', () => {
    const q: LanguageQuestion = {
      ...start,
      kind: 'switch',
      suggested: 'Czech',
      current: 'English',
      options: [
        { id: 'current', label: 'Continue in English', language: 'English' },
        { id: 'suggested', label: 'Switch to Czech', language: 'Czech' },
      ],
    };
    render(<LanguageQuestionCard story={storyView({ id: 's1', language: { question: q } })} />);
    expect(screen.getByText('Continue in English or switch to Czech?')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Switch to Czech/ })).toBeTruthy();
  });
});

describe('inline placement', () => {
  it('shows above the follow-up whose answer waits for it', () => {
    const f = followUp({
      id: 'f1',
      question: 'Jak funguje řízení toku?',
      run: run({ status: 'queued' }),
    });
    const ch = chapter({ id: 'c1', followUps: [f] });
    const story: StoryView = storyView({
      id: 's1',
      phase: 'reading',
      chapters: [ch],
      language: {
        detected: 'English',
        question: { ...start, kind: 'switch', trigger: { chapterId: 'c1', followUpId: 'f1' } },
      },
    });
    render(<FollowUpThread story={story} chapter={ch} />);
    expect(screen.getByRole('region', { name: 'Answer language question' })).toBeTruthy();
  });
});

describe('the switch note', () => {
  const switchedStory = (trigger: LanguageSwitch['trigger']) => {
    const f = followUp({ id: 'f1', question: 'Jak funguje řízení toku v TCP?' });
    const ch = chapter({ id: 'c1', followUps: [f] });
    const story = storyView({
      id: 's1',
      phase: 'reading',
      chapters: [ch],
      language: {
        detected: 'Czech',
        switched: { id: 'sw1', from: 'English', to: 'Czech', trigger, at: AT },
      },
    });
    return { story, ch };
  };

  it('shows "Switched to Czech · Undo" on the follow-up; Undo goes back to English', async () => {
    const { story, ch } = switchedStory({ chapterId: 'c1', followUpId: 'f1' });
    render(<FollowUpThread story={story} chapter={ch} />);
    const note = screen.getByRole('status');
    expect(note.textContent).toContain('Switched to Czech');
    // Non-blocking: no question card.
    expect(screen.queryByRole('region', { name: 'Answer language question' })).toBeNull();
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Undo: answer in English again' })),
    );
    expect(language).toHaveBeenCalledWith('s1', { language: 'English' });
  });

  it('only on the follow-up that switched it', () => {
    const { story, ch } = switchedStory({ chapterId: 'c1', followUpId: 'other' });
    render(<FollowUpThread story={story} chapter={ch} />);
    expect(screen.queryByRole('status')).toBeNull();
    expect(languageSwitchInline(story, 'c1')).toBe(true);
    expect(languageSwitchInline(story, 'c2')).toBe(false);
  });

  it('nothing without a switch', () => {
    render(<LanguageSwitchNote story={storyView({ id: 's1' })} />);
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('where the question shows', () => {
  it('inline only for a follow-up or quiz trigger in the shown chapter while reading', () => {
    const q = (trigger: LanguageQuestion['trigger']) => ({ ...start, trigger });
    const at = (phase: StoryView['phase'], trigger: LanguageQuestion['trigger'], shown?: string) =>
      languageQuestionInline(storyView({ phase, language: { question: q(trigger) } }), shown);
    expect(at('reading', { chapterId: 'c1', followUpId: 'f1' }, 'c1')).toBe(true);
    expect(at('reading', { chapterId: 'c1', quizId: 'z', questionId: 'q' }, 'c1')).toBe(true);
    // Another chapter on screen, a start question, a chapter round: on top of the story.
    expect(at('reading', { chapterId: 'c1', followUpId: 'f1' }, 'c2')).toBe(false);
    expect(at('calibrating', {}, undefined)).toBe(false);
    expect(at('reading', { chapterId: 'c1' }, 'c1')).toBe(false);
  });
});

describe('StoryLanguageControl', () => {
  const ready = (patch: Partial<StoryView> = {}) =>
    storyView({
      id: 's1',
      phase: 'reading',
      question: 'How does TCP work?',
      language: { detected: 'English', latest: 'How does TCP work?' },
      ...patch,
    });

  it('shows the language and where it comes from; picking one sets it', async () => {
    const story = ready();
    render(<StoryLanguageControl story={story} chapterId={story.chapters[0]?.id} />);
    const trigger = screen.getByRole('button', { name: /Answer language: English/ });
    expect(trigger.getAttribute('aria-label')).toContain('the language of your texts');
    fireEvent.click(trigger);
    await act(async () => fireEvent.click(screen.getByRole('menuitem', { name: /^Czech/ })));
    expect(language).toHaveBeenCalledWith('s1', { language: 'Czech' });
  });

  it('Automatic resets; Regenerate this chapter in <lang> rewrites the shown chapter', async () => {
    const ch = chapter({ id: 'c1', run: run({ status: 'done' }) });
    const story = ready({
      chapters: [ch],
      currentChapterId: 'c1',
      language: { explicit: 'German', confirmed: true },
    });
    render(<StoryLanguageControl story={story} chapterId="c1" />);
    fireEvent.click(
      screen.getByRole('button', { name: /Answer language: German \(you chose it\)/ }),
    );
    await act(async () =>
      fireEvent.click(screen.getByRole('menuitem', { name: /Regenerate this chapter in German/ })),
    );
    expect(regenerate).toHaveBeenCalledWith('s1', 'c1', { variant: 'language' });
    fireEvent.click(screen.getByRole('button', { name: /Answer language: German/ }));
    await act(async () => fireEvent.click(screen.getByRole('menuitem', { name: /^Automatic/ })));
    expect(language).toHaveBeenCalledWith('s1', { language: null });
  });
});
