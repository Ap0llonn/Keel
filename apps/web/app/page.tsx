'use client';

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  addComponent, connect, plannedNodeId, sliceSlug, type ArchitectureMap, type MapState, type Plan, type PlanningNode,
  type TypeFlows,
} from '@keel/core';
import { ConflictDialog } from '../components/ConflictDialog';
import { EndpointView } from '../components/EndpointView';
import { FlowView, type SelectedStep } from '../components/FlowView';
import { Header } from '../components/Header';
import { Inspector } from '../components/Inspector';
import { MapView } from '../components/MapView';
import { NewSliceDialog } from '../components/NewSliceDialog';
import { PlanInspector } from '../components/PlanInspector';
import { StepInspector } from '../components/StepInspector';
import { ViolationsPanel } from '../components/ViolationsPanel';
import { fetchFlow, fetchMap, requestAnalyze } from '../lib/api';
import { modalOpen } from '../lib/dialog';
import { expandEndpoint } from '../lib/endpoint';
import { cachedFlows, endpointPairs, escapeAction, routesOf } from '../lib/endpointView';
import { canOpenFlow, drillReducer, needsFetch, storeFlow, trailLabel, type DrillFrame, type FlowCache } from '../lib/flow';
import { pairInterfaces } from '../lib/pairs';
import { replicateShared } from '../lib/shared';
import { connectTarget, inspectedPlanComponent, saveIndicator } from '../lib/planning';
import { planningBlockedReason } from '../lib/profile';
import { usePlanning } from '../lib/usePlanning';
import { usePlans } from '../lib/usePlans';

const POLL_MS = 1000;

/** The open endpoint view: chooser picks and folded calls are keyed by row id and live as long as the view. */
type EndpointViewState = { id: string; choices: Record<string, string>; folded: ReadonlySet<string> };

const openFlowCheck = (node: PlanningNode) => canOpenFlow(node, node.planned !== null, node.typeKind === 'interface');

export default function Page() {
  const [state, setState] = useState<MapState | null>(null);
  const [connError, setConnError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [warningsOpen, setWarningsOpen] = useState(false);
  const [violationsOpen, setViolationsOpen] = useState(false);
  const closeViolations = useCallback(() => setViolationsOpen(false), []);
  const [newSliceOpen, setNewSliceOpen] = useState(false);
  /** Shows the plan section alone (plan picked in the header, or an empty plan). */
  const [planPanel, setPlanPanel] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const requested = useRef(false);

  const refresh = useCallback(async () => {
    try {
      const s = await fetchMap();
      setConnError(null);
      if (s.status === 'empty' && !requested.current) {
        requested.current = true; // first launch: analyze automatically
        setState(await requestAnalyze());
        return;
      }
      setState(s);
    } catch (e) {
      setConnError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  const analyze = useCallback(async () => {
    try {
      setState(await requestAnalyze());
    } catch (e) {
      setConnError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    if (state?.status !== 'analyzing' && state !== null && !connError) return;
    const t = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(t);
  }, [state, connError, refresh]);

  const map: ArchitectureMap | null = state && 'map' in state ? state.map : null;
  const analyzing = state?.status === 'analyzing';
  const session = usePlans();
  const planning = usePlanning(map, session);
  const { shownMap, planSlug } = planning;
  // Interfaces with an implementing class are hidden and folded into their classes; selecting a single-implementation one inspects its class.
  const paired = useMemo(() => (shownMap ? pairInterfaces(shownMap) : null), [shownMap]);
  // Types no slice owns are drawn inside every slice that calls them, so links stay in their row.
  const shared = useMemo(() => (paired ? replicateShared(paired.map) : null), [paired]);
  const selected = shownMap && selectedId ? shownMap.nodes.find((n) => n.id === selectedId) ?? null : null;

  // A re-analysis, a removed component or focus mode can hide the selected node; drop the stale
  // selection so nothing stays dimmed.
  useEffect(() => {
    if (shownMap && selectedId && !shownMap.nodes.some((n) => n.id === selectedId)) setSelectedId(null);
  }, [shownMap, selectedId]);

  // Method-flow drill-in: a non-empty stack replaces the map canvas; the map selection is kept underneath.
  const [drill, dispatch] = useReducer(drillReducer, []);
  const [flows, setFlows] = useState<FlowCache>({});
  const [step, setStep] = useState<SelectedStep | null>(null);
  const frame = drill.length > 0 ? drill[drill.length - 1]! : null;
  // Cached flows stay shown while a newer analysis's copy is fetched (map polls hand a fresh object every second,
  // but generatedAt only changes once an analysis completes).
  const frameFlows = frame ? flows[frame.typeId]?.data : undefined;
  const gen = map?.generatedAt ?? '';
  const genRef = useRef(gen);
  genRef.current = gen;
  /** Fetches a type's flows once per analysis; the result is dropped if a newer analysis landed meanwhile. */
  const inFlight = useRef(new Set<string>());
  const ensureFlow = useCallback((typeId: string) => {
    const fetchedGen = genRef.current;
    const key = `${fetchedGen}|${typeId}`;
    if (inFlight.current.has(key)) return;
    inFlight.current.add(key);
    const land = (data: TypeFlows | { error: string }) => {
      inFlight.current.delete(key);
      setFlows((c) => storeFlow(c, typeId, { gen: fetchedGen, data }, genRef.current));
    };
    fetchFlow(typeId).then(land, (e: unknown) => land({ error: e instanceof Error ? e.message : String(e) }));
  }, []);

  // End-to-end endpoint view: the drill-in opens on top of it.
  const [endpointView, setEndpointView] = useState<EndpointViewState | null>(null);
  const endpoints = map?.endpoints ?? [];
  const endpoint = endpointView ? endpoints.find((e) => e.id === endpointView.id) ?? null : null;
  // A re-analysis that removes the endpoint closes the view.
  useEffect(() => {
    if (map && endpointView && !endpoint) setEndpointView(null);
  }, [map, endpointView, endpoint]);
  // Independent of planning focus: everything the endpoint runs is unfolded.
  const fullPaired = useMemo(() => (map ? endpointPairs(map) : null), [map]);
  const expansion = useMemo(
    () => (endpoint && endpointView && fullPaired
      ? expandEndpoint({ typeId: endpoint.typeId, signature: endpoint.signature }, {
        flowsOf: cachedFlows(flows, gen), map: fullPaired.map, classOf: fullPaired.classOf,
        choices: endpointView.choices, folded: endpointView.folded,
      })
      : null),
    [endpoint, endpointView, fullPaired, flows, gen],
  );
  /** What steps resolve against in the current view: the full map in the endpoint view, the drawn map in the drill-in. */
  const stepPairs = endpoint && !frame ? fullPaired : paired;
  const rootEntry = endpoint ? flows[endpoint.typeId] : undefined;
  const rootError = rootEntry && rootEntry.gen === gen && 'error' in rootEntry.data ? rootEntry.data.error : null;

  const wanted = useMemo(() => [...(frame ? [frame.typeId] : []), ...(expansion?.missing ?? [])], [frame, expansion]);
  useEffect(() => {
    for (const typeId of wanted) if (needsFetch(flows, typeId, gen)) ensureFlow(typeId);
  }, [wanted, flows, gen, ensureFlow]);
  useEffect(() => { setStep(null); }, [drill, endpointView?.id]);

  const endpointOpen = endpoint !== null;
  useEffect(() => {
    if (drill.length === 0 && !endpointOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest('input, textarea, select, dialog')) return;
      if (modalOpen(document)) return;
      const action = escapeAction(drill.length, endpointOpen);
      if (action === 'back') dispatch({ type: 'back' });
      else if (action === 'close-endpoint') setEndpointView(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drill.length, endpointOpen]);

  const openEndpoint = (id: string) => {
    dispatch({ type: 'close' });
    setEndpointView({ id, choices: {}, folded: new Set() });
  };
  const closeFlows = () => {
    dispatch({ type: 'close' });
    setEndpointView(null);
  };
  const toggleFold = (rowId: string) => setEndpointView((v) => {
    if (!v) return v;
    const folded = new Set(v.folded);
    if (!folded.delete(rowId)) folded.add(rowId);
    return { ...v, folded };
  });
  const choose = (rowId: string, typeId: string) =>
    setEndpointView((v) => (v ? { ...v, choices: { ...v.choices, [rowId]: typeId } } : v));
  /** A method flow or an endpoint fills the canvas. */
  const inFlow = frame !== null || endpoint !== null;

  const openFlow = (frame: DrillFrame) => dispatch({ type: 'open', frame });
  /** Opens a map card's flows (double-click or the inspector), when it has any. */
  const openType = (id: string, signature?: string) => {
    const node = paired?.map.nodes.find((n) => n.id === id);
    if (node && openFlowCheck(node).ok) openFlow(signature ? { typeId: id, signature } : { typeId: id });
  };

  const select = (picked: string | null) => {
    const id = picked && paired ? (paired.classOf.get(picked) ?? picked) : picked;
    setSelectedId(id);
    setPlanPanel(false);
    const found = id ? shownMap?.nodes.find((n) => n.id === id) : undefined;
    const slug = found && inspectedPlanComponent(found)?.slug;
    if (slug) planning.setPlanSlug(slug);
  };

  /** Selects a plan: its first component, or the plan section when it has none. */
  const selectPlan = (slug: string | null, plan: Plan | undefined = slug ? session.entries[slug]?.plan : undefined) => {
    planning.setPlanSlug(slug);
    const first = plan?.components.find((c) => c.origin === 'new');
    setSelectedId(slug && first ? plannedNodeId(slug, first.id) : null);
    setPlanPanel(slug !== null && !first);
  };

  const addToRow = (slug: string, kind: string) => {
    let added: string | null = null;
    const err = planning.run(slug, (p, ctx) => {
      const next = addComponent(p, kind, ctx);
      added = next.components[next.components.length - 1]!.id;
      return next;
    }, { immediate: true });
    setMapError(err);
    planning.setPlanSlug(slug);
    if (added) select(plannedNodeId(slug, added));
  };

  const connectNodes = (sourceId: string, targetId: string) => {
    const source = shownMap?.nodes.find((n) => n.id === sourceId)?.planned;
    if (!source) return setMapError('Connections start from a planned component.');
    const target = connectTarget(shownMap?.nodes.find((n) => n.id === targetId), source.slug);
    if ('error' in target) return setMapError(target.error);
    setMapError(planning.run(source.slug, (p, ctx) => connect(p, source.componentId, target.id, null, ctx)));
  };

  const renamed = (oldSlug: string, newSlug: string) => {
    planning.setPlanSlug(newSlug);
    const prefix = plannedNodeId(oldSlug, '');
    setSelectedId((id) => (id?.startsWith(prefix) ? plannedNodeId(newSlug, id.slice(prefix.length)) : id));
  };

  // On failure the plan stays and session.error says why (shown in the problems banner).
  const deletePlan = async (slug: string) => {
    await session.remove(slug);
    setSelectedId((id) => (id?.startsWith(plannedNodeId(slug, '')) ? null : id));
    setPlanPanel(false);
  };

  const conflict = Object.entries(session.entries).find(([, e]) => e.status === 'conflict');
  const warnings = [
    ...(map?.diagnostics ?? []),
    ...session.fileErrors.map((f) => `Plan file ${f.file}: ${f.message}`),
  ];
  const planEntry = planSlug ? session.entries[planSlug] : undefined;
  const selectedPlanned = selected ? inspectedPlanComponent(selected) : null;
  const plannedEntry = selectedPlanned ? session.entries[selectedPlanned.slug] : undefined;
  const plannedComponent = plannedEntry?.plan.components.find((c) => c.id === selectedPlanned?.componentId) ?? null;
  const problems = [session.error && `Plans: ${session.error}`, planning.conventionsError && `Conventions: ${planning.conventionsError}`, mapError]
    .filter((x): x is string => Boolean(x));

  return (
    <div className="app">
      <Header
        map={map}
        analyzing={analyzing}
        onAnalyze={analyze}
        warningCount={warnings.length}
        warningsOpen={warningsOpen}
        onToggleWarnings={() => setWarningsOpen((o) => !o)}
        violationsOpen={violationsOpen && (map?.violations.length ?? 0) > 0}
        onToggleViolations={() => setViolationsOpen((o) => !o)}
        onOpenEndpoint={openEndpoint}
        planning={{
          plans: planning.plans,
          planSlug,
          onSelectPlan: (slug) => selectPlan(slug),
          newSliceBlocked: planning.conventions ? planningBlockedReason(planning.conventions)
            : planning.conventionsError ?? 'No conventions yet: run an analysis first.',
          onNewSlice: () => setNewSliceOpen(true),
          focused: planning.focused,
          onToggleFocus: () => planning.setFocused(!planning.focused),
          save: saveIndicator(session.entries),
          saveError: session.error,
        }}
      />
      <div className="main">
        <div className="canvas">
          {connError && !map && (
            <div className="center"><div className="status-card">
              <h2>Can’t reach the Keel server</h2>
              <p>Is <code>keel</code> still running in your terminal? Retrying…</p>
              <pre>{connError}</pre>
            </div></div>
          )}
          {!connError && !map && (state === null || analyzing || state.status === 'empty') && (
            <div className="center"><div className="status-card">
              <div className="spinner" />
              <h2>Analyzing your solution…</h2>
              <p>Loading projects with Roslyn. The first run can take a minute.</p>
            </div></div>
          )}
          {state?.status === 'error' && !map && (
            <div className="center"><div className="status-card">
              <h2>Analysis failed</h2>
              <pre>{state.message}</pre>
              <button className="btn primary" onClick={analyze}>Retry</button>
            </div></div>
          )}
          {map && shownMap && inFlow && (
            <div className="drill">
              <nav className="trail" aria-label="Flow trail">
                <button type="button" className="link" onClick={closeFlows}>Map</button>
                {endpoint && (
                  <span>
                    <span className="sep" aria-hidden>›</span>
                    {frame
                      ? <button type="button" className="link" onClick={() => dispatch({ type: 'close' })}>{endpoint.id}</button>
                      : <span aria-current="page">{endpoint.id}</span>}
                  </span>
                )}
                {drill.map((f, i) => (
                  <span key={i}>
                    <span className="sep" aria-hidden>›</span>
                    {i === drill.length - 1
                      ? <span aria-current="page">{trailLabel(f)}</span>
                      : <button type="button" className="link" onClick={() => dispatch({ type: 'to', index: i })}>{trailLabel(f)}</button>}
                  </span>
                ))}
                <span className="hint">Esc goes back</span>
              </nav>
              <div className="drill-canvas">
                {endpoint && endpointView && expansion && fullPaired && (
                  <EndpointView
                    endpoint={endpoint} rows={expansion.rows} empty={expansion.empty} loading={expansion.loading} error={rootError}
                    map={fullPaired.map} classOf={fullPaired.classOf} selectedId={frame ? null : step?.id ?? null}
                    onSelect={setStep} onToggleFold={toggleFold} onChoose={choose} onOpen={openFlow}
                  />
                )}
                {frame && (
                  <div className="drill-layer">
                    {!frameFlows && <div className="center"><div className="spinner" /></div>}
                    {frameFlows && 'error' in frameFlows && (
                      <div className="center"><div className="status-card">
                        <h2>Can’t load this type’s flows</h2>
                        <pre>{frameFlows.error}</pre>
                      </div></div>
                    )}
                    {frameFlows && !('error' in frameFlows) && (
                      <FlowView
                        key={drill.length} flows={frameFlows} focus={frame.signature} map={paired!.map} classOf={paired!.classOf}
                        selectedId={step?.id ?? null} onSelectStep={setStep} onOpen={openFlow}
                      />
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
          {map && shownMap && (
            <>
              {!inFlow && (
                <MapView
                  map={shared!.map} originOf={shared!.originOf} rowsOf={shared!.rowsOf}
                  interfacesOf={paired!.interfacesOf} selectedId={selectedId} onSelect={select}
                  onAddComponent={addToRow} onConnect={connectNodes} onOpen={(id) => openType(id)}
                  fitKey={planning.focused ? `focus:${planSlug}` : 'all'}
                />
              )}
              {analyzing && <div className="banner"><div className="spinner" /> Re-analyzing…</div>}
              {state?.status === 'error' && (
                <div className="banner error">
                  Analysis failed: {state.message.split('\n')[0]}
                  <button className="btn" onClick={analyze}>Retry</button>
                </div>
              )}
              {problems.length > 0 && (
                <div className="banner error problems" role="alert">
                  <ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul>
                  {mapError && <button className="btn small" onClick={() => setMapError(null)}>Dismiss</button>}
                </div>
              )}
              {warningsOpen && warnings.length > 0 && (
                <div className="warnings" role="dialog" aria-label="Warnings">
                  <ul>{warnings.map((d, i) => <li key={i}>{d}</li>)}</ul>
                </div>
              )}
              {!inFlow && violationsOpen && map.violations.length > 0 && (
                <ViolationsPanel violations={map.violations} onSelect={select} onClose={closeViolations} />
              )}
            </>
          )}
        </div>
        {inFlow && step && stepPairs && (
          <StepInspector
            key={step.id} selected={step} map={stepPairs.map} classOf={stepPairs.classOf} onOpen={openFlow} onClose={() => setStep(null)}
          />
        )}
        {!inFlow && map && shownMap && selected && !selectedPlanned && (
          <Inspector
            key={selected.id} map={shownMap} node={selected} ifaces={paired?.interfacesOf.get(selected.id) ?? []} onSelect={select} onClose={() => setSelectedId(null)}
            onMapState={setState} onReanalyze={analyze}
            flow={openFlowCheck(selected)} onOpenFlow={(signature) => openType(selected.id, signature)}
            routes={routesOf(endpoints, selected.id)} onOpenEndpoint={openEndpoint}
            planning={{ map, plans: planning.plans, planSlug, run: planning.run }}
          />
        )}
        {!inFlow && map && selectedPlanned && plannedEntry && (
          <PlanInspector
            key={`${selectedPlanned.slug}:${selectedPlanned.componentId}`}
            plan={plannedEntry.plan} slug={selectedPlanned.slug} component={plannedComponent} map={map}
            column={selected ? { column: selected.column, reason: selected.columnReason } : null}
            conventions={planning.conventions} run={planning.run} onSelect={select}
            onRenamed={(next) => renamed(selectedPlanned.slug, next)}
            onDelete={() => deletePlan(selectedPlanned.slug)} onClose={() => setSelectedId(null)}
            flow={selected && selected.planned === null ? { check: openFlowCheck(selected), open: () => openType(selected.id) } : null}
          />
        )}
        {!inFlow && map && !selected && planPanel && planSlug && planEntry && (
          <PlanInspector
            key={`plan:${planSlug}`}
            plan={planEntry.plan} slug={planSlug} component={null} map={map}
            conventions={planning.conventions} run={planning.run} onSelect={select}
            onRenamed={(next) => renamed(planSlug, next)}
            onDelete={() => deletePlan(planSlug)} onClose={() => setPlanPanel(false)}
          />
        )}
      </div>
      {newSliceOpen && map && planning.conventions && (
        <NewSliceDialog
          map={map} conventions={planning.conventions} plans={planning.plans}
          onClose={() => setNewSliceOpen(false)}
          onCreate={(plan) => {
            session.create(plan);
            setNewSliceOpen(false);
            selectPlan(sliceSlug(plan.slice), plan);
          }}
        />
      )}
      {conflict && (
        <ConflictDialog key={conflict[0]} entry={conflict[1]} onResolve={(choice) => session.resolve(conflict[0], choice)} />
      )}
    </div>
  );
}
