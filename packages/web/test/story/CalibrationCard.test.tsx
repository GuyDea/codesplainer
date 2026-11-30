/** AC 50: the warm-up card's keys and controls. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  normalizeCalibrationAnswer,
  type CalibrationRound,
  type StoryChangeSet,
} from '@codesplainer/shared';
import tcpSample from '../../../shared/test/fixtures/kiro-3.7.1/calibration-multi-tcp.json';
import { api } from '../../src/lib/api';
import { getState, setState } from '../../src/store';
import { initialDataState } from '../../src/store/reducers';
import { CalibrationCard } from '../../src/screens/story/CalibrationCard';
import { run } from './fixtures';

const levels = [
  { id: 'o1', label: 'Never heard of it', level: 'none' as const },
  { id: 'o2', label: 'Know the idea', level: 'idea' as const },
  { id: 'o3', label: 'Used it', level: 'used' as const },
  { id: 'o4', label: 'Know it well', level: 'expert' as const },
];

function round(): CalibrationRound {
  return {
    id: 'round1',
    run: run({ purpose: 'story-calibration' }),
    scope: 'story',
    outcome: 'ask',
    questions: [
      {
        id: 'r1q1',
        concept: { key: 'typescript', label: 'TypeScript' },
        text: 'How well do you know TypeScript?',
        kind: 'single',
        options: levels,
        parentQuestionId: null,
        why: 'So I know how much to explain',
      },
      {
        id: 'r1q2',
        concept: { key: 'tools', label: 'Project tools' },
        text: 'Which of these have you used?',
        kind: 'multi',
        options: [
          { id: 'o1', label: 'Vite', level: 'used', concept: { key: 'vite', label: 'Vite' } },
          { id: 'o2', label: 'Vitest', level: 'used', concept: { key: 'vitest', label: 'Vitest' } },
          { id: 'o3', label: 'None of these' },
        ],
        parentQuestionId: null,
      },
    ],
  };
}

const set: StoryChangeSet = { profileId: 'default', storyId: 's1', revision: 9, changes: [] };
let submit: ReturnType<typeof vi.spyOn>;
let skip: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  setState({ ...initialDataState(), toasts: [], calibrationCursor: {} });
  submit = vi.spyOn(api, 'submitCalibration').mockResolvedValue(set);
  skip = vi.spyOn(api, 'skipCalibration').mockResolvedValue(set);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const key = (k: string, init: KeyboardEventInit = {}) =>
  act(() => {
    fireEvent.keyDown(document.activeElement ?? document.body, { key: k, ...init });
  });
const progress = () => screen.getByText(/Question \d of \d|Your answers/).textContent;
const option = (name: string) => screen.getByRole('button', { name: new RegExp(name) });

describe('CalibrationCard', () => {
  it('number keys pick (single moves on, multi toggles), Enter confirms, Shift+Enter sends', async () => {
    render(<CalibrationCard storyId="s1" round={round()} roundNumber={1} />);
    expect(progress()).toBe('Question 1 of 2 · Round 1 of up to 3');
    expect(screen.getByText(/So I know how much to explain/)).toBeTruthy();
    key('2');
    expect(progress()).toContain('Question 2 of 2');
    key('1');
    key('2');
    key('2');
    expect(option('Vite$').getAttribute('aria-pressed')).toBe('true');
    expect(option('Vitest').getAttribute('aria-pressed')).toBe('false');
    key('Enter');
    expect(progress()).toContain('Your answers');
    expect(screen.getByText('Know the idea')).toBeTruthy();
    expect(screen.getByText('Vite')).toBeTruthy();
    await act(async () => {
      fireEvent.keyDown(document.body, { key: 'Enter', shiftKey: true });
    });
    expect(submit).toHaveBeenCalledWith('s1', {
      roundId: 'round1',
      answers: [
        { questionId: 'r1q1', optionIds: ['o2'], skipped: false },
        { questionId: 'r1q2', optionIds: ['o1'], skipped: false },
      ],
    });
  });

  it('S skips, ←/Backspace go back, O opens Other and keys are ignored while typing', async () => {
    render(<CalibrationCard storyId="s1" round={round()} roundNumber={2} />);
    key('s');
    expect(progress()).toContain('Question 2 of 2');
    key('ArrowLeft');
    expect(progress()).toContain('Question 1 of 2');
    key('o');
    const field = screen.getByLabelText('Your knowledge of TypeScript') as HTMLTextAreaElement;
    expect(screen.getByText(/Never paste secrets here/)).toBeTruthy();
    field.focus();
    fireEvent.keyDown(field, { key: '3' });
    fireEvent.keyDown(field, { key: 's' });
    expect(progress()).toContain('Question 1 of 2');
    expect(option('Used it').getAttribute('aria-pressed')).toBe('false');
    fireEvent.change(field, { target: { value: 'A few scripts' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(progress()).toContain('Question 2 of 2');
    key('Backspace');
    expect(progress()).toContain('Question 1 of 2');
    key('Enter', {});
    key('s');
    key('s');
    expect(progress()).toContain('Your answers');
    expect(screen.getAllByText('Skipped')).toHaveLength(2);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send answers' }));
    });
    expect(submit).toHaveBeenCalledWith('s1', {
      roundId: 'round1',
      answers: [
        { questionId: 'r1q1', optionIds: [], skipped: true },
        { questionId: 'r1q2', optionIds: [], skipped: true },
      ],
    });
    expect(getState().calibrationCursor.round1).toBe(0);
  });

  it('keeps an Other answer with the question; Shift+S skips everything', async () => {
    render(<CalibrationCard storyId="s1" round={round()} roundNumber={1} />);
    key('o');
    const field = screen.getByLabelText('Your knowledge of TypeScript');
    fireEvent.change(field, { target: { value: 'Mostly JavaScript' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save answer' }));
    key('3');
    key('Enter');
    expect(screen.getByText('Other: Mostly JavaScript')).toBeTruthy();
    await act(async () => {
      fireEvent.keyDown(document.body, { key: 'S', shiftKey: true });
    });
    expect(skip).toHaveBeenCalledWith('s1');
    expect(submit).not.toHaveBeenCalled();
  });

  it('mid-story questions go to the chapter endpoints', async () => {
    const chapterSubmit = vi.spyOn(api, 'submitChapterCalibration').mockResolvedValue(set);
    const chapterSkip = vi.spyOn(api, 'skipChapterCalibration').mockResolvedValue(set);
    const r = { ...round(), id: 'need1', scope: 'chapter' as const };
    render(<CalibrationCard storyId="s1" round={r} chapterId="c3" />);
    expect(progress()).toBe('Question 1 of 2 · Before this chapter');
    key('4');
    key('Enter');
    await act(async () => {
      fireEvent.keyDown(document.body, { key: 'Enter', shiftKey: true });
    });
    expect(chapterSubmit).toHaveBeenCalledWith('s1', 'c3', {
      roundId: 'need1',
      answers: [
        { questionId: 'r1q1', optionIds: ['o4'], skipped: false },
        { questionId: 'r1q2', optionIds: [], skipped: true },
      ],
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Skip, just explain' }));
    });
    expect(chapterSkip).toHaveBeenCalledWith('s1', 'c3');
  });
  it('shows the concept of a real Kiro question, and "None of these" is exclusive in multi', async () => {
    const r = normalizeCalibrationAnswer(structuredClone(tcpSample), {
      kind: 'general',
      questionIdPrefix: 'r1',
    });
    if (!r.ok) throw new Error(r.error);
    const real: CalibrationRound = { ...round(), questions: r.value.questions };
    render(<CalibrationCard storyId="s1" round={real} roundNumber={1} />);
    expect(screen.getByText(/About: TCP reliability: segments, ACKs/)).toBeTruthy();
    key('3');
    key('3');
    expect(screen.getByText(/About: Congestion control vocabulary/)).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Pick all that apply' })).toBeTruthy();
    key('1');
    key('3');
    expect(option('Congestion window').getAttribute('aria-pressed')).toBe('true');
    expect(option('AIMD').getAttribute('aria-pressed')).toBe('true');
    key('5');
    expect(option('None of these').getAttribute('aria-pressed')).toBe('true');
    expect(option('Congestion window').getAttribute('aria-pressed')).toBe('false');
    expect(option('AIMD').getAttribute('aria-pressed')).toBe('false');
    key('2');
    expect(option('Slow start').getAttribute('aria-pressed')).toBe('true');
    expect(option('None of these').getAttribute('aria-pressed')).toBe('false');
  });
});
