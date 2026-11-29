'use client';

import {
  Background, Controls, Handle, MiniMap, Position, ReactFlow,
  type Edge, type Node, type NodeProps,
} from '@xyflow/react';
import { memo, useMemo } from 'react';
import type { ArchitectureMap, MapNode } from '@slice-planner/core';
import { HEADER_H, LANE_W, layoutMap, NODE_H, NODE_W, UNASSIGNED } from '../lib/layout';
import { displayName } from '../lib/names';
import { ROLE_LABEL, roleVar } from '../lib/roles';

type TypeData = { node: MapNode; role: string };
type BandData = { name: string; width: number; height: number; alt: boolean };
type ColumnData = { name: string; role: string };

const TypeNode = memo(function TypeNode({ data }: NodeProps<Node<TypeData>>) {
  const { node, role } = data;
  const stubs = node.methods.filter((m) => m.bodyKind === 'notImplemented').length;
  // Selection/dimming come from the wrapper's className so this stays memoized on clicks.
  const cls = node.typeKind === 'interface' ? 'type-node interface' : 'type-node';
  return (
    <div className={cls} style={{ ['--node-color' as string]: roleVar(role) }} title={node.id}>
      <Handle type="target" position={Position.Left} />
      <div className="name">{displayName(node.name)}</div>
      <div className="meta">
        <span>{node.typeKind}</span>
        <span>{node.methods.length} methods</span>
        {stubs > 0 && <span className="stub">{stubs} TODO</span>}
      </div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
});

function BandNode({ data }: NodeProps<Node<BandData>>) {
  return (
    <div className="band-node" style={{ width: data.width, height: data.height, background: data.alt ? 'var(--band-alt)' : 'var(--band)' }}>
      <span className="label">{data.name}</span>
    </div>
  );
}

function ColumnNode({ data }: NodeProps<Node<ColumnData>>) {
  return (
    <div className="column-node" style={{ width: LANE_W, height: HEADER_H, ['--col-color' as string]: roleVar(data.role) }}>
      <span className="kind">{data.name}</span>
      <span className="role">{ROLE_LABEL[data.role] ?? data.role}</span>
    </div>
  );
}

const nodeTypes = { type: TypeNode, band: BandNode, column: ColumnNode };

interface Props {
  map: ArchitectureMap;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}

export function MapView({ map, selectedId, onSelect }: Props) {
  const layout = useMemo(() => layoutMap(map), [map]);

  // Built once per map; selection only swaps classNames below, so node data stays referentially stable.
  const baseNodes = useMemo(() => {
    const roleOf = new Map(map.lanes.map((l) => [l.kind, l.role]));
    const byId = new Map(map.nodes.map((n) => [n.id, n]));
    const width = layout.columns.length * LANE_W;
    const background: Node[] = [
      ...layout.rows.map((r, i) => ({
        id: `band:${r.name}`, type: 'band', position: { x: 0, y: r.y },
        data: { name: r.name, width, height: r.height, alt: i % 2 === 1 },
        selectable: false, draggable: false, focusable: false, zIndex: -2,
      })),
      ...layout.columns.map((c) => ({
        id: `col:${c.name}`, type: 'column', position: { x: c.x, y: 0 },
        data: { name: c.name === UNASSIGNED ? UNASSIGNED : c.name, role: c.role },
        selectable: false, draggable: false, focusable: false, zIndex: -1,
      })),
    ];
    const typeNodes: Node[] = layout.nodes.map((p) => {
      const node = byId.get(p.id)!;
      return {
        id: p.id, type: 'type', position: { x: p.x, y: p.y },
        data: { node, role: node.lane ? (roleOf.get(node.lane) ?? 'other') : 'other' },
        width: NODE_W, height: NODE_H, draggable: false,
      };
    });
    return [...background, ...typeNodes];
  }, [map, layout]);

  const { nodes, edges } = useMemo(() => {
    const neighbours = new Set<string>();
    if (selectedId) {
      neighbours.add(selectedId);
      for (const e of map.edges) {
        if (e.from === selectedId) neighbours.add(e.to);
        if (e.to === selectedId) neighbours.add(e.from);
      }
    }
    const nodes = selectedId === null ? baseNodes : baseNodes.map((n) =>
      n.type !== 'type' ? n
      : n.id === selectedId ? { ...n, className: 'is-selected' }
      : neighbours.has(n.id) ? n
      : { ...n, className: 'is-dimmed' });

    const edges: Edge[] = map.edges.map((e) => {
      const active = selectedId !== null && (e.from === selectedId || e.to === selectedId);
      return {
        id: `${e.from}>${e.to}>${e.kind}`,
        source: e.from,
        target: e.to,
        type: 'smoothstep',
        animated: active,
        style: {
          strokeDasharray: e.kind === 'implements' ? '5 4' : e.kind === 'inherits' ? '2 3' : undefined,
          stroke: active ? 'var(--accent)' : 'var(--muted)',
          strokeWidth: active ? 2 : 1,
          opacity: selectedId === null ? 0.45 : active ? 1 : 0.08,
        },
      };
    });
    return { nodes, edges };
  }, [map, baseNodes, selectedId]);

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      onNodeClick={(_, n) => n.type === 'type' && onSelect(n.id)}
      onPaneClick={() => onSelect(null)}
      nodesDraggable={false}
      nodesConnectable={false}
      fitView
      fitViewOptions={{ padding: 0.08 }}
      minZoom={0.1}
      proOptions={{ hideAttribution: true }}
    >
      <Background gap={24} size={1} />
      <Controls showInteractive={false} />
      <MiniMap pannable zoomable nodeColor={(n) => (n.type === 'type' ? roleVar((n.data as TypeData).role) : 'transparent')} />
    </ReactFlow>
  );
}
