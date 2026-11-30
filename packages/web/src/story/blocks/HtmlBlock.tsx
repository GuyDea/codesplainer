import type { HtmlBlock as HtmlBlockData } from '@codesplainer/shared';
import { FrameBlock } from './FrameBlock';
import type { BlockScope } from './ids';

export function HtmlBlock({ block, scope }: { block: HtmlBlockData; scope: BlockScope }) {
  return (
    <FrameBlock
      blockId={block.id}
      scope={scope}
      label="Visualisation"
      kind="visualisation"
      title={block.title}
      html={block.html}
      height={block.height}
    />
  );
}
