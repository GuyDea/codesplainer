/** A lesson diagram (GraphCanvas), mounted only near the viewport. */
import { useRef } from 'react';
import { MessageCircleQuestion } from 'lucide-react';
import {
  defaultDirection,
  findNode,
  type CodeRef,
  type GraphSpec,
  type DiagramBlock as DiagramBlockData,
} from '@codesplainer/shared';
import { GraphCanvas } from '../../graph';
import { useNearViewport } from '../useNearViewport';
import { storyGraphId, type BlockScope } from './ids';

/**
 * Height of a lesson diagram. Top-to-bottom layouts (and sequences, whose messages stack) get room per box
 * (a 7-box flow ≈ 850 px instead of a 376 px box that fits at 46 % zoom); left-to-right ones
 * spread across the chapter's wide track (up to 80rem, blockTrack), which bounds their zoom by
 * width rather than height (a 10-box flow: 72 % at 1920 px instead of 47 % in the prose column).
 */
export function diagramHeight(spec: Pick<GraphSpec, 'kind' | 'direction' | 'nodes'>): number {
  const nodes = spec.nodes.length;
  const vertical = defaultDirection(spec) === 'TB' || spec.kind === 'sequence';
  if (vertical) return Math.min(900, Math.max(320, 80 + nodes * 110));
  return Math.min(560, Math.max(320, 40 + nodes * 48));
}

export function DiagramBlock({
  block,
  scope,
  onOpenRef,
  onAsk,
}: {
  block: DiagramBlockData;
  scope: BlockScope;
  onOpenRef?: (ref: CodeRef) => void;
  onAsk?: (text: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const near = useNearViewport(box);
  const height = diagramHeight(block.spec);
  return (
    <figure className="flex flex-col gap-1.5">
      <div
        ref={box}
        style={{ height }}
        className="overflow-hidden rounded-lg border border-border bg-canvas"
      >
        {near ? (
          <GraphCanvas
            graphId={storyGraphId(scope, block.id)}
            spec={block.spec}
            {...(onOpenRef ? { onOpenRef } : {})}
            {...(onAsk
              ? {
                  onAskNode: (nodeId: string) => {
                    const label = findNode(block.spec, nodeId)?.label ?? nodeId;
                    onAsk(`About "${label}": `);
                  },
                }
              : {})}
          />
        ) : null}
      </div>
      <figcaption className="flex items-start gap-1.5 text-xs text-muted">
        <span className="font-medium text-fg">{block.spec.title}</span>
        {block.spec.summary ? <span>— {block.spec.summary}</span> : null}
        {onAsk ? (
          <MessageCircleQuestion
            size={12}
            aria-hidden
            className="mt-0.5 ml-auto shrink-0 text-subtle"
          />
        ) : null}
      </figcaption>
    </figure>
  );
}
