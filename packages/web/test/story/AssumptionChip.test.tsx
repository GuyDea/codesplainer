/** AC 50: assumption chips show all four classes with text, re-evaluated against the live profile. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Assumption, KnowledgeEntry, StoryChangeSet } from '@codesplainer/shared';
import { api } from '../../src/lib/api';
import { setState } from '../../src/store';
import { initialDataState } from '../../src/store/reducers';
import { AssumptionChips } from '../../src/story/AssumptionChip';
import { AT } from './fixtures';

const assumption = (key: string, patch: Partial<Assumption> = {}): Assumption => ({
  id: `a-${key}`,
  key,
  label: key.toUpperCase(),
  level: 'used',
  treatment: 'abbreviated',
  scope: 'story',
  class: 'unbacked',
  snapshot: null,
  ...patch,
});
const entry = (key: string, patch: Partial<KnowledgeEntry>): KnowledgeEntry => ({
  id: key,
  key,
  label: key,
  level: 'used',
  status: 'confirmed',
  createdAt: AT,
  updatedAt: AT,
  evidence: [],
  ...patch,
});
const set: StoryChangeSet = { profileId: 'default', storyId: 's1', revision: 2, changes: [] };

beforeEach(() => {
  setState({
    ...initialDataState(),
    toasts: [],
    knowledge: {
      revision: 3,
      entries: [
        entry('backed', { level: 'expert' }),
        entry('guess', { status: 'inferred' }),
        entry('low', { level: 'none' }),
      ],
    },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const all = [assumption('backed'), assumption('guess'), assumption('missing'), assumption('low')];
const chip = (text: RegExp) => screen.getByRole('button', { name: text });

describe('AssumptionChip', () => {
  it('shows backed / inferred / unbacked / conflict with text labels from the live profile', () => {
    render(<AssumptionChips storyId="s1" assumptions={all} />);
    expect(chip(/^Assumed: you know BACKED \(Know it well\)/).dataset.class).toBe('backed');
    expect(chip(/^Assumed \(not confirmed\): GUESS/).dataset.class).toBe('inferred');
    expect(chip(/^Assumed: MISSING \(not in your profile\)/).dataset.class).toBe('unbacked');
    expect(chip(/^Assumed, but you said “Never heard of it”: LOW/).dataset.class).toBe('conflict');
  });
  it('a conflict quotes the level the learner gave (M8)', () => {
    setState({
      knowledge: { revision: 4, entries: [entry('slow-start', { level: 'idea' })] },
    });
    render(
      <AssumptionChips
        storyId="s1"
        assumptions={[assumption('slow-start', { label: 'Slow start', level: 'used' })]}
      />,
    );
    expect(chip(/^Assumed, but you said “Know the idea”: Slow start/).dataset.class).toBe(
      'conflict',
    );
  });

  it('falls back to the stored class until the profile is loaded', () => {
    setState({ knowledge: null });
    render(<AssumptionChips storyId="s1" assumptions={[assumption('x', { class: 'backed' })]} />);
    expect(chip(/^Assumed: you know X/).dataset.class).toBe('backed');
  });

  it('menu: "I don\'t actually know this" corrects with a level; "Yes, I know this" only when not backed', async () => {
    const correct = vi.spyOn(api, 'correctAssumption').mockResolvedValue(set);
    const confirm = vi.spyOn(api, 'confirmAssumption').mockResolvedValue(set);
    render(<AssumptionChips storyId="s1" assumptions={all} />);
    fireEvent.click(chip(/BACKED/));
    expect(screen.queryByRole('menuitem', { name: 'Yes, I know this' })).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Never heard of it' }));
    });
    expect(correct).toHaveBeenCalledWith('s1', 'a-backed', 'none');
    fireEvent.click(chip(/GUESS/));
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Yes, I know this' }));
    });
    expect(confirm).toHaveBeenCalledWith('s1', 'a-guess');
    fireEvent.click(chip(/LOW/));
    const items = screen.getAllByRole('menuitem').map((i) => i.textContent);
    expect(items[0]).toBe('Explain this');
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Know the idea' }));
    });
    expect(correct).toHaveBeenLastCalledWith('s1', 'a-low', 'idea');
  });
});

describe('long concept labels (polish 3)', () => {
  const GERMAN = 'Suchen nach Wert und Zugriff nach Schlüssel';
  it('the chip shows a word-boundary short label; tooltip and accessible name are full', () => {
    render(
      <AssumptionChips storyId="s1" assumptions={[assumption('missing', { label: GERMAN })]} />,
    );
    const button = chip(new RegExp(GERMAN));
    expect(button.getAttribute('title')).toBe(`Assumed: ${GERMAN} (not in your profile)`);
    expect(button.getAttribute('aria-label')).toContain(GERMAN);
    expect(button.textContent).toContain('Suchen nach Wert und Zugriff nach…');
    expect(button.textContent).not.toContain('Schlüssel');
  });
});
