import type { PlaygroundBlock as PlaygroundBlockData } from '@codesplainer/shared';
import { FrameBlock } from './FrameBlock';
import type { BlockScope } from './ids';

export function PlaygroundBlock({
  block,
  scope,
}: {
  block: PlaygroundBlockData;
  scope: BlockScope;
}) {
  return (
    <FrameBlock
      blockId={block.id}
      scope={scope}
      label="Interactive playground: sandboxed, written by the agent"
      title={block.title}
      html={block.html}
      height={block.height}
      {...(block.instructions ? { instructions: block.instructions } : {})}
    />
  );
}
