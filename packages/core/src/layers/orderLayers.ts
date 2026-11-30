import type { FactsDocument } from '../facts/schema.js';
import type { Cluster } from '../clustering/cluster.js';
import { MODEL_KIND } from '../clustering/cluster.js';
import { CSHARP_PROFILE, DEFAULT_DATA_ACCESS, type Profile } from '../profiles/schema.js';
import type { TypeGraph } from '../graph/buildGraph.js';

export type Role = 'entry' | 'orchestration' | 'data-access' | 'model' | 'other';

export interface Layer {
  kind: string;
  role: Role;
  depth: number | null;
}

export function orderLayers(
  facts: FactsDocument,
  graph: TypeGraph,
  clusters: Cluster[],
  profile: Profile = CSHARP_PROFILE,
): Layer[] {
  const kindOf = new Map<string, string>();
  for (const c of clusters) for (const id of c.memberIds) kindOf.set(id, c.kind);

  const isModelKind = (c: Cluster) =>
    c.kind === MODEL_KIND || c.memberIds.every((id) => (graph.types.get(id)?.methods.length ?? 0) === 0);
  const modelKinds = new Set(clusters.filter(isModelKind).map((c) => c.kind));
  const active = clusters.filter((c) => !modelKinds.has(c.kind));

  // Kind-level edges.
  const edges = new Map<string, Set<string>>(active.map((c) => [c.kind, new Set<string>()]));
  for (const c of active) {
    for (const id of c.memberIds) {
      for (const dep of [...(graph.uses.get(id) ?? []), ...(graph.dispatches.get(id) ?? [])]) {
        const k = kindOf.get(dep);
        if (k && k !== c.kind && !modelKinds.has(k)) edges.get(c.kind)!.add(k);
      }
    }
  }

  // Entry kinds.
  const { entryAttributes, classEndpointKinds } = profile.detection;
  const endpointTypes = new Set(
    facts.endpoints.filter((e) => classEndpointKinds.includes(e.kind)).map((e) => e.typeId),
  );
  const entries = active
    .filter((c) =>
      c.memberIds.some(
        (id) => endpointTypes.has(id) || entryAttributes.some((a) => graph.types.get(id)?.attributes.includes(a)),
      ),
    )
    .map((c) => c.kind);

  // Longest path from the entries over the graph with DFS back edges removed.
  // Linear in kinds + edges (a plain all-paths walk is factorial on dense graphs).
  const state = new Map<string, 'open' | 'done'>();
  const dag = new Map<string, string[]>();
  const finished: string[] = [];
  const dfs = (kind: string) => {
    state.set(kind, 'open');
    const kept: string[] = [];
    for (const next of [...(edges.get(kind) ?? [])].sort()) {
      const s = state.get(next);
      if (s === 'open') continue; // back edge: closes a cycle
      kept.push(next);
      if (s === undefined) dfs(next);
    }
    dag.set(kind, kept);
    state.set(kind, 'done');
    finished.push(kind);
  };
  for (const e of [...entries].sort()) if (!state.has(e)) dfs(e);

  const depth = new Map<string, number>(entries.map((e) => [e, 0]));
  for (const kind of finished.reverse()) {
    const d = depth.get(kind);
    if (d === undefined) continue;
    for (const next of dag.get(kind) ?? []) {
      if ((depth.get(next) ?? -1) < d + 1) depth.set(next, d + 1);
    }
  }
  for (const e of entries) depth.set(e, 0);

  // data-access: kinds touching a data-access base type (DbContext), else kinds with a
  // data-access name (Repository…), else the deepest reachable kinds.
  const { baseTypes, kindNames } = profile.detection.dataAccess ?? DEFAULT_DATA_ACCESS;
  const isDataBase = (id: string) => {
    const base = graph.types.get(id)?.baseType;
    return !!base && baseTypes.some((b) => base.includes(b));
  };
  const usesDataBase = (c: Cluster) =>
    c.memberIds.some((id) => isDataBase(id) || [...(graph.uses.get(id) ?? [])].some(isDataBase));
  const reachable = active.filter((c) => depth.has(c.kind) && depth.get(c.kind)! > 0);
  let dataAccess = new Set(reachable.filter(usesDataBase).map((c) => c.kind));
  if (dataAccess.size === 0) dataAccess = new Set(reachable.filter((c) => kindNames.includes(c.kind)).map((c) => c.kind));
  if (dataAccess.size === 0 && reachable.length > 0) {
    const max = Math.max(...reachable.map((c) => depth.get(c.kind)!));
    dataAccess = new Set(reachable.filter((c) => depth.get(c.kind) === max).map((c) => c.kind));
  }

  const maxDepth = Math.max(0, ...depth.values());
  const layers: Layer[] = clusters.map((c) => {
    if (modelKinds.has(c.kind)) return { kind: c.kind, role: 'model', depth: maxDepth + 1 };
    const d = depth.get(c.kind);
    if (d === undefined) return { kind: c.kind, role: 'other', depth: null };
    if (d === 0) return { kind: c.kind, role: 'entry', depth: 0 };
    return { kind: c.kind, role: dataAccess.has(c.kind) ? 'data-access' : 'orchestration', depth: d };
  });

  return layers.sort((a, b) => {
    if (a.depth === null || b.depth === null) {
      if (a.depth !== b.depth) return a.depth === null ? 1 : -1;
    } else if (a.depth !== b.depth) return a.depth - b.depth;
    return a.kind.localeCompare(b.kind);
  });
}
