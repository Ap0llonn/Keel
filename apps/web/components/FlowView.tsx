'use client';

import {
  Background, Controls, Handle, Position, ReactFlow, useReactFlow, type Edge, type Node, type NodeProps,
} from '@xyflow/react';
import { memo, useEffect, useMemo } from 'react';
import type { MapColumn, MapNode, Span, Step, Tag, TypeFlows } from '@keel/core';
import { callView, flowLayout, previewLine, resolveCall, type CallResolution, type DrillFrame } from '../lib/flow';
import { NODE_H, NODE_W } from '../lib/layout';
import { roleVar } from '../lib/roles';

const CODE_H = 34;
const MIN_W = 160;
/** How many nodes of a column the initial fit keeps in view (header included), so long methods stay legible. */
const FIT_DEPTH = 8;

export interface SelectedStep { id: string; step: Step; span: Span | undefined }

type HeaderData = { signature: string; focused: boolean };
type CallData = { label: string; via: string | null; mediator: boolean; implementations: number; color: string; awaited: boolean; context: Tag[]; openable: boolean };
type CodeData = { preview: string; context: Tag[]; notImplemented: boolean };

const Hidden = () => (
  <>
    <Handle type="target" position={Position.Top} isConnectable={false} />
    <Handle type="source" position={Position.Bottom} isConnectable={false} />
  </>
);

const tagsTitle = (context: Tag[]) => context.map((t) => t.label).join(' › ');

export function ContextTags({ context }: { context: Tag[] }) {
  // The innermost tag names the branch the step sits in; outer ones show as indentation (full list in the title).
  const inner = context[context.length - 1];
  return inner ? <span className="tag ctx" title={tagsTitle(context)}>{inner.label}</span> : null;
}

const HeaderNode = memo(function HeaderNode({ data }: NodeProps<Node<HeaderData>>) {
  return (
    <div className={`flow-header${data.focused ? ' focused' : ''}`} title={data.signature}>
      <Hidden />
      {data.signature}
    </div>
  );
});

const CallNode = memo(function CallNode({ data }: NodeProps<Node<CallData>>) {
  return (
    <div className="flow-call" style={{ ['--node-color' as string]: data.color }} title={data.openable ? 'Double-click to open' : undefined}>
      <Hidden />
      <div className="name">{data.label}</div>
      <div className="meta">
        {data.awaited && <span className="tag">await</span>}
        {data.via && <span className="tag">via {data.via}</span>}
        {data.mediator && <span className="tag">via mediator</span>}
        {data.implementations > 0 && <span className="tag">{data.implementations} implementations</span>}
        <ContextTags context={data.context} />
      </div>
    </div>
  );
});

const CodeNode = memo(function CodeNode({ data }: NodeProps<Node<CodeData>>) {
  return (
    <div className={`flow-code${data.notImplemented ? ' stub' : ''}`}>
      <Hidden />
      <ContextTags context={data.context} />
      <span className="preview">{data.notImplemented ? 'not implemented' : data.preview}</span>
    </div>
  );
});

const nodeTypes = { header: HeaderNode, call: CallNode, code: CodeNode };

function FitColumn({ ids, fitKey }: { ids: string[]; fitKey: string }) {
  const { fitView } = useReactFlow();
  useEffect(() => {
    if (ids.length === 0) return;
    const t = setTimeout(() => void fitView({ nodes: ids.map((id) => ({ id })), padding: 0.15, maxZoom: 1, duration: 250 }), 30);
    return () => clearTimeout(t);
    // Re-fit only when the type or focused method changes (fitKey), not on selection.
  }, [fitKey, fitView]);
  return null;
}

interface Props {
  flows: TypeFlows;
  focus?: string;
  /** The map as drawn (interfaces paired), which call targets resolve against. */
  map: { nodes: MapNode[]; columns: MapColumn[] };
  classOf: Map<string, string>;
  selectedId: string | null;
  onSelectStep: (step: SelectedStep | null) => void;
  onOpen: (frame: DrillFrame) => void;
}

export function FlowView({ flows, focus, map, classOf, selectedId, onSelectStep, onOpen }: Props) {
  const layout = useMemo(() => flowLayout(flows, focus), [flows, focus]);

  const { baseNodes, resolutions, spanOf } = useMemo(() => {
    const flowOf = (column: string) =>
      column === '.ctor' ? flows.constructorFlow : flows.methods.find((m) => m.signature === column)?.flow ?? null;
    const resolutions = new Map<string, CallResolution>();
    const spanOf = new Map<string, Span | undefined>();
    const roleOfColumn = new Map(map.columns.map((c) => [c.id, c.role]));
    const baseNodes: Node[] = layout.nodes.map((n) => {
      const indentW = Math.max(MIN_W, NODE_W - (n.step ? n.step.context.length * 16 : 0));
      const common = { id: n.id, draggable: false, connectable: false };
      if (n.kind === 'header' || !n.step) {
        return { ...common, type: 'header', position: { x: n.x, y: n.y }, width: NODE_W, height: NODE_H, selectable: false,
          data: { signature: n.column, focused: n.focused === true } satisfies HeaderData };
      }
      const step = n.step;
      const span = flowOf(n.column)?.spans[step.span];
      spanOf.set(n.id, span);
      if (step.kind === 'call' && step.target) {
        const res = resolveCall(step, map, classOf);
        resolutions.set(n.id, res);
        const v = callView(step, res, map, classOf);
        return { ...common, type: 'call', position: { x: n.x, y: n.y }, width: indentW, height: NODE_H,
          data: {
            label: v.label, via: v.via, mediator: v.mediator, implementations: v.implementations, awaited: step.awaited, context: step.context,
            color: v.column ? roleVar(roleOfColumn.get(v.column)) : 'var(--role-other)', openable: res.kind === 'open',
          } satisfies CallData };
      }
      return { ...common, type: 'code', position: { x: n.x, y: n.y + (NODE_H - CODE_H) / 2 }, width: indentW, height: CODE_H,
        data: { preview: previewLine(span?.text ?? ''), context: step.context, notImplemented: step.notImplemented } satisfies CodeData };
    });
    return { baseNodes, resolutions, spanOf };
  }, [layout, flows, map, classOf]);

  const nodes = useMemo(
    () => (selectedId ? baseNodes.map((n) => (n.id === selectedId ? { ...n, className: 'is-selected', selected: true } : n)) : baseNodes),
    [baseNodes, selectedId],
  );
  const edges: Edge[] = useMemo(
    () => layout.edges.map((e) => ({ ...e, type: 'smoothstep', selectable: false, focusable: false })),
    [layout],
  );
  const fitIds = useMemo(() => {
    const cols = new Set(layout.nodes.filter((n) => n.kind === 'header').map((n) => n.column));
    const keep = focus && cols.has(focus) ? focus : null;
    return layout.nodes
      .filter((n) => (keep === null || n.column === keep) && (n.stepIndex === undefined || n.stepIndex < FIT_DEPTH - 1))
      .map((n) => n.id);
  }, [layout, focus]);

  const stepOf = (id: string): SelectedStep | null => {
    const n = layout.nodes.find((x) => x.id === id);
    return n?.step ? { id, step: n.step, span: spanOf.get(id) } : null;
  };

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      onNodeClick={(_, n) => onSelectStep(stepOf(n.id))}
      onNodeDoubleClick={(_, n) => {
        const res = resolutions.get(n.id);
        if (res?.kind === 'open') onOpen(res.frame);
      }}
      onPaneClick={() => onSelectStep(null)}
      nodesDraggable={false}
      nodesConnectable={false}
      zoomOnDoubleClick={false}
      minZoom={0.1}
      proOptions={{ hideAttribution: true }}
    >
      <FitColumn ids={fitIds} fitKey={`${flows.typeId}|${focus ?? ''}`} />
      <Background gap={24} size={1} />
      <Controls showInteractive={false} />
    </ReactFlow>
  );
}
