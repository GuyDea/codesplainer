/** A lesson diagram (GraphCanvas), mounted only near the viewport. */
import { useRef } from 'react';
import { MessageCircleQuestion } from 'lucide-react';
import {
  findNode,
  type CodeRef,
  type DiagramBlock as DiagramBlockData,
} from '@codesplainer/shared';
import { GraphCanvas } from '../../graph';
import { useNearViewport } from '../useNearViewport';
import { storyGraphId, type BlockScope } from './ids';

export function diagramHeight(nodes: number): number {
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
  const height = diagramHeight(block.spec.nodes.length);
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
