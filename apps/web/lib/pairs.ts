import type { Column } from '@slice-planner/core';

interface PairNode { id: string; name: string; row: string; column: Column; typeKind: string }
interface PairEdge { from: string; to: string; kind: string; payload?: string | null }

export interface Paired<M> {
  /** The map as drawn: paired interfaces removed, their links moved to the class. */
  map: M;
  /** Class id → the interface folded into its card. */
  interfaceOf: Map<string, M extends { nodes: (infer N)[] } ? N : never>;
  /** Folded interface id → the class whose card shows it. */
  classOf: Map<string, string>;
}

/**
 * Folds an interface into its implementing class when it has exactly one implementation and both sit in the
 * same row and column, so the pair reads as one card. A class with several such interfaces takes the first by
 * name. Links to the interface move to the class; the "implements" link between them and duplicates are dropped.
 */
export function pairInterfaces<N extends PairNode, E extends PairEdge, M extends { nodes: N[]; edges: E[] }>(map: M): Paired<M> {
  const byId = new Map(map.nodes.map((n) => [n.id, n]));
  const implementers = new Map<string, string[]>();
  for (const e of map.edges) {
    if (e.kind === 'implements') implementers.set(e.to, [...(implementers.get(e.to) ?? []), e.from]);
  }
  const interfaceOf = new Map<string, N>();
  const classOf = new Map<string, string>();
  const interfaces = map.nodes.filter((n) => n.typeKind === 'interface').sort((a, b) => a.name.localeCompare(b.name));
  for (const iface of interfaces) {
    const impls = implementers.get(iface.id) ?? [];
    if (impls.length !== 1) continue;
    const cls = byId.get(impls[0]!);
    if (!cls || cls.typeKind === 'interface' || interfaceOf.has(cls.id)) continue;
    if (cls.row !== iface.row || cls.column !== iface.column) continue;
    interfaceOf.set(cls.id, iface);
    classOf.set(iface.id, cls.id);
  }
  if (classOf.size === 0) return { map, interfaceOf: interfaceOf as Paired<M>['interfaceOf'], classOf };

  const card = (id: string) => classOf.get(id) ?? id;
  const seen = new Set<string>();
  const edges: E[] = [];
  for (const e of map.edges) {
    const from = card(e.from);
    const to = card(e.to);
    if (from === to) continue;
    const key = `${from}>${to}>${e.kind}>${e.payload ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    edges.push(from === e.from && to === e.to ? e : { ...e, from, to });
  }
  return {
    map: { ...map, nodes: map.nodes.filter((n) => !classOf.has(n.id)), edges },
    interfaceOf: interfaceOf as Paired<M>['interfaceOf'],
    classOf,
  };
}
