import { describe, expect, it } from 'vitest';
import { storyBlockKey, storyGraphId } from '../../src/story/blocks/ids';

describe('story block ids', () => {
  it('differ across chapters, versions and attempts', () => {
    const a = storyGraphId({ kind: 'chapter', chapterId: 'c1', version: 1 }, 'b1');
    expect(storyGraphId({ kind: 'chapter', chapterId: 'c2', version: 1 }, 'b1')).not.toBe(a);
    expect(storyGraphId({ kind: 'chapter', chapterId: 'c1', version: 2 }, 'b1')).not.toBe(a);
    const f = storyGraphId({ kind: 'unit', unitId: 'f1', attempt: 1 }, 'b1');
    expect(storyGraphId({ kind: 'unit', unitId: 'f1', attempt: 2 }, 'b1')).not.toBe(f);
    expect(storyBlockKey({ kind: 'unit', unitId: 'f1', attempt: 1 }, 'b1')).toBe(f);
  });
});
