'use client';

import { useState } from 'react';
import {
  planMethodOnExisting, removeComponent, removeMethod, setStatus, sliceSlug, updateMethod,
  type ArchitectureMap, type MapEndpoint, type MapState, type Plan, type PlanningMap, type PlanningNode,
} from '@keel/core';
import { setColumn } from '../lib/api';
import { displayName } from '../lib/names';
import { activityFor, plannedOnExisting } from '../lib/planning';
import { columnOverride, roleVar } from '../lib/roles';
import { violationsOf } from '../lib/violations';
import type { PlanOp } from '../lib/usePlanning';
import { ActivityList, ErrorText, MethodEditor, StatusSelect } from './PlanFields';

interface Props {
  /** The map as shown (plans merged in). */
  map: PlanningMap;
  node: PlanningNode;
  /** The interfaces this class implements, hidden from the map and folded into its card. */
  ifaces: PlanningNode[];
  onSelect: (id: string) => void;
  onClose: () => void;
  /** Hands a fresh map state (from moving a type) to the page. */
  onMapState: (state: MapState) => void;
  onReanalyze: () => void;
  /** Whether this type's method flows can be opened (lib/flow canOpenFlow). */
  flow: { ok: true } | { ok: false; reason: string };
  /** Opens the method flows, focused on `signature` when given. */
  onOpenFlow: (signature?: string) => void;
  /** The HTTP endpoints this type serves (a controller); empty otherwise. */
  routes: MapEndpoint[];
  onOpenEndpoint: (id: string) => void;
  planning: {
    /** The analyzed map, which edit ops resolve types against. */
    map: ArchitectureMap;
    plans: Plan[];
    /** Plan that "Plan new method" adds to; null when none is selected. */
    planSlug: string | null;
    run: (slug: string, op: PlanOp, opts?: { immediate?: boolean }) => string | null;
  };
}

export function Inspector({ map, node, ifaces, onSelect, onClose, onMapState, onReanalyze, flow, onOpenFlow, routes, onOpenEndpoint, planning }: Props) {
  const [error, setError] = useState<string | null>(null);
  const [columnError, setColumnError] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const move = async (column: string | null) => {
    setMoving(true);
    try {
      onMapState(await setColumn(node.id, column));
      setColumnError(null);
    } catch (e) {
      setColumnError(e instanceof Error ? e.message : String(e));
    } finally {
      setMoving(false);
    }
  };
  const planned = plannedOnExisting(planning.map, planning.plans, node.id);
  const targetPlan = planning.plans.find((p) => sliceSlug(p.slice) === planning.planSlug) ?? null;
  const act = (slug: string, op: PlanOp, opts?: { immediate?: boolean }) => setError(planning.run(slug, op, opts));
  const role = map.lanes.find((l) => l.kind === node.lane)?.role ?? 'other';
  // The class stands for its hidden interfaces: callers usually depend on an interface, so count their uses too.
  const usedBy = [...new Set(map.edges.filter((e) => (e.to === node.id || ifaces.some((i) => i.id === e.to)) && e.kind === 'uses').map((e) => e.from))];
  const implementsIds = map.edges.filter((e) => e.from === node.id && e.kind === 'implements').map((e) => e.to);
  const implementedBy = map.edges.filter((e) => e.to === node.id && e.kind === 'implements').map((e) => e.from);
  const inheritsFrom = map.edges.filter((e) => e.from === node.id && e.kind === 'inherits').map((e) => e.to);
  const inheritedBy = map.edges.filter((e) => e.to === node.id && e.kind === 'inherits').map((e) => e.from);
  const sendsTo = map.edges.filter((e) => e.from === node.id && e.kind === 'dispatches').map((e) => e.to);
  const sentFrom = map.edges.filter((e) => e.to === node.id && e.kind === 'dispatches').map((e) => e.from);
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

  const override = columnOverride(node);
  const columnLabel = (id: string) => map.columns.find((c) => c.id === id)?.label ?? id;
  // The class stands for its hidden interfaces: show the violations of both.
  const violations = [...new Set([...violationsOf(map, node.id), ...ifaces.flatMap((i) => violationsOf(map, i.id))])];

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
      <button
        type="button" className="btn small open-flow" disabled={!flow.ok} title={flow.ok ? undefined : flow.reason}
        onClick={() => onOpenFlow()}
      >Open flow</button>
      <p className="column-line">Column: {columnLabel(node.column)} — {node.columnReason}</p>
      <div className="column-controls">
        <label>
          Move to{' '}
          <select
            value={node.column} disabled={moving} aria-label="Move to column"
            onChange={(e) => void move(e.target.value)}
          >
            {map.columns.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </label>
        {override.kind === 'id' && (
          <button type="button" className="btn small" disabled={moving} onClick={() => void move(null)}>Reset to computed</button>
        )}
      </div>
      {override.kind === 'name' && (
        <p className="hint">
          Set by the name key "{override.key}" in .keel/conventions.json; edit that file to change it for every type of that name.
        </p>
      )}
      <ErrorText message={columnError} />
      {columnError?.includes('Re-analyze once') && (
        <button type="button" className="btn small" onClick={onReanalyze}>Re-analyze</button>
      )}
      {violations.length > 0 && (
        <section aria-label="Violations" className="violations-section">
          <h4>Violations ({violations.length})</h4>
          <ul>{violations.map((v, i) => <li key={`${v.from}>${v.to}>${v.edgeKind}>${i}`}>{v.message}</li>)}</ul>
        </section>
      )}
      {node.missing && (
        <p className="warning-note" role="note">
          ⚠ Missing: this type is no longer in the analyzed code. The plan keeps the reference until you remove it.
        </p>
      )}

      {routes.length > 0 && (
        <section aria-label="Routes">
          <h4>Routes</h4>
          <ul>
            {routes.map((r) => (
              <li key={r.id}>
                <button type="button" className="link" title="Open this endpoint’s flow" onClick={() => onOpenEndpoint(r.id)}>
                  {r.httpMethod} {r.route}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-label="Planned methods">
        <h4>Planned methods ({planned.reduce((n, x) => n + x.component.methods.length, 0)})</h4>
        <button
          type="button" className="btn small" disabled={!targetPlan || node.missing}
          aria-describedby={!targetPlan ? `plan-hint-${node.id}` : undefined}
          onClick={() => targetPlan && act(sliceSlug(targetPlan.slice), (p, ctx) => planMethodOnExisting(p, node.id, ctx), { immediate: true })}
        >+ Plan new method{targetPlan ? ` in ${targetPlan.slice}` : ''}</button>
        {!targetPlan && <p className="hint" id={`plan-hint-${node.id}`}>Select a plan in the header to plan methods here.</p>}
        <ErrorText message={error} />
        {planned.map(({ plan, slug, component }) => (
          <div key={slug} className="planned-group">
            <div className="planned-head">
              <span className="tag planned">{plan.slice}</span>
              <button
                type="button" className="btn small danger"
                onClick={() => act(slug, (p, ctx) => removeComponent(p, component.id, ctx), { immediate: true })}
              >Remove from {plan.slice}</button>
            </div>
            <StatusSelect
              label={`Status of ${displayName(node.name)} in ${plan.slice}`} value={component.status}
              onChange={(status) => planning.run(slug, (p) => setStatus(p, { componentId: component.id, status, by: 'user', at: new Date() }))}
            />
            {component.methods.length === 0 && <p className="empty">Referenced by the plan, no methods planned</p>}
            {component.methods.map((m) => (
              <MethodEditor
                key={m.id}
                method={m}
                onUpdate={(patch) => planning.run(slug, (p, ctx) => updateMethod(p, component.id, m.id, patch, ctx))}
                onRemove={() => planning.run(slug, (p, ctx) => removeMethod(p, component.id, m.id, ctx))}
                onStatus={(status) => planning.run(slug, (p) => setStatus(p, { componentId: component.id, methodId: m.id, status, by: 'user', at: new Date() }))}
              />
            ))}
            <h4>Activity</h4>
            <ActivityList
              entries={activityFor(plan, component.id)}
              methodName={(id) => component.methods.find((m) => m.id === id)?.name ?? id}
            />
          </div>
        ))}
      </section>

      <section>
        <h4>Methods ({node.methods.length})</h4>
        {node.methods.length === 0 ? <p className="empty">None</p> : (
          <ul>
            {node.methods.map((m, i) => (
              <li key={`${m.name}-${i}`}>
                {flow.ok && m.hasFlow
                  ? <button type="button" className="link" title="Open this method's flow" onClick={() => onOpenFlow(m.signature)}>{m.name}</button>
                  : m.name}({m.parameters.map((p) => `${p.type} ${p.name}`).join(', ')}): {m.returnType}
                {m.accessibility !== 'public' && <span className="tag">{m.accessibility}</span>}
                {m.bodyKind === 'notImplemented' && <span className="tag stub">not implemented</span>}
              </li>
            ))}
          </ul>
        )}
      </section>

      {ifaces.map((iface) => (
        <section key={iface.id} aria-label={`Interface ${displayName(iface.name)}`}>
          <h4>Interface {displayName(iface.name)} ({iface.methods.length})</h4>
          <p className="muted">{iface.file}</p>
          {iface.methods.length === 0 ? <p className="empty">None</p> : (
            <ul>
              {iface.methods.map((m, i) => (
                <li key={`${m.name}-${i}`}>{m.name}({m.parameters.map((p) => `${p.type} ${p.name}`).join(', ')}): {m.returnType}</li>
              ))}
            </ul>
          )}
        </section>
      ))}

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
      {sendsTo.length > 0 && <section><h4>Sends to handlers</h4>{links(sendsTo)}</section>}
      {sentFrom.length > 0 && <section><h4>Handles messages from</h4>{links(sentFrom)}</section>}
    </aside>
  );
}
