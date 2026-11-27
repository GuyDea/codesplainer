/** Click the right box: the question's diagram (no highlights), one box can be selected. */
import { useRef } from 'react';
import { GraphCanvas } from '../../graph';
import { diagramHeight } from '../blocks/DiagramBlock';
import { useNearViewport } from '../useNearViewport';
import type { KindProps } from './types';

export function DiagramClickQuestion({
  question,
  draft,
  onChange,
  disabled,
  label,
  graphId,
}: KindProps<'diagram-click'> & { graphId: string }) {
  const box = useRef<HTMLDivElement>(null);
  const near = useNearViewport(box);
  const selected = draft?.nodeId ?? null;
  const name = question.spec.nodes.find((n) => n.id === selected)?.label;
  return (
    <div className="flex flex-col gap-1.5">
      <div
        ref={box}
        role="group"
        aria-label={`${label}: click a box in the diagram`}
        style={{ height: diagramHeight(question.spec.nodes.length) }}
        className="overflow-hidden rounded-lg border border-border bg-canvas"
      >
        {near ? (
          <GraphCanvas
            graphId={graphId}
            spec={question.spec}
            selectedNodeId={selected}
            onSelectNode={(id) => {
              if (!disabled && id) onChange({ kind: 'diagram-click', nodeId: id });
            }}
          />
        ) : null}
      </div>
      <p className="text-xs text-muted" aria-live="polite">
        {name ? (
          <>
            Selected: <span className="font-medium text-fg">{name}</span>
          </>
        ) : (
          'Click one box.'
        )}
      </p>
    </div>
  );
}
