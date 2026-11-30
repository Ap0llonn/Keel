'use client';

import {
  Background, Controls, Handle, MiniMap, Position, ReactFlow, SmoothStepEdge, useReactFlow,
  type Connection, type Edge, type EdgeProps, type Node, type NodeProps,
} from '@xyflow/react';
import { createPortal } from 'react-dom';
import { createContext, memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PlanStatus, PlanningMap, PlanningNode } from '@keel/core';
import { CHIP_H, chipIdsOf, chipTag, columnStackIndex, edgeHandles, HEADER_H, layoutMap, NODE_H, NODE_W } from '../lib/layout';
import { displayName } from '../lib/names';
import { statusLabel } from '../lib/planning';
import { ROLE_LABEL, roleVar } from '../lib/roles';
import { edgeViolations, violationEdge, violationIndex } from '../lib/violations';

/** `alsoIn`: the other rows a shared type is drawn in (see lib/shared), null when it is drawn once. */
type TypeData = { node: PlanningNode; role: string; slice: string | null; alsoIn: string[] | null };
type BandData = { name: string; width: number; height: number; alt: boolean; planned: boolean };
type ColumnData = { name: string; role: string; width: number };
/** A data type drawn as a small chip: no links, still clickable. */
type ChipData = { node: PlanningNode; role: string };
type SlotData = { slug: string; row: string; kinds: string[]; role: string };

/** Lets the "+" slots call back without putting callbacks in node data (keeps nodes memoized). */
const AddContext = createContext<(slug: string, kind: string) => void>(() => {});

/**
 * One data object per node object (and role): a merge after a plan edit hands back the same object for
 * untouched nodes, so their memoized TypeNode does not re-render.
 */
const typeDataCache = new WeakMap<TypeData['node'], TypeData>();
function typeDataOf(
  node: TypeData['node'], role: string, slice: string | null, alsoIn: string[] | null,
): TypeData {
  const hit = typeDataCache.get(node);
  if (hit && hit.role === role && hit.slice === slice && hit.alsoIn?.join() === alsoIn?.join()) return hit;
  const data: TypeData = { node, role, slice, alsoIn };
  typeDataCache.set(node, data);
  return data;
}

const chipDataCache = new WeakMap<ChipData['node'], ChipData>();
function chipDataOf(node: ChipData['node'], role: string): ChipData {
  const hit = chipDataCache.get(node);
  if (hit && hit.role === role) return hit;
  const data: ChipData = { node, role };
  chipDataCache.set(node, data);
  return data;
}

function StatusChip({ status }: { status: PlanStatus }) {
  return <span className={`tag status status-${status}`}>{status === 'done' && '✓ '}{statusLabel(status)}</span>;
}

const TypeNode = memo(function TypeNode({ data }: NodeProps<Node<TypeData>>) {
  const { node, role, slice, alsoIn } = data;
  const stubs = node.methods.filter((m) => m.bodyKind === 'notImplemented').length;
  // Selection/dimming come from the wrapper's className so this stays memoized on clicks.
  const cls = ['type-node', node.typeKind === 'interface' && 'interface', node.planned && 'planned', node.missing && 'missing']
    .filter(Boolean).join(' ');
  const name = node.planned?.interfaceName ? `${node.planned.interfaceName} / ${node.name}`
    : displayName(node.name);
  return (
    <div className={cls} style={{ ['--node-color' as string]: roleVar(role) }} title={node.planned ? name : node.id}>
      {/* The whole node is a drop target, so a connection can end anywhere on it. */}
      <Handle id="t-left" type="target" position={Position.Left} className="drop-target" isConnectableStart={false} />
      {/* Links between cards of one column join top and bottom (lib/layout edgeHandles). */}
      <Handle id="t-top" type="target" position={Position.Top} isConnectable={false} />
      <Handle id="t-bottom" type="target" position={Position.Bottom} isConnectable={false} />
      <Handle id="t-right" type="target" position={Position.Right} isConnectable={false} />
      <Handle id="s-top" type="source" position={Position.Top} isConnectable={false} />
      <Handle id="s-bottom" type="source" position={Position.Bottom} isConnectable={false} />
      <Handle id="s-left" type="source" position={Position.Left} isConnectable={false} />
      <div className="name">{name}</div>
      <div className="meta">
        <span className="tag kind">{node.kind ?? 'Unassigned'}</span>
        {alsoIn && alsoIn.length > 0 && (
          <span className="tag shared" title={`Shared: also drawn in ${alsoIn.join(', ')}`}>shared ×{alsoIn.length + 1}</span>
        )}
        {node.planned ? (
          <>
            <StatusChip status={node.planned.status} />
            <span>{node.plannedMethodCount} methods</span>
          </>
        ) : (
          <>
            {/* Plan tags come first: the row is one line and clips at the end. */}
            {node.missing && <span className="tag missing">missing</span>}
            {node.folded && <StatusChip status={node.folded.status} />}
            {node.folded && slice && <span className="tag planned">in plan {slice}</span>}
            {node.plannedMethodCount > 0 && <span className="tag planned">+{node.plannedMethodCount} planned</span>}
            {stubs > 0 && <span className="stub">{stubs} TODO</span>}
            <span>{node.typeKind}</span>
            <span>{node.methods.length} methods</span>
          </>
        )}
      </div>
      <Handle
        id="s-right" type="source" position={Position.Right} isConnectable={node.planned !== null}
        className={node.planned ? 'connect-handle' : undefined}
        title={node.planned ? 'Drag to another component to connect' : undefined}
      />
    </div>
  );
});

const ChipNode = memo(function ChipNode({ data }: NodeProps<Node<ChipData>>) {
  const { node, role } = data;
  return (
    <div className="chip-node" style={{ ['--node-color' as string]: roleVar(role) }} title={node.id}>
      <Handle id="t-left" type="target" position={Position.Left} className="drop-target" isConnectableStart={false} />
      <span className="name">{displayName(node.name)}</span>
      <span className="kind">{chipTag(node)}</span>
    </div>
  );
});

function BandNode({ data }: NodeProps<Node<BandData>>) {
  return (
    <div
      className={`band-node${data.planned ? ' planned' : ''}`}
      style={{ width: data.width, height: data.height, background: data.alt ? 'var(--band-alt)' : 'var(--band)' }}
    >
      <span className="label">{data.name}{data.planned && ' · plan'}</span>
    </div>
  );
}

function ColumnNode({ data }: NodeProps<Node<ColumnData>>) {
  return (
    <div className="column-node" style={{ width: data.width, height: HEADER_H, ['--col-color' as string]: roleVar(data.role) }}>
      <span className="kind">{data.name}</span>
      <span className="role">{ROLE_LABEL[data.role] ?? data.role}</span>
    </div>
  );
}

function SlotNode({ data }: NodeProps<Node<SlotData>>) {
  const add = useContext(AddContext);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);
  // Positioned from the trigger's rect in viewport coordinates; flips upward when there is no room below.
  useLayoutEffect(() => {
    if (!open || !ref.current) { setPos(null); return; }
    const r = ref.current.getBoundingClientRect();
    const need = 8 + data.kinds.length * 30 + 8;
    const below = window.innerHeight - r.bottom;
    setPos(below >= need || below >= r.top ? { left: r.left, top: r.bottom + 4 } : { left: r.left, bottom: window.innerHeight - r.top + 4 });
  }, [open, data.kinds.length]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (!ref.current?.contains(t) && !menuRef.current?.contains(t)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const close = () => setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    window.addEventListener('wheel', close, { passive: true });
    return () => {
      document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close); window.removeEventListener('wheel', close);
    };
  }, [open]);
  const only = data.kinds.length === 1 ? data.kinds[0]! : null;
  return (
    <div ref={ref} className="slot-wrap nodrag" style={{ ['--node-color' as string]: roleVar(data.role) }}>
      <button
        type="button" className="slot-node"
        aria-label={`Add a component to the ${data.row} plan`} aria-haspopup={only ? undefined : 'menu'} aria-expanded={only ? undefined : open}
        title={only ? `Add a ${only}` : 'Add a component'}
        onClick={(e) => { e.stopPropagation(); if (only) add(data.slug, only); else setOpen((o) => !o); }}
      >+ Add…</button>
      {open && pos && createPortal(
        <ul
          ref={menuRef} className="slot-menu" role="menu"
          style={{ ['--node-color' as string]: roleVar(data.role), left: pos.left, top: pos.top, bottom: pos.bottom }}
        >
          {data.kinds.map((k) => (
            <li key={k} role="none">
              <button
                type="button" role="menuitem" autoFocus={k === data.kinds[0]}
                onClick={(e) => { e.stopPropagation(); setOpen(false); add(data.slug, k); }}
              >{k}</button>
            </li>
          ))}
        </ul>,
        document.body,
      )}
    </div>
  );
}

const nodeTypes = { type: TypeNode, chip: ChipNode, band: BandNode, column: ColumnNode, slot: SlotNode };

/** A smoothstep edge that breaks a rule; the SVG title on its group shows the messages over the path and the label. */
function ViolationEdge(props: EdgeProps) {
  return (
    <>
      <title>{(props.data as { messages?: string } | undefined)?.messages}</title>
      <SmoothStepEdge {...props} />
    </>
  );
}
const edgeTypes = { violation: ViolationEdge };

/** Re-fits the view when `fitKey` changes (focus mode on/off, another plan focused). */
function FitOnChange({ fitKey }: { fitKey: string }) {
  const { fitView } = useReactFlow();
  useEffect(() => {
    const t = setTimeout(() => void fitView({ padding: 0.08, duration: 250 }), 30);
    return () => clearTimeout(t);
  }, [fitKey, fitView]);
  return null;
}

interface Props {
  /** The map as drawn, interfaces already paired (lib/pairs). */
  map: PlanningMap;
  /** Card id → real type id, for the copies of shared types (lib/shared). */
  originOf: Map<string, string>;
  /** Real type id → the rows a shared type is drawn in. */
  rowsOf: Map<string, string[]>;
  /** Class id → its hidden interfaces (see lib/pairs); used for link violations. */
  interfacesOf: Map<string, PlanningNode[]>;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onAddComponent: (slug: string, kind: string) => void;
  /** A drag from a planned node's handle ended on `targetId`. */
  onConnect: (sourceId: string, targetId: string) => void;
  /** A type card was double-clicked (opens its method flows when it has any). */
  onOpen: (id: string) => void;
  fitKey: string;
}

export function MapView({ map, originOf, rowsOf, interfacesOf, selectedId, onSelect, onAddComponent, onConnect, onOpen, fitKey }: Props) {
  const chipIds = useMemo(() => chipIdsOf(map.nodes, map.violations, originOf, map.edges, interfacesOf), [map, originOf, interfacesOf]);
  const layout = useMemo(() => layoutMap(map, chipIds), [map, chipIds]);
  // Copies of a shared type are the same type: every callback and highlight works on the real id.
  const origin = (id: string) => originOf.get(id) ?? id;

  // Built once per map; selection only swaps classNames below, so node data stays referentially stable.
  const baseNodes = useMemo(() => {
    const roleOf = new Map(map.lanes.map((l) => [l.kind, l.role]));
    const byId = new Map(map.nodes.map((n) => [n.id, n]));
    const planned = new Set(map.plannedRows.map((r) => r.name));
    const sliceNames = new Map(map.plannedRows.map((r) => [r.slug, r.name]));
    const width = layout.columns.reduce((sum, c) => sum + c.width, 0);
    const background: Node[] = [
      ...layout.rows.map((r, i) => ({
        id: `band:${r.name}`, type: 'band', position: { x: 0, y: r.y },
        data: { name: r.name, width, height: r.height, alt: i % 2 === 1, planned: planned.has(r.name) },
        selectable: false, draggable: false, focusable: false, connectable: false, zIndex: -2,
      })),
      ...layout.columns.map((c) => ({
        id: `col:${c.column}`, type: 'column', position: { x: c.x, y: 0 },
        data: { name: c.label, role: c.role, width: c.width },
        selectable: false, draggable: false, focusable: false, connectable: false, zIndex: -1,
      })),
    ];
    const typeNodes: Node[] = layout.nodes.map((p) => {
      const node = byId.get(p.id)!;
      const real = originOf.get(p.id) ?? p.id;
      const rows = rowsOf.get(real);
      return {
        id: p.id, type: 'type', position: { x: p.x, y: p.y },
        data: typeDataOf(
          node, node.lane ? (roleOf.get(node.lane) ?? 'other') : 'other',
          node.folded ? (sliceNames.get(node.folded.slug) ?? node.folded.slug) : null,
          rows ? rows.filter((r) => r !== node.row) : null,
        ),
        width: NODE_W, height: NODE_H, draggable: false,
      };
    });
    const chipNodes: Node[] = layout.chips.map((p) => {
      const node = byId.get(p.id)!;
      return {
        id: p.id, type: 'chip', position: { x: p.x, y: p.y },
        data: chipDataOf(node, node.lane ? (roleOf.get(node.lane) ?? 'other') : 'other'),
        width: p.width, height: CHIP_H, draggable: false,
      };
    });
    const slots: Node[] = layout.slots.filter((s) => s.kinds.length > 0).map((s) => ({
      id: `slot:${s.slug}:${s.column}`, type: 'slot', position: { x: s.x, y: s.y },
      data: { slug: s.slug, row: s.row, kinds: s.kinds, role: roleOf.get(s.kinds[0]!) ?? 'other' },
      width: NODE_W, height: NODE_H, selectable: false, draggable: false, focusable: false, connectable: false,
    }));
    return [...background, ...typeNodes, ...chipNodes, ...slots];
  }, [map, layout, originOf, rowsOf]);

  const { nodes, edges } = useMemo(() => {
    const real = (id: string) => originOf.get(id) ?? id;
    // A hidden interface has no card: selecting it selects the cards of the classes that implement it.
    const selectedCards = new Set<string>();
    if (selectedId) {
      selectedCards.add(selectedId);
      for (const [cls, ifaces] of interfacesOf) if (ifaces.some((i) => i.id === selectedId)) selectedCards.add(cls);
    }
    const neighbours = new Set<string>();
    if (selectedId) {
      for (const e of map.edges) {
        if (selectedCards.has(real(e.from))) neighbours.add(e.to);
        if (selectedCards.has(real(e.to))) neighbours.add(e.from);
      }
    }
    const nodes = selectedId === null ? baseNodes : baseNodes.map((n) =>
      n.type !== 'type' && n.type !== 'chip' ? n
      : selectedCards.has(real(n.id)) ? { ...n, className: 'is-selected' }
      : neighbours.has(n.id) ? n
      : { ...n, className: 'is-dimmed' });

    const index = violationIndex(map);
    const positions = new Map(layout.nodes.map((p) => [p.id, p]));
    const stack = columnStackIndex(layout.nodes);
    const edges: Edge[] = map.edges.filter((e) => !chipIds.has(e.from) && !chipIds.has(e.to)).map((e, i) => {
      const from = positions.get(e.from);
      const to = positions.get(e.to);
      const active = selectedId !== null && (selectedCards.has(real(e.from)) || selectedCards.has(real(e.to)));
      const planned = e.kind === 'planned';
      const text = planned && e.payload ? e.payload : e.kind === 'dispatches' && active ? 'sends' : undefined;
      // A broken rule draws a violation edge with a "⚠" label; hovering it shows the messages.
      const broken = violationEdge(edgeViolations(index, real, interfacesOf, e), text);
      const violation = broken !== null;
      return {
        id: `${e.from}>${e.to}>${e.kind}>${i}`,
        source: e.from,
        target: e.to,
        ...(from && to ? edgeHandles(from, to, Math.abs(stack.get(e.from)! - stack.get(e.to)!) === 1) : {}),
        type: 'smoothstep',
        animated: active,
        label: text,
        className: planned ? 'planned-edge' : undefined,
        ...broken,
        style: {
          // A violation is solid; its red stroke comes from the .violation class (globals.css).
          strokeDasharray: violation ? undefined : planned ? '6 4' : e.kind === 'implements' ? '5 4' : e.kind === 'inherits' ? '2 3' : e.kind === 'dispatches' ? '1 4' : undefined,
          stroke: violation ? undefined : active || planned ? 'var(--accent)' : 'var(--muted)',
          strokeWidth: active ? 2 : violation ? 1.5 : planned ? 1.5 : 1,
          opacity: selectedId === null ? (planned || violation ? 0.85 : 0.45) : active ? 1 : 0.08,
        },
      };
    });
    return { nodes, edges };
  }, [map, layout, baseNodes, selectedId, originOf, interfacesOf, chipIds]);

  return (
    <AddContext.Provider value={onAddComponent}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodeClick={(_, n) => (n.type === 'type' || n.type === 'chip') && onSelect(origin(n.id))}
        onNodeDoubleClick={(_, n) => (n.type === 'type' || n.type === 'chip') && onOpen(origin(n.id))}
        onPaneClick={() => onSelect(null)}
        onConnect={(c: Connection) => onConnect(origin(c.source), origin(c.target))}
        isValidConnection={(c) => origin(c.source) !== origin(c.target)}
        nodesDraggable={false}
        nodesConnectable
        // d3-zoom's dblclick handler stops propagation at the pane, so React's onNodeDoubleClick never fired.
        zoomOnDoubleClick={false}
        connectOnClick={false}
        fitView
        fitViewOptions={{ padding: 0.08 }}
        minZoom={0.1}
        proOptions={{ hideAttribution: true }}
      >
        <FitOnChange fitKey={fitKey} />
        <Background gap={24} size={1} />
        <Controls showInteractive={false} />
        <MiniMap pannable zoomable nodeColor={(n) => (n.type === 'type' || n.type === 'chip' ? roleVar((n.data as TypeData | ChipData).role) : 'transparent')} />
      </ReactFlow>
    </AddContext.Provider>
  );
}
