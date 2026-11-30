interface PairNode { id: string; name: string; row: string; column: string; typeKind: string }
interface PairEdge { from: string; to: string; kind: string; payload?: string | null }

export interface Paired<M> {
  /** The map as drawn: implemented interfaces removed, their links moved to each implementing class. */
  map: M;
  /** Class id → the hidden interfaces it implements, sorted by name. */
  interfacesOf: Map<string, (M extends { nodes: (infer N)[] } ? N : never)[]>;
  /** Hidden interface id → its only implementer (interfaces with several implementers are not listed). */
  classOf: Map<string, string>;
}

/**
 * Hides every interface that has an implementer (a non-interface type with an "implements" link to it). A link to a
 * hidden interface goes to each implementer; the "implements" links to it, self-links and duplicates are dropped.
 * Interfaces nobody implements stay on the map, and so does one whose "implements" link is itself in violation.
 */
export function pairInterfaces<N extends PairNode, E extends PairEdge, M extends { nodes: N[]; edges: E[]; violations?: { to: string; edgeKind?: string }[] }>(map: M): Paired<M> {
  const byId = new Map(map.nodes.map((n) => [n.id, n]));
  const implementers = new Map<string, string[]>();
  for (const e of map.edges) {
    const cls = byId.get(e.from);
    if (e.kind !== 'implements' || !cls || cls.typeKind === 'interface' || !byId.has(e.to)) continue;
    const list = implementers.get(e.to) ?? [];
    if (!list.includes(e.from)) list.push(e.from);
    implementers.set(e.to, list);
  }
  const interfacesOf = new Map<string, N[]>();
  const classOf = new Map<string, string>();
  const hidden = new Set<string>();
  // A violation on an "implements" link would vanish with that link: keep its interface a card.
  const violated = new Set((map.violations ?? []).filter((v) => v.edgeKind === 'implements').map((v) => v.to));
  const interfaces = map.nodes.filter((n) => n.typeKind === 'interface' && implementers.has(n.id) && !violated.has(n.id)).sort((a, b) => a.name.localeCompare(b.name));
  for (const iface of interfaces) {
    const impls = implementers.get(iface.id)!;
    hidden.add(iface.id);
    if (impls.length === 1) classOf.set(iface.id, impls[0]!);
    for (const c of impls) interfacesOf.set(c, [...(interfacesOf.get(c) ?? []), iface]);
  }
  if (hidden.size === 0) return { map, interfacesOf: interfacesOf as Paired<M>['interfacesOf'], classOf };

  const cards = (id: string) => (hidden.has(id) ? implementers.get(id)! : [id]);
  const seen = new Set<string>();
  const edges: E[] = [];
  for (const e of map.edges) {
    if (e.kind === 'implements' && hidden.has(e.to)) continue;
    for (const from of cards(e.from)) {
      for (const to of cards(e.to)) {
        if (from === to) continue;
        const key = `${from}>${to}>${e.kind}>${e.payload ?? ''}`;
        if (seen.has(key)) continue;
        seen.add(key);
        edges.push(from === e.from && to === e.to ? e : { ...e, from, to });
      }
    }
  }
  return {
    map: { ...map, nodes: map.nodes.filter((n) => !hidden.has(n.id)), edges },
    interfacesOf: interfacesOf as Paired<M>['interfacesOf'],
    classOf,
  };
}
