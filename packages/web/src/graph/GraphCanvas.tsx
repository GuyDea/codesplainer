/**
 * The diagram canvas: ELK-laid-out boxes (or a sequence layout) rendered with React Flow.
 * Selection is controlled when `selectedNodeId` / `selectedEdgeId` are passed, internal otherwise.
 */
import '@xyflow/react/dist/style.css';
import './graph.css';
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  Background,
  BackgroundVariant,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type EdgeTypes,
  type NodeTypes,
  type Viewport,
} from '@xyflow/react';
import { Copy, CodeXml, Maximize2, MessageSquare, StepForward } from 'lucide-react';
import {
  defaultDirection,
  NODE_KIND_INFO,
  type CodeRef,
  type GraphDirection,
  type GraphSpec,
} from '@codesplainer/shared';
import { cn } from '../lib/cn';
import { currentTextScale } from '../lib/textSize';
import { IconButton, Spinner, type MenuItem } from '../ui';
import { CanvasControls } from './canvas/CanvasControls';
import { CanvasContext, type CanvasContextValue } from './canvas/context';
import { exportFlowImage } from './canvas/export';
import { motion } from './canvas/motion';
import { ARROW_KEYS, isInteractiveTarget, nearestInDirection, startBox } from './canvas/keyboard';
import { StepPlayer } from './canvas/StepPlayer';
import type { CanvasNode, DiagramFlowEdge, DiagramFlowNode } from './canvas/types';
import { ContextMenu } from './ContextMenu';
import { DiagramEdge } from './edges/DiagramEdge';
import { layoutGraph, peekGraphLayout, type GraphLayout, type Point, type Rect } from './layout';
import { DiagramNode } from './nodes/DiagramNode';
import { GroupNode, LifelineNode } from './nodes/GroupNode';
import { sequenceLayout, type SequenceLayout } from './sequence';
import { diagramSteps, stepCaption, stepCode, type DiagramStep } from './steps';
import type { GraphCanvasProps, NodeChildInfo } from './types';
import { NODE_VISUALS } from './visuals';

const NODE_TYPES: NodeTypes = {
  csNode: DiagramNode,
  csGroup: GroupNode,
  csLifeline: LifelineNode,
} as NodeTypes;
const EDGE_TYPES: EdgeTypes = { csEdge: DiagramEdge } as EdgeTypes;
const PRO_OPTIONS = { hideAttribution: true };
/**
 * `includeHiddenNodes` makes React Flow use the declared node sizes: otherwise fitView only
 * counts nodes that were already measured in the DOM, which right after a layout is a subset.
 * (No node is ever hidden here.)
 */
const FIT_OPTIONS = { padding: 0.18, maxZoom: 1.25, minZoom: 0.15, includeHiddenNodes: true };
const EMPTY_CHILDREN: NodeChildInfo[] = [];
/** Longer than a double-click, so the second click still hits the same box. */
const RESIZE_REFIT_DELAY_MS = 450;

function viewportChanged(a: Viewport, b: Viewport): boolean {
  return Math.abs(a.x - b.x) > 2 || Math.abs(a.y - b.y) > 2 || Math.abs(a.zoom - b.zoom) > 0.001;
}

interface DiagramModel {
  graphId: string;
  spec: GraphSpec;
  direction: GraphDirection;
  key: string;
  layout?: GraphLayout;
  sequence?: SequenceLayout;
}

/**
 * Direction picked per diagram when the caller did not force one: the agent's direction is a
 * preference, but when the other direction fits the viewport clearly better (long chains in a
 * wide or tall canvas) that one wins. Remembered so revisits and re-renders never flip it.
 */
const chosenDirections = new Map<string, GraphDirection>();
const MAX_REMEMBERED_DIRECTIONS = 300;
/** The other direction must allow at least this much more zoom to replace the preferred one. */
const AUTO_DIRECTION_GAIN = 1.2;

function rememberDirection(signature: string, direction: GraphDirection): void {
  chosenDirections.set(signature, direction);
  if (chosenDirections.size > MAX_REMEMBERED_DIRECTIONS) {
    const oldest = chosenDirections.keys().next().value;
    if (oldest !== undefined) chosenDirections.delete(oldest);
  }
}

/** Zoom at which fitView would show the whole layout in a viewport of the given size. */
function fitZoom(layout: GraphLayout, size: { width: number; height: number }): number {
  const pad = 1 + FIT_OPTIONS.padding * 2;
  return Math.min(
    FIT_OPTIONS.maxZoom,
    size.width / Math.max(1, layout.width * pad),
    size.height / Math.max(1, layout.height * pad),
  );
}

/** Layout of the current spec. While a new ELK layout runs, the previous model stays visible. */
function useDiagramModel(
  graphId: string,
  spec: GraphSpec,
  preferred: GraphDirection,
  fixed: boolean,
  multiFolder: boolean,
  measure: () => { width: number; height: number } | null,
): DiagramModel | null {
  const signature = `${graphId}|${spec.kind}|${spec.nodes.map((n) => n.id).join(',')}|${spec.edges.length}|${multiFolder ? 1 : 0}`;
  const sync = useMemo<DiagramModel | null>(() => {
    if (spec.kind === 'sequence') {
      const sequence = sequenceLayout(spec, { direction: preferred, multiFolder });
      return { graphId, spec, direction: preferred, key: sequence.key, sequence };
    }
    const direction = fixed ? preferred : chosenDirections.get(signature);
    if (!direction) return null;
    const cached = peekGraphLayout(spec, { direction, multiFolder });
    return cached ? { graphId, spec, direction, key: cached.key, layout: cached } : null;
  }, [graphId, spec, preferred, fixed, multiFolder, signature]);
  const [computed, setComputed] = useState<DiagramModel | null>(null);
  useEffect(() => {
    if (sync) return;
    let cancelled = false;
    void (async () => {
      let direction = fixed ? preferred : chosenDirections.get(signature);
      let layout: GraphLayout;
      if (direction) {
        layout = await layoutGraph(spec, { direction, multiFolder });
      } else {
        const alternative: GraphDirection = preferred === 'LR' ? 'TB' : 'LR';
        const [first, second] = await Promise.all([
          layoutGraph(spec, { direction: preferred, multiFolder }),
          layoutGraph(spec, { direction: alternative, multiFolder }),
        ]);
        const size = measure() ?? { width: 1200, height: 750 };
        const useAlternative = fitZoom(second, size) > fitZoom(first, size) * AUTO_DIRECTION_GAIN;
        direction = useAlternative ? alternative : preferred;
        layout = useAlternative ? second : first;
        rememberDirection(signature, direction);
      }
      if (!cancelled) setComputed({ graphId, spec, direction, key: layout.key, layout });
    })();
    return () => {
      cancelled = true;
    };
  }, [sync, graphId, spec, preferred, fixed, multiFolder, signature, measure]);
  return sync ?? computed;
}

/** Controlled-or-uncontrolled selection value. */
function useSelection(
  controlled: string | null | undefined,
  onChange: ((id: string | null) => void) | undefined,
): [string | null, (id: string | null) => void] {
  const [inner, setInner] = useState<string | null>(null);
  const value = controlled !== undefined ? controlled : inner;
  const onChangeRef = useRef(onChange);
  useLayoutEffect(() => {
    onChangeRef.current = onChange;
  });
  const set = useCallback(
    (id: string | null) => {
      if (controlled === undefined) setInner(id);
      onChangeRef.current?.(id);
    },
    [controlled],
  );
  return [value, set];
}

function minimapColor(node: CanvasNode): string {
  if (node.type !== 'csNode') return 'transparent';
  const v = NODE_VISUALS[(node as DiagramFlowNode).data.node.kind];
  return `oklch(0.7 ${(0.1 * v.chroma).toFixed(3)} ${v.hue} / 0.85)`;
}

function GraphCanvasInner(props: GraphCanvasProps) {
  const {
    graphId,
    spec,
    nodeChildren,
    multiFolder = false,
    showMinimap = false,
    className,
    ref,
  } = props;
  const direction = props.direction ?? defaultDirection(spec);
  const rf = useReactFlow<CanvasNode, DiagramFlowEdge>();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });

  const measure = useCallback(() => {
    const el = wrapperRef.current;
    return el && el.clientWidth > 0 && el.clientHeight > 0
      ? { width: el.clientWidth, height: el.clientHeight }
      : null;
  }, []);
  const model = useDiagramModel(
    graphId,
    spec,
    direction,
    props.direction !== undefined,
    multiFolder,
    measure,
  );
  const [selectedNodeId, setSelectedNode] = useSelection(props.selectedNodeId, props.onSelectNode);
  const [selectedEdgeId, setSelectedEdge] = useSelection(props.selectedEdgeId, props.onSelectEdge);
  const [hovered, setHovered] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ nodeId: string; x: number; y: number } | null>(null);
  const [ready, setReady] = useState(false);
  /** React Flow's viewport (d3-zoom) is set up; fitView before that is silently dropped. */
  const [initialized, setInitialized] = useState(false);
  const hoverTimer = useRef<number | undefined>(undefined);
  const userMoved = useRef(false);
  const moveStart = useRef<Viewport | null>(null);
  const fittedKey = useRef<string | null>(null);
  /** Step player position (null: stopped). It belongs to one diagram. */
  const [player, setPlayer] = useState<{ graphId: string; index: number } | null>(null);
  /** The player's "show each step's code" switch. */
  const [followCode, setFollowCode] = useState(true);
  /** Image export in progress: draw the plain diagram (no step emphasis). */
  const [exporting, setExporting] = useState(false);
  // Another diagram stops the player (adjusted while rendering rather than in an effect).
  if (player && player.graphId !== graphId) setPlayer(null);

  // Clear the other kind of selection first: a controlled owner may reset both on a null (the
  // app store does), which would otherwise wipe the selection that was just made.
  const selectNode = useCallback(
    (id: string | null) => {
      if (id && selectedEdgeId) setSelectedEdge(null);
      if (id !== selectedNodeId) setSelectedNode(id);
    },
    [selectedNodeId, selectedEdgeId, setSelectedNode, setSelectedEdge],
  );
  const selectEdge = useCallback(
    (id: string | null) => {
      if (id && selectedNodeId) setSelectedNode(null);
      if (id !== selectedEdgeId) setSelectedEdge(id);
    },
    [selectedNodeId, selectedEdgeId, setSelectedNode, setSelectedEdge],
  );

  const nodeById = useMemo(
    () => new Map((model?.spec ?? spec).nodes.map((n) => [n.id, n])),
    [model, spec],
  );

  const expand = useCallback(
    (id: string) => {
      const node = nodeById.get(id);
      if (!node || node.expandable === false) return;
      latest.current.onExpandNode?.(id);
    },
    [nodeById],
  );
  const ask = useCallback((id: string) => latest.current.onAskNode?.(id), []);
  const openRef = useCallback((r: CodeRef) => latest.current.onOpenRef?.(r), []);
  const openChild = useCallback((id: string) => latest.current.onOpenChild?.(id), []);
  const hover = useCallback((id: string | null) => {
    window.clearTimeout(hoverTimer.current);
    if (id) setHovered(id);
    else hoverTimer.current = window.setTimeout(() => setHovered(null), 140);
  }, []);
  const holdHover = useCallback(() => window.clearTimeout(hoverTimer.current), []);
  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);

  const fit = useCallback(
    (duration = 300) =>
      rf.fitView({
        ...FIT_OPTIONS,
        // Larger text size: small diagrams may zoom in further (node text is laid out in px).
        maxZoom: FIT_OPTIONS.maxZoom * currentTextScale(),
        duration: motion(duration),
      }),
    [rf],
  );

  // ---- nodes & edges ------------------------------------------------------------------------

  const focus = useMemo(() => {
    if (!hovered || !model) return null;
    const set = new Set([hovered]);
    for (const e of model.spec.edges) {
      if (e.from === hovered) set.add(e.to);
      if (e.to === hovered) set.add(e.from);
    }
    return set;
  }, [hovered, model]);

  const steps = useMemo(() => (model ? diagramSteps(model.spec) : []), [model]);
  const hasStepCode = useMemo(
    () => (model ? steps.some((s) => stepCode(model.spec, s) !== undefined) : false),
    [model, steps],
  );
  const stepIndex =
    player && player.graphId === graphId && model?.graphId === graphId && steps.length
      ? Math.min(player.index, steps.length - 1)
      : null;
  const currentStep = stepIndex !== null ? steps[stepIndex] : undefined;
  const caption = model && currentStep ? stepCaption(model.spec, currentStep) : '';

  /**
   * Step player emphasis (replaces hover focus while playing): the current step, the trail of
   * steps before it, and the boxes they touch. Everything not reached yet is dimmed.
   */
  const stepView = useMemo(() => {
    if (stepIndex === null || !model || exporting) return null;
    const currentEdges = new Set(steps[stepIndex]?.edgeIds ?? []);
    const pastEdges = new Set(steps.slice(0, stepIndex).flatMap((s) => s.edgeIds));
    const currentNodes = new Set<string>();
    const reached = new Set<string>();
    for (const e of model.spec.edges) {
      const isCurrent = currentEdges.has(e.id);
      if (!isCurrent && !pastEdges.has(e.id)) continue;
      reached.add(e.from);
      reached.add(e.to);
      if (isCurrent) {
        currentNodes.add(e.from);
        currentNodes.add(e.to);
      }
    }
    return { currentEdges, pastEdges, currentNodes, reached };
  }, [stepIndex, steps, model, exporting]);

  const boxes = useMemo<(Rect & { id: string; highlight?: boolean })[]>(() => {
    if (!model) return [];
    const rects: Record<string, Rect> = model.layout?.nodes ?? model.sequence?.participants ?? {};
    return model.spec.nodes
      .filter((n) => rects[n.id])
      .map((n) => ({ ...(rects[n.id] as Rect), id: n.id, highlight: n.highlight }));
  }, [model]);

  const nodes = useMemo<CanvasNode[]>(() => {
    if (!model) return [];
    const out: CanvasNode[] = [];
    const key = model.key;
    const width = model.layout?.width ?? model.sequence?.width ?? 1;
    const height = model.layout?.height ?? model.sequence?.height ?? 1;
    const tb = model.layout?.direction === 'TB';
    const delayOf = (r: Rect) =>
      Math.round((tb ? r.y / Math.max(1, height) : r.x / Math.max(1, width)) * 160);
    for (const g of model.layout?.groups ?? []) {
      out.push({
        id: `group:${g.id}`,
        type: 'csGroup',
        position: { x: g.x, y: g.y },
        width: g.width,
        height: g.height,
        measured: { width: g.width, height: g.height },
        data: { label: g.label, delay: delayOf(g), layoutKey: key },
        selectable: false,
        focusable: false,
        draggable: false,
        zIndex: -1,
        style: { pointerEvents: 'none' },
      });
    }
    for (const line of model.sequence?.lifelines ?? []) {
      out.push({
        id: `lifeline:${line.id}`,
        type: 'csLifeline',
        position: { x: line.x - 1, y: line.top },
        width: 2,
        height: Math.max(1, line.bottom - line.top),
        measured: { width: 2, height: Math.max(1, line.bottom - line.top) },
        data: { delay: 60, layoutKey: key },
        selectable: false,
        focusable: false,
        draggable: false,
        zIndex: -1,
        style: { pointerEvents: 'none' },
      });
    }
    const rects: Record<string, Rect & { labelLines: number; detailLines: number }> =
      model.layout?.nodes ?? model.sequence?.participants ?? {};
    for (const node of model.spec.nodes) {
      const box = rects[node.id];
      if (!box) continue;
      out.push({
        id: node.id,
        type: 'csNode',
        position: { x: box.x, y: box.y },
        width: box.width,
        height: box.height,
        // Sizes are known from the layout. Without `measured`, React Flow drops a node's handle
        // bounds whenever the node object changes (hover, selection, step player), which
        // unmounts every edge until the next measurement and replays their enter animation.
        measured: { width: box.width, height: box.height },
        data: {
          node,
          labelLines: box.labelLines,
          detailLines: box.detailLines,
          children: nodeChildren?.[node.id] ?? EMPTY_CHILDREN,
          delay: delayOf(box),
          layoutKey: key,
        },
        selected: node.id === selectedNodeId,
        draggable: false,
        ariaLabel: `${node.label} (${NODE_KIND_INFO[node.kind].label})`,
        className: stepView
          ? stepView.currentNodes.has(node.id)
            ? 'cs-step-node'
            : stepView.reached.has(node.id)
              ? undefined
              : 'cs-dim'
          : focus && !focus.has(node.id)
            ? 'cs-dim'
            : undefined,
      });
    }
    return out;
  }, [model, nodeChildren, selectedNodeId, focus, stepView]);

  const edges = useMemo<DiagramFlowEdge[]>(() => {
    if (!model) return [];
    const key = model.key;
    const byId = new Map(model.spec.edges.map((e) => [e.id, e]));
    const anchor = hovered ?? selectedNodeId;
    const items = model.sequence
      ? model.sequence.messages.map((m, i) => ({
          edge: byId.get(m.id),
          points: m.points,
          label: m.label,
          delay: 120 + i * 25,
        }))
      : model.spec.edges.map((e) => ({
          edge: e,
          points: model.layout?.edges[e.id]?.points,
          label: model.layout?.edges[e.id]?.label,
          delay: 140,
        }));
    const out: DiagramFlowEdge[] = [];
    for (const item of items) {
      const edge = item.edge;
      if (!edge || !nodeById.has(edge.from) || !nodeById.has(edge.to)) continue;
      const touches = anchor ? edge.from === anchor || edge.to === anchor : false;
      const current = stepView?.currentEdges.has(edge.id) ?? false;
      const reached = current || (stepView?.pastEdges.has(edge.id) ?? false);
      out.push({
        id: edge.id,
        source: edge.from,
        target: edge.to,
        type: 'csEdge',
        selected: edge.id === selectedEdgeId,
        data: {
          edge,
          points: item.points,
          label: item.label,
          active: stepView ? false : touches,
          dim: stepView ? !reached : hovered ? !touches : false,
          current,
          delay: item.delay,
          layoutKey: key,
        },
        ariaLabel: `${nodeById.get(edge.from)?.label} to ${nodeById.get(edge.to)?.label}${edge.label ? `: ${edge.label}` : ''}`,
      });
    }
    return out;
  }, [model, nodeById, hovered, selectedNodeId, selectedEdgeId, stepView]);

  // ---- viewport -----------------------------------------------------------------------------

  useEffect(() => {
    if (!initialized || !model || fittedKey.current === model.key) return;
    const first = fittedKey.current === null;
    fittedKey.current = model.key;
    userMoved.current = false;
    void fit(first ? 0 : 320).then(() => setReady(true));
  }, [initialized, model, fit]);

  // Never leave the canvas invisible, even if React Flow drops a fit request.
  useEffect(() => {
    if (ready || !model) return;
    const timer = window.setTimeout(() => setReady(true), 600);
    return () => window.clearTimeout(timer);
  }, [ready, model]);

  // Refit when the container is resized (e.g. the inspector opens), until the user moves the
  // view. Debounced past the double-click window, so a box doesn't jump away between the two
  // clicks of a double-click (the first click opens the inspector and shrinks the canvas).
  useEffect(() => {
    const el = wrapperRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let timer = 0;
    const observer = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!userMoved.current && fittedKey.current) void fit(200);
      }, RESIZE_REFIT_DELAY_MS);
    });
    observer.observe(el);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
    };
  }, [fit]);

  const focusNode = useCallback(
    (id: string) => {
      const node = rf.getNode(id);
      if (!node) return;
      const w = node.width ?? 0;
      const h = node.height ?? 0;
      userMoved.current = true;
      void rf.setCenter(node.position.x + w / 2, node.position.y + h / 2, {
        zoom: Math.max(rf.getZoom(), 1),
        duration: motion(360),
      });
      selectNode(id);
    },
    [rf, selectNode],
  );

  /**
   * Pan (without zooming) so a flow-space rectangle is fully visible; zoom out only when it is
   * larger than the viewport.
   */
  const revealRect = useCallback(
    (r: Rect) => {
      const el = wrapperRef.current;
      if (!el) return;
      const { x, y, zoom } = rf.getViewport();
      const w = r.width * zoom;
      const h = r.height * zoom;
      const sx = r.x * zoom + x;
      const sy = r.y * zoom + y;
      const margin = 48;
      const outside =
        sx < margin ||
        sy < margin ||
        sx + w > el.clientWidth - margin ||
        sy + h > el.clientHeight - margin;
      if (!outside) return;
      if (w <= el.clientWidth - margin * 2 && h <= el.clientHeight - margin * 2) {
        void rf.setCenter(r.x + r.width / 2, r.y + r.height / 2, {
          zoom,
          duration: motion(240),
        });
      } else {
        void rf.fitBounds(r, { padding: 0.12, duration: motion(240) });
      }
    },
    [rf],
  );

  /** Pan so a box is fully visible. */
  const revealNode = useCallback(
    (id: string) => {
      const node = rf.getNode(id);
      if (!node) return;
      revealRect({
        x: node.position.x,
        y: node.position.y,
        width: node.width ?? 0,
        height: node.height ?? 0,
      });
    },
    [rf, revealRect],
  );

  // ---- step player --------------------------------------------------------------------------

  /** Flow-space area of a step: its arrows (routes and labels) and, off sequences, their boxes. */
  const stepBounds = useCallback(
    (step: DiagramStep): Rect | undefined => {
      if (!model) return undefined;
      const points: Point[] = [];
      const addRect = (r: Rect | undefined) => {
        if (r) points.push({ x: r.x, y: r.y }, { x: r.x + r.width, y: r.y + r.height });
      };
      for (const id of step.edgeIds) {
        if (model.sequence) {
          const message = model.sequence.messages.find((m) => m.id === id);
          if (message) {
            points.push(...message.points);
            addRect(message.label);
          }
          continue;
        }
        const edge = model.spec.edges.find((e) => e.id === id);
        if (!edge) continue;
        addRect(model.layout?.nodes[edge.from]);
        addRect(model.layout?.nodes[edge.to]);
        points.push(...(model.layout?.edges[id]?.points ?? []));
        addRect(model.layout?.edges[id]?.label);
      }
      if (!points.length) return undefined;
      const xs = points.map((p) => p.x);
      const ys = points.map((p) => p.y);
      const left = Math.min(...xs);
      const top = Math.min(...ys);
      return { x: left, y: top, width: Math.max(...xs) - left, height: Math.max(...ys) - top };
    },
    [model],
  );

  /** Move the player to a step: emphasize it, select its arrow, show its code, bring it into view. */
  const showStep = useCallback(
    (index: number, follow: boolean = followCode) => {
      const step = steps[index];
      const edgeId = step?.edgeIds[0];
      if (!model || model.graphId !== graphId || !step || !edgeId) return;
      setPlayer({ graphId, index });
      const code = follow ? stepCode(model.spec, step) : undefined;
      const onStep = latest.current.onStep;
      if (onStep) {
        onStep({ edgeId, ...(code ? { ref: code.ref, nodeId: code.nodeId } : {}) });
      } else {
        selectEdge(edgeId);
        if (code) openRef(code.ref);
      }
      const bounds = stepBounds(step);
      if (bounds) revealRect(bounds);
    },
    [model, graphId, steps, followCode, selectEdge, openRef, stepBounds, revealRect],
  );

  const stopSteps = useCallback((): boolean => {
    if (stepIndex === null) return false;
    setPlayer(null);
    return true;
  }, [stepIndex]);

  const toggleSteps = useCallback(() => {
    if (stepIndex !== null) {
      setPlayer(null);
      return;
    }
    if (!steps.length) return;
    // Resume at the selected arrow's step; from the last one (or none) start over.
    const at = selectedEdgeId ? steps.findIndex((s) => s.edgeIds.includes(selectedEdgeId)) : -1;
    showStep(at >= 0 && at < steps.length - 1 ? at : 0);
  }, [stepIndex, steps, selectedEdgeId, showStep]);

  const moveStep = useCallback(
    (delta: number): boolean => {
      if (stepIndex === null) return false;
      const next = Math.min(steps.length - 1, Math.max(0, stepIndex + delta));
      if (next !== stepIndex) showStep(next);
      return true;
    },
    [stepIndex, steps.length, showStep],
  );

  const toggleFollowCode = useCallback(() => {
    const next = !followCode;
    setFollowCode(next);
    if (stepIndex !== null) showStep(stepIndex, next);
  }, [followCode, stepIndex, showStep]);

  /** Clicking an arrow while playing jumps to its step; otherwise it just selects the arrow. */
  const pickEdge = useCallback(
    (id: string) => {
      const at = stepIndex !== null ? steps.findIndex((s) => s.edgeIds.includes(id)) : -1;
      if (at >= 0) showStep(at);
      else selectEdge(id);
    },
    [stepIndex, steps, showStep, selectEdge],
  );

  useImperativeHandle(
    ref,
    () => ({
      fitView: () => {
        userMoved.current = false;
        void fit(300);
      },
      focusNode,
      toImage: async (format) => {
        const el = wrapperRef.current;
        if (!el) throw new Error('Canvas is not mounted.');
        const emphasized = stepIndex !== null;
        setHovered(null);
        setExporting(true);
        try {
          await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
          // The capture reads computed styles: let the step emphasis fade out first.
          if (emphasized) await new Promise((resolve) => window.setTimeout(resolve, motion(200)));
          return await exportFlowImage(el, rf.getNodesBounds(rf.getNodes()), format);
        } finally {
          setExporting(false);
        }
      },
      toggleSteps,
      moveStep,
      stopSteps,
    }),
    [fit, focusNode, rf, stepIndex, toggleSteps, moveStep, stopSteps],
  );

  // ---- interaction --------------------------------------------------------------------------

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    // Keys on toolbar buttons, chips, badges (or text fields) belong to those elements.
    if (event.target !== event.currentTarget && isInteractiveTarget(event.target)) return;
    if (event.key.toLowerCase() === 'p' && steps.length) {
      event.preventDefault();
      toggleSteps();
      return;
    }
    if (stepIndex !== null) {
      // While playing: ← → (or , .) step, Home / End jump, Esc stops; ↑ ↓ still move between boxes.
      const delta =
        event.key === 'ArrowRight' || event.key === '.'
          ? 1
          : event.key === 'ArrowLeft' || event.key === ','
            ? -1
            : 0;
      if (delta) {
        event.preventDefault();
        moveStep(delta);
        return;
      }
      if (event.key === 'Home' || event.key === 'End') {
        event.preventDefault();
        showStep(event.key === 'Home' ? 0 : steps.length - 1);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        setPlayer(null);
        return;
      }
    }
    const dir = ARROW_KEYS[event.key];
    if (dir) {
      event.preventDefault();
      const next =
        selectedNodeId && boxes.some((b) => b.id === selectedNodeId)
          ? nearestInDirection(boxes, selectedNodeId, dir)
          : startBox(boxes);
      if (next) {
        selectNode(next);
        revealNode(next);
      }
      return;
    }
    const key = event.key.toLowerCase();
    if ((event.key === 'Enter' || key === 'e') && selectedNodeId) {
      event.preventDefault();
      expand(selectedNodeId);
    } else if (key === 'a' && selectedNodeId) {
      event.preventDefault();
      ask(selectedNodeId);
    } else if (event.key === 'Escape') {
      if (selectedNodeId || selectedEdgeId || menu) event.preventDefault();
      setMenu(null);
      selectNode(null);
      selectEdge(null);
    } else if (key === 'f') {
      event.preventDefault();
      userMoved.current = false;
      void fit(300);
    }
  };

  const onNodeContextMenu = useCallback(
    (event: ReactMouseEvent, node: CanvasNode) => {
      if (node.type !== 'csNode') return;
      event.preventDefault();
      selectNode(node.id);
      setMenu({ nodeId: node.id, x: event.clientX, y: event.clientY });
    },
    [selectNode],
  );

  const menuItems = useMemo<MenuItem[]>(() => {
    const node = menu ? nodeById.get(menu.nodeId) : undefined;
    if (!node) return [];
    const p = latest.current;
    const firstRef = node.refs[0];
    return [
      { type: 'label', id: 'title', label: node.label },
      {
        id: 'expand',
        label: 'Explain & expand',
        icon: Maximize2,
        shortcut: 'E',
        disabled: !p.onExpandNode || node.expandable === false,
        onSelect: () => expand(node.id),
      },
      {
        id: 'ask',
        label: 'Ask about this',
        icon: MessageSquare,
        shortcut: 'A',
        disabled: !p.onAskNode,
        onSelect: () => ask(node.id),
      },
      {
        id: 'code',
        label: 'Open code',
        icon: CodeXml,
        disabled: !p.onOpenRef || !firstRef,
        onSelect: () => firstRef && openRef(firstRef),
      },
      { type: 'separator', id: 'sep' },
      {
        id: 'copy',
        label: 'Copy label',
        icon: Copy,
        onSelect: () => void navigator.clipboard?.writeText(node.label).catch(() => {}),
      },
    ];
  }, [menu, nodeById, expand, ask, openRef]);

  const context = useMemo<CanvasContextValue>(
    () => ({
      direction: model?.layout?.direction ?? direction,
      multiFolder,
      toolbarNodeId: menu ? null : (hovered ?? selectedNodeId),
      canExpand: Boolean(props.onExpandNode),
      canAsk: Boolean(props.onAskNode),
      canOpenRef: Boolean(props.onOpenRef),
      canOpenChild: Boolean(props.onOpenChild),
      expand,
      ask,
      openRef,
      openChild,
      selectEdge: pickEdge,
      hover,
      holdHover,
    }),
    [
      model,
      direction,
      multiFolder,
      menu,
      hovered,
      selectedNodeId,
      props.onExpandNode,
      props.onAskNode,
      props.onOpenRef,
      props.onOpenChild,
      expand,
      ask,
      openRef,
      openChild,
      pickEdge,
      hover,
      holdHover,
    ],
  );

  const selectedNode = selectedNodeId ? nodeById.get(selectedNodeId) : undefined;

  return (
    <CanvasContext.Provider value={context}>
      <div
        ref={wrapperRef}
        className={cn(
          'cs-canvas relative h-full w-full overflow-hidden bg-canvas outline-none',
          'focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:ring-inset',
          className,
        )}
        tabIndex={0}
        role="group"
        aria-roledescription="diagram"
        aria-label={`${spec.title}. Arrow keys move between boxes, Enter expands, A asks, F fits.${steps.length ? ' P steps through the numbered arrows.' : ''}`}
        onKeyDown={onKeyDown}
        data-testid="graph-canvas"
      >
        <ReactFlow<CanvasNode, DiagramFlowEdge>
          className={cn(
            'cs-flow transition-opacity duration-200',
            ready ? 'opacity-100' : 'opacity-0',
          )}
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          proOptions={PRO_OPTIONS}
          nodesDraggable={false}
          nodesConnectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          selectNodesOnDrag={false}
          deleteKeyCode={null}
          selectionKeyCode={null}
          multiSelectionKeyCode={null}
          zoomOnDoubleClick={false}
          minZoom={0.15}
          maxZoom={2.5}
          onInit={() => setInitialized(true)}
          onNodeClick={(_, node) => {
            if (node.type === 'csNode') selectNode(node.id);
          }}
          onNodeDoubleClick={(_, node) => {
            if (node.type === 'csNode') expand(node.id);
          }}
          onNodeContextMenu={onNodeContextMenu}
          onNodeMouseEnter={(_, node) => {
            if (node.type === 'csNode') hover(node.id);
          }}
          onNodeMouseLeave={(_, node) => {
            if (node.type === 'csNode') hover(null);
          }}
          onEdgeClick={(_, edge) => pickEdge(edge.id)}
          onPaneClick={() => {
            setMenu(null);
            selectNode(null);
            selectEdge(null);
          }}
          onPaneContextMenu={(event) => event.preventDefault()}
          onMoveStart={(event, viewport) => {
            // Boxes are not draggable, so pressing one starts a (zero-length) pan: only count
            // it as "the user moved the view" once the viewport actually changed.
            moveStart.current = event ? viewport : null;
            setMenu(null);
          }}
          onMoveEnd={(event, viewport) => {
            const start = moveStart.current;
            moveStart.current = null;
            if (event && start && viewportChanged(start, viewport)) userMoved.current = true;
          }}
        >
          <Background variant={BackgroundVariant.Dots} gap={20} size={1.3} />
          {showMinimap ? (
            <MiniMap<CanvasNode>
              position="bottom-left"
              pannable
              zoomable
              nodeColor={minimapColor}
              nodeStrokeWidth={0}
              nodeBorderRadius={4}
              className="cs-no-export"
              ariaLabel="Mini map"
            />
          ) : null}
          <CanvasControls
            onFit={() => {
              userMoved.current = false;
              void fit(300);
            }}
          >
            {steps.length ? (
              <>
                <IconButton
                  icon={StepForward}
                  label="Step through"
                  shortcut="P"
                  size="xs"
                  tooltipSide="top"
                  active={stepIndex !== null}
                  onClick={toggleSteps}
                />
                <span className="mx-0.5 h-4 w-px bg-border" aria-hidden />
              </>
            ) : null}
          </CanvasControls>
          {stepIndex !== null ? (
            <StepPlayer
              index={stepIndex}
              count={steps.length}
              caption={caption}
              // Offer the code switch only when someone can show the code.
              hasCode={hasStepCode && Boolean(props.onStep ?? props.onOpenRef)}
              followCode={followCode}
              onMove={moveStep}
              onJump={(index) => showStep(index)}
              onToggleCode={toggleFollowCode}
              onClose={() => setPlayer(null)}
            />
          ) : null}
        </ReactFlow>
        {!model ? (
          // First layout (ELK loads lazily): a quiet spinner, only if it takes a moment.
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <Spinner
              size={18}
              className="text-subtle opacity-0 [animation:cs-fade_160ms_ease-out_250ms_forwards]"
            />
          </div>
        ) : null}
        {menu && menuItems.length ? (
          <ContextMenu
            x={menu.x}
            y={menu.y}
            items={menuItems}
            label="Box actions"
            onClose={() => {
              setMenu(null);
              wrapperRef.current?.focus();
            }}
          />
        ) : null}
        <div className="sr-only" aria-live="polite">
          {stepIndex !== null
            ? `Step ${stepIndex + 1} of ${steps.length}: ${caption}`
            : selectedNode
              ? `${selectedNode.label}, ${NODE_KIND_INFO[selectedNode.kind].label}`
              : ''}
        </div>
      </div>
    </CanvasContext.Provider>
  );
}

export function GraphCanvas(props: GraphCanvasProps) {
  return (
    <ReactFlowProvider>
      <GraphCanvasInner {...props} />
    </ReactFlowProvider>
  );
}
