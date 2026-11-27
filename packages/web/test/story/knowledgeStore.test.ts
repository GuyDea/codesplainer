/** The client knowledge cache follows the server's file, even when its revision starts again. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KnowledgeEntry, KnowledgeView } from '@codesplainer/shared';
import { api } from '../../src/lib/api';
import { getState, setState } from '../../src/store';
import { loadKnowledge } from '../../src/store/knowledge';
import { initialDataState } from '../../src/store/reducers';
import { AT } from './fixtures';

const entry = (key: string): KnowledgeEntry => ({
  id: `e-${key}`,
  key,
  label: key,
  level: 'used',
  status: 'confirmed',
  createdAt: AT,
  updatedAt: AT,
  evidence: [],
});

const view = (revision: number, keys: string[]): KnowledgeView => ({
  revision,
  entries: keys.map(entry),
});

beforeEach(() => {
  setState({ ...initialDataState(), profileId: 'default', knowledge: view(7, ['git', 'react']) });
});

afterEach(() => vi.restoreAllMocks());

describe('loadKnowledge', () => {
  it('replaces the held profile with a lower revision (file reset on disk, server restarted)', async () => {
    vi.spyOn(api, 'getKnowledge').mockResolvedValue(view(0, []));
    await loadKnowledge();
    expect(getState().knowledge).toEqual(view(0, []));
  });

  it('a response of a superseded request never overwrites a newer one', async () => {
    let resolveFirst!: (v: KnowledgeView) => void;
    vi.spyOn(api, 'getKnowledge')
      .mockImplementationOnce(() => new Promise((r) => (resolveFirst = r)))
      .mockResolvedValueOnce(view(2, ['git']));
    const first = loadKnowledge();
    await loadKnowledge();
    resolveFirst(view(1, ['git', 'react']));
    await first;
    expect(getState().knowledge).toEqual(view(2, ['git']));
  });
});
