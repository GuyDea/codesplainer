import type { ProseBlock as ProseBlockData } from '@codesplainer/shared';
import { Markdown } from '../markdown/render';
import { headingAnchorId } from './ids';

/** `tracks`: inside the chapter article (heading anchors for the outline, wide tables). */
export function ProseBlock({ block, tracks = false }: { block: ProseBlockData; tracks?: boolean }) {
  return (
    <Markdown
      text={block.markdown}
      className="text-[0.90625rem] text-fg"
      {...(tracks
        ? { headingId: (n: number) => headingAnchorId(block.id, n), breakout: true }
        : {})}
    />
  );
}
