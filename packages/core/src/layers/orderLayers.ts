import type { FactsDocument } from '../facts/schema.js';
import type { Cluster } from '../clustering/cluster.js';
import { MODEL_KIND } from '../clustering/cluster.js';
import type { TypeGraph } from '../graph/buildGraph.js';

export type Role = 'entry' | 'orchestration' | 'data-access' | 'model' | 'other';

export interface Layer {
  kind: string;
  role: Role;
  depth: number | null;
}

export function orderLayers(facts: FactsDocument, graph: TypeGraph, clusters: Cluster[]): Layer[] {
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
      for (const dep of graph.uses.get(id) ?? []) {
        const k = kindOf.get(dep);
        if (k && k !== c.kind && !modelKinds.has(k)) edges.get(c.kind)!.add(k);
      }
    }
  }

  // Entry kinds.
  const endpointTypes = new Set(facts.endpoints.filter((e) => e.kind === 'controller').map((e) => e.typeId));
  const entries = active
    .filter((c) =>
      c.memberIds.some(
        (id) => endpointTypes.has(id) || graph.types.get(id)?.attributes.includes('ApiController'),
      ),
    )
    .map((c) => c.kind);

  // Longest path from any entry, ignoring edges back onto the current path.
  const depth = new Map<string, number>();
  const visit = (kind: string, d: number, path: Set<string>) => {
    if ((depth.get(kind) ?? -1) < d) depth.set(kind, d);
    path.add(kind);
    for (const next of edges.get(kind) ?? []) if (!path.has(next)) visit(next, d + 1, path);
    path.delete(kind);
  };
  for (const e of entries) visit(e, 0, new Set());

  // data-access: kinds touching a DbContext, else the deepest reachable kinds.
  const usesDbContext = (c: Cluster) =>
    c.memberIds.some((id) => {
      const t = graph.types.get(id);
      if (t?.baseType?.includes('DbContext')) return true;
      return [...(graph.uses.get(id) ?? [])].some((d) => graph.types.get(d)?.baseType?.includes('DbContext'));
    });
  const reachable = active.filter((c) => depth.has(c.kind) && depth.get(c.kind)! > 0);
  let dataAccess = new Set(reachable.filter(usesDbContext).map((c) => c.kind));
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
