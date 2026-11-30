'use client';

import { useState } from 'react';
import {
  addMethod, connect, deriveTargets, disconnect, plannedNodeId, removeComponent, removeMethod, renameComponent,
  renameSlice, setConnectionPayload, setProperties, setStatus, sliceSlug, updateMethod,
  type ArchitectureMap, type Conventions, type Plan, type PlanComponent,
} from '@keel/core';
import { activityFor, connectOptions, endpointLabel, isModelKind, statusLabel } from '../lib/planning';
import { roleVar } from '../lib/roles';
import type { PlanOp } from '../lib/usePlanning';
import { ActivityList, DraftInput, ErrorText, MethodEditor, NamedTypeList, StatusSelect } from './PlanFields';

interface Props {
  plan: Plan;
  slug: string;
  /** The selected planned component; null shows only the plan section. */
  component: PlanComponent | null;
  /** Where the selected planned component sits on the map (read-only). */
  column?: { column: string; reason: string } | null;
  map: ArchitectureMap;
  conventions: Conventions | null;
  run: (slug: string, op: PlanOp, opts?: { immediate?: boolean }) => string | null;
  /** Node ids to select: planned components use plannedNodeId, existing types their map id. */
  onSelect: (nodeId: string | null) => void;
  onRenamed: (newSlug: string) => void;
  onDelete: () => Promise<void>;
  onClose: () => void;
  /** The real type the selected component points at, when any: whether and how its method flows open. */
  flow?: { check: { ok: true } | { ok: false; reason: string }; open: () => void } | null;
}

export function PlanInspector({ plan, slug, component, column, map, conventions, run, onSelect, onRenamed, onDelete, onClose, flow }: Props) {
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [target, setTarget] = useState('');
  const act = (op: PlanOp, opts?: { immediate?: boolean }) => {
    const e = run(slug, op, opts);
    setError(e);
    return e;
  };

  const role = component ? map.lanes.find((l) => l.kind === component.kind)?.role ?? 'other' : 'other';
  const targets = component && conventions ? deriveTargets(component, conventions) : null;
  const title = component
    ? targets?.interfaceName ? `${targets.interfaceName} / ${component.name}` : component.name
    : `${plan.slice} plan`;
  const connections = component ? plan.connections.filter((k) => k.from === component.id || k.to === component.id) : [];
  const options = component ? connectOptions(plan, component.id, map) : [];
  const nodeIdOf = (id: string) => (plan.components.some((c) => c.id === id && c.origin === 'new') ? plannedNodeId(slug, id) : id);

  return (
    <aside className="inspector" aria-label={component ? 'Planned component' : 'Plan'}>
      <button className="close" onClick={onClose} aria-label="Close details">×</button>
      <h3>{title}</h3>
      <div className="sub">
        {component && <span className="badge" style={{ ['--badge' as string]: roleVar(role) }}>{component.kind}</span>}
        {component
          ? <span className={`tag status status-${component.status}`}>{component.status === 'done' && '✓ '}{statusLabel(component.status)}</span>
          : <span className="tag planned">planned</span>}
        <span>· {plan.slice}</span>
      </div>
      {component && column && <p className="column-line">Column: {map.columns.find((c) => c.id === column.column)?.label ?? column.column} — {column.reason}</p>}
      {component && flow && (
        <button
          type="button" className="btn small open-flow" disabled={!flow.check.ok} title={flow.check.ok ? undefined : flow.check.reason}
          onClick={flow.open}
        >Open flow</button>
      )}
      <ErrorText message={error} />

      {component && (
        <>
          <section>
            <h4>Component</h4>
            <DraftInput
              label="Class name" visibleLabel value={component.name} className="mono"
              onCommit={(name) => run(slug, (p, ctx) => renameComponent(p, component.id, name, ctx))}
            />
            <span className="field-label">Status</span>
            <StatusSelect
              label={`Status of ${component.name}`} value={component.status}
              onChange={(status) => run(slug, (p) => setStatus(p, { componentId: component.id, status, by: 'user', at: new Date() }))}
            />
          </section>

          <section>
            <h4>Targets</h4>
            {!conventions ? <p className="empty">Conventions not loaded</p>
              : !targets ? <p className="empty">No convention for the kind “{component.kind}”</p>
              : (
                <dl className="targets">
                  <dt>Class</dt><dd className="mono">{targets.className}<br /><span className="muted">{targets.file}</span></dd>
                  {targets.interfaceName && (
                    <><dt>Interface</dt><dd className="mono">{targets.interfaceName}<br /><span className="muted">{targets.interfaceFile}</span></dd></>
                  )}
                  <dt>Namespace</dt><dd className="mono">{targets.namespace || '—'}</dd>
                </dl>
              )}
          </section>

          <section>
            <h4>Methods ({component.methods.length})</h4>
            {component.methods.length === 0 && <p className="empty">None</p>}
            {component.methods.map((m) => (
              <MethodEditor
                key={m.id}
                method={m}
                onUpdate={(patch) => run(slug, (p, ctx) => updateMethod(p, component.id, m.id, patch, ctx))}
                onRemove={() => run(slug, (p, ctx) => removeMethod(p, component.id, m.id, ctx))}
                onStatus={(status) => run(slug, (p) => setStatus(p, { componentId: component.id, methodId: m.id, status, by: 'user', at: new Date() }))}
              />
            ))}
            <button type="button" className="btn small" onClick={() => act((p, ctx) => addMethod(p, component.id, ctx))}>
              + Add method
            </button>
          </section>

          {conventions && isModelKind(conventions, component.kind) && (
            <section>
              <h4>Properties ({component.properties.length})</h4>
              <NamedTypeList
                what="property" newName="NewProperty" items={component.properties}
                onChange={(props) => run(slug, (p, ctx) => setProperties(p, component.id, props, ctx))}
              />
            </section>
          )}

          <section>
            <h4>Connections ({connections.length})</h4>
            {connections.length === 0 && <p className="empty">None — drag from the dot on the node’s right edge, or add one below.</p>}
            <ul className="connections">
              {connections.map((k) => {
                const outgoing = k.from === component.id;
                const other = outgoing ? k.to : k.from;
                return (
                  <li key={k.id}>
                    <div className="conn-head">
                      <span aria-hidden>{outgoing ? '→' : '←'}</span>
                      <button className="link" onClick={() => onSelect(nodeIdOf(other))}>
                        {outgoing ? 'uses' : 'used by'} {endpointLabel(plan, other)}
                      </button>
                      <button
                        type="button" className="icon-btn" aria-label={`Remove connection to ${endpointLabel(plan, other)}`}
                        title="Remove connection" onClick={() => act((p, ctx) => disconnect(p, k.id, ctx))}
                      >×</button>
                    </div>
                    <DraftInput
                      label={`Payload type for ${endpointLabel(plan, other)}`} value={k.payload ?? ''} placeholder="payload type (optional)"
                      className="mono" onCommit={(v) => run(slug, (p, ctx) => setConnectionPayload(p, k.id, v, ctx))}
                    />
                  </li>
                );
              })}
            </ul>
            <form
              className="connect-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (!target) return;
                if (act((p, ctx) => connect(p, component.id, target, null, ctx)) === null) setTarget('');
              }}
            >
              <select aria-label="Connect to" className="field" value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="">Connect to…</option>
                <optgroup label="This plan">
                  {options.filter((o) => o.group === 'plan').map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                </optgroup>
                <optgroup label="Existing types">
                  {options.filter((o) => o.group === 'existing').map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                </optgroup>
              </select>
              <button type="submit" className="btn small" disabled={!target}>Connect</button>
            </form>
          </section>

          <section>
            <h4>Activity</h4>
            <ActivityList
              entries={activityFor(plan, component.id)}
              methodName={(id) => component.methods.find((m) => m.id === id)?.name ?? id}
            />
          </section>

          <section>
            <button
              type="button" className="btn small danger"
              onClick={() => {
                if (act((p, ctx) => removeComponent(p, component.id, ctx), { immediate: true }) === null) onSelect(null);
              }}
            >Remove {component.name}</button>
          </section>
        </>
      )}

      <section className="plan-section">
        <h4>Plan</h4>
        <DraftInput
          label="Slice name" visibleLabel commitOn="blur" value={plan.slice} className="mono"
          onCommit={(slice) => {
            const e = run(slug, (p, ctx) => renameSlice(p, slice, ctx));
            if (e === null) onRenamed(sliceSlug(slice));
            return e;
          }}
        />
        <p className="hint">Saved as <code>.keel/plans/{slug}.json</code>. Press Enter to rename.</p>
        {!component && plan.components.length === 0 && (
          <p className="hint">This plan has no components yet: use the + buttons in its row to add one.</p>
        )}
        {!confirmDelete ? (
          <button type="button" className="btn small danger" onClick={() => setConfirmDelete(true)}>Delete plan…</button>
        ) : (
          <div className="confirm" role="alertdialog" aria-labelledby={`del-${slug}`}>
            <p id={`del-${slug}`}>Delete the {plan.slice} plan? This removes <code>.keel/plans/{slug}.json</code>; source code is untouched.</p>
            <button type="button" className="btn small danger" onClick={() => void onDelete()} autoFocus>Delete</button>
            <button type="button" className="btn small" onClick={() => setConfirmDelete(false)}>Cancel</button>
          </div>
        )}
      </section>
    </aside>
  );
}
