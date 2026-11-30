/** AC 50: the profile view shows inferred and confirmed entries differently and offers every edit. */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KnowledgeEntry, KnowledgeView } from '@codesplainer/shared';
import { api } from '../../src/lib/api';
import { getState, setState } from '../../src/store';
import { initialDataState } from '../../src/store/reducers';
import { KnowledgeScreen } from '../../src/screens/knowledge/KnowledgeScreen';
import { AT } from './fixtures';

const entry = (key: string, patch: Partial<KnowledgeEntry>): KnowledgeEntry => ({
  id: `e-${key}`,
  key,
  label: key,
  level: 'used',
  status: 'confirmed',
  createdAt: AT,
  updatedAt: AT,
  evidence: [],
  ...patch,
});

const view: KnowledgeView = {
  revision: 4,
  entries: [
    entry('TypeScript', {
      evidence: [
        {
          source: 'calibration',
          at: AT,
          storyId: 'gone',
          storyTitle: 'How does auth work?',
          question: 'How well do you know TypeScript?',
          answer: 'Used it',
        },
        { source: 'manual', at: AT, level: 'idea' },
      ],
    }),
    entry('Git', {
      status: 'inferred',
      level: 'idea',
      evidence: [{ source: 'inferred', at: AT, storyId: 's1', storyTitle: 'Live story' }],
    }),
  ],
};

beforeEach(() => {
  setState({
    ...initialDataState(),
    toasts: [],
    modal: null,
    knowledge: view,
    storySummaries: [{ id: 's1' } as never],
  });
  vi.spyOn(api, 'getKnowledge').mockResolvedValue(view);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const row = (name: RegExp) => screen.getByRole('listitem', { name });

describe('KnowledgeScreen', () => {
  it('confirmed entries look solid, inferred ones dashed with a badge and Confirm', async () => {
    render(<KnowledgeScreen />);
    const ts = row(/^TypeScript/);
    const git = row(/^Git/);
    expect(ts.dataset.status).toBe('confirmed');
    expect(ts.className).toContain('border-solid');
    expect(within(ts).getByText('Confirmed')).toBeTruthy();
    expect(within(ts).queryByRole('button', { name: 'Confirm' })).toBeNull();
    expect(git.dataset.status).toBe('inferred');
    expect(git.className).toContain('border-dashed');
    expect(within(git).getByText('Inferred')).toBeTruthy();
    expect(within(git).getByText(/Inferred by the agent in story “Live story”/)).toBeTruthy();
    const update = vi.spyOn(api, 'updateKnowledgeEntry').mockResolvedValue(view.entries[1]!);
    await act(async () => {
      fireEvent.click(within(git).getByRole('button', { name: 'Confirm' }));
    });
    expect(update).toHaveBeenCalledWith('e-Git', { confirm: true });
    await act(async () => {
      fireEvent.click(within(row(/^TypeScript/)).getByRole('radio', { name: 'Never heard of it' }));
    });
    expect(update).toHaveBeenLastCalledWith('e-TypeScript', { level: 'none' });
  });

  it('evidence expands; a deleted story is marked', () => {
    render(<KnowledgeScreen />);
    const ts = row(/^TypeScript/);
    expect(
      within(ts).getByText(
        /You answered “Used it” in story “How does auth work\?” \(deleted story\)/,
      ),
    ).toBeTruthy();
    fireEvent.click(within(ts).getByRole('button', { name: 'All evidence (2)' }));
    expect(within(ts).getByText(/Manual edit \(Know the idea\)/)).toBeTruthy();
  });

  it('filters by text, level and status', () => {
    render(<KnowledgeScreen />);
    fireEvent.click(screen.getByRole('radio', { name: 'Inferred' }));
    expect(screen.queryByRole('listitem', { name: /^TypeScript/ })).toBeNull();
    expect(row(/^Git/)).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'All' }));
    fireEvent.change(screen.getByLabelText('Filter by concept'), { target: { value: 'type' } });
    expect(screen.queryByRole('listitem', { name: /^Git/ })).toBeNull();
    fireEvent.change(screen.getByLabelText('Filter by concept'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Filter by level'), { target: { value: 'idea' } });
    expect(screen.queryByRole('listitem', { name: /^TypeScript/ })).toBeNull();
  });

  it('a quiz result that contradicts the level is named and fixable in one click (L9)', async () => {
    const quizAt = { at: AT };
    const before: KnowledgeView = {
      revision: 5,
      entries: [
        entry('react-state', { level: 'none', quiz: { state: 'passed', ...quizAt } }),
        entry('zod', { level: 'expert', quiz: { state: 'failed', ...quizAt } }),
        entry('cwnd', { level: 'used', quiz: { state: 'passed', ...quizAt } }),
      ],
    };
    const after: KnowledgeView = {
      revision: 6,
      entries: [{ ...before.entries[0]!, level: 'used' }, ...before.entries.slice(1)],
    };
    setState({ knowledge: before, profileId: 'p1' });
    const update = vi.spyOn(api, 'updateKnowledgeEntry').mockResolvedValue(after.entries[0]!);
    // The edit refetches the profile; before the edit the server still has `before`.
    vi.spyOn(api, 'getKnowledge').mockImplementation(async () =>
      update.mock.calls.length ? after : before,
    );
    render(<KnowledgeScreen />);
    const react = row(/^react-state/);
    expect(within(react).getByText('Passed a quiz on it')).toBeTruthy();
    expect(within(react).queryByText('Verified by quiz')).toBeNull();
    expect(within(react).getByText('Your level says “Never heard of it”.')).toBeTruthy();
    const zod = row(/^zod/);
    expect(within(zod).getByText('Quiz suggests a gap')).toBeTruthy();
    expect(within(zod).getByText('Your level says “Know it well”.')).toBeTruthy();
    expect(within(zod).getByRole('button', { name: 'Lower to “Know the idea”' })).toBeTruthy();
    // No tension: plain badge, no hint.
    const cwnd = row(/^cwnd/);
    expect(within(cwnd).getByText('Verified by quiz')).toBeTruthy();
    expect(within(cwnd).queryByText(/Your level says/)).toBeNull();
    await act(async () => {
      fireEvent.click(within(react).getByRole('button', { name: 'Raise to “Used it”' }));
    });
    expect(update).toHaveBeenCalledWith('e-react-state', { level: 'used' });
    const raised = row(/^react-state: Used it/);
    expect(within(raised).getByText('Verified by quiz')).toBeTruthy();
    expect(within(raised).queryByText(/Your level says/)).toBeNull();
  });

  it('adds, deletes and resets (after a danger confirmation)', async () => {
    const add = vi.spyOn(api, 'addKnowledgeEntry').mockResolvedValue(view.entries[0]!);
    const remove = vi.spyOn(api, 'deleteKnowledgeEntry').mockResolvedValue({ ok: true });
    const reset = vi.spyOn(api, 'resetKnowledge').mockResolvedValue({ ok: true });
    render(<KnowledgeScreen />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Concept' }), {
      target: { value: 'React hooks' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: 'Level' }), {
      target: { value: 'expert' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    });
    expect(add).toHaveBeenCalledWith({ label: 'React hooks', level: 'expert' });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Delete Git' }));
    });
    expect(remove).toHaveBeenCalledWith('e-Git');
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Reset profile' }));
    });
    const modal = getState().modal;
    expect(modal).toMatchObject({ kind: 'confirm', danger: true });
    expect(reset).not.toHaveBeenCalled();
    await act(async () => {
      if (modal?.kind === 'confirm') modal.resolve(true);
    });
    expect(reset).toHaveBeenCalled();
  });
});
