'use client';

import type { ArchitectureMap, MapNode } from '@slice-planner/core';
import { displayName } from '../lib/names';
import { roleVar } from '../lib/roles';

interface Props {
  map: ArchitectureMap;
  node: MapNode;
  onSelect: (id: string) => void;
  onClose: () => void;
}


export function Inspector({ map, node, onSelect, onClose }: Props) {
  const role = map.lanes.find((l) => l.kind === node.lane)?.role ?? 'other';
  const usedBy = map.edges.filter((e) => e.to === node.id && e.kind === 'uses').map((e) => e.from);
  const implementsIds = map.edges.filter((e) => e.from === node.id && e.kind === 'implements').map((e) => e.to);
  const implementedBy = map.edges.filter((e) => e.to === node.id && e.kind === 'implements').map((e) => e.from);
  const inheritsFrom = map.edges.filter((e) => e.from === node.id && e.kind === 'inherits').map((e) => e.to);
  const inheritedBy = map.edges.filter((e) => e.to === node.id && e.kind === 'inherits').map((e) => e.from);
  const known = new Set(map.nodes.map((n) => n.id));

  const links = (ids: string[]) =>
    ids.length === 0 ? (
      <p className="empty">None</p>
    ) : (
      <ul>
        {ids.map((id) => (
          <li key={id}>
            {known.has(id) ? <button className="link" onClick={() => onSelect(id)}>{displayName(id)}</button> : displayName(id)}
          </li>
        ))}
      </ul>
    );

  return (
    <aside className="inspector" aria-label="Type details">
      <button className="close" onClick={onClose} aria-label="Close details">×</button>
      <h3>{displayName(node.name)}</h3>
      <div className="sub">
        <span className="badge" style={{ ['--badge' as string]: roleVar(role) }}>{node.kind ?? 'Unassigned'}</span>
        <span>{node.typeKind}</span>
        <span>· {node.row}</span>
      </div>
      <div className="sub mono" style={{ marginTop: 6 }}>{node.file}</div>

      <section>
        <h4>Methods ({node.methods.length})</h4>
        {node.methods.length === 0 ? <p className="empty">None</p> : (
          <ul>
            {node.methods.map((m, i) => (
              <li key={`${m.name}-${i}`}>
                {m.name}({m.parameters.map((p) => `${p.type} ${p.name}`).join(', ')}): {m.returnType}
                {m.accessibility !== 'public' && <span className="tag">{m.accessibility}</span>}
                {m.bodyKind === 'notImplemented' && <span className="tag stub">not implemented</span>}
              </li>
            ))}
          </ul>
        )}
      </section>

      {node.properties.length > 0 && (
        <section>
          <h4>Properties ({node.properties.length})</h4>
          <ul>{node.properties.map((p) => <li key={p.name}>{p.type} {p.name}</li>)}</ul>
        </section>
      )}

      {inheritsFrom.length > 0 && <section><h4>Inherits from</h4>{links(inheritsFrom)}</section>}
      {inheritedBy.length > 0 && <section><h4>Inherited by</h4>{links(inheritedBy)}</section>}
      {implementsIds.length > 0 && <section><h4>Implements</h4>{links(implementsIds)}</section>}
      {implementedBy.length > 0 && <section><h4>Implemented by</h4>{links(implementedBy)}</section>}
      <section><h4>Uses</h4>{links(node.dependencies)}</section>
      <section><h4>Used by</h4>{links(usedBy)}</section>
    </aside>
  );
}
