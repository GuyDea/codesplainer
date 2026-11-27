/** The dev playground's sample story is a valid story with every block type. */
import { describe, expect, it } from 'vitest';
import { BLOCK_TYPES, storySchema } from '@codesplainer/shared';
import { sampleStory, sampleStoryFiles } from '../../src/graph/dev/samples';

describe('sampleStory', () => {
  it('parses as a story and covers every block type', () => {
    expect(storySchema.parse(sampleStory)).toEqual(sampleStory);
    const types = new Set(
      sampleStory.chapters.flatMap((c) => c.content!.blocks.map((b) => b.type)),
    );
    expect([...types].sort()).toEqual([...BLOCK_TYPES].sort());
  });

  it('has the file of every code block', () => {
    for (const c of sampleStory.chapters)
      for (const b of c.content!.blocks)
        if (b.type === 'code') {
          const file = sampleStoryFiles[`${b.ref.folder}:${b.ref.path}`];
          expect(file?.lineCount).toBeGreaterThanOrEqual(b.ref.endLine);
        }
  });
});
