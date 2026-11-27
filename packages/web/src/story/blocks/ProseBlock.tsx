import type { ProseBlock as ProseBlockData } from '@codesplainer/shared';
import { Markdown } from '../markdown/render';

export function ProseBlock({ block }: { block: ProseBlockData }) {
  return <Markdown text={block.markdown} className="text-[14.5px] text-fg" />;
}
