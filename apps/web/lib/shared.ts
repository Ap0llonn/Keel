/** The row core gives to types no slice owns. */
export const OTHER_ROW = 'Other';

interface SharedNode { id: string; row: string; typeKind: string }
interface SharedEdge { from: string; to: string; kind: string; payload?: string | null }

export interface Shared<M> {
  /** The map as drawn: shared "Other" types copied into each slice that reaches them. */
  map: M;
  /** Copy id → the real type id. Real ids are not in this map. */
  originOf: Map<string, string>;
  /** Real type id → every row it is drawn in, for types drawn more than once or moved out of "Other". */
  rowsOf: Map<string, string[]>;
}

const copyId = (id: string, row: string) => `${id}@${row}`;

/**
 * Draws each "Other" type inside every slice that reaches it, so a slice's links stay in its own row.
 * Reach follows links out of a slice's types through "Other" types (transitively); a reached interface brings its
 * implementations. Unreached "Other" types, and what they reach, stay in "Other". Links between slices are kept.
 */
export function replicateShared<N extends SharedNode, E extends SharedEdge, M extends { nodes: N[]; edges: E[] }>(map: M): Shared<M> {
  const byId = new Map(map.nodes.map((n) => [n.id, n]));
  const isOther = (id: string) => byId.get(id)?.row === OTHER_ROW;
  const out = new Map<string, string[]>();
  const implementers = new Map<string, string[]>();
  for (const e of map.edges) {
    out.set(e.from, [...(out.get(e.from) ?? []), e.to]);
    if (e.kind === 'implements') implementers.set(e.to, [...(implementers.get(e.to) ?? []), e.from]);
  }

  /** "Other" types reached from `starts`, walking only through "Other" types. */
  const reach = (starts: string[]): Set<string> => {
    const seen = new Set<string>();
    const queue = [...starts];
    const visit = (id: string) => {
      if (!isOther(id) || seen.has(id)) return;
      seen.add(id);
      queue.push(id);
    };
    while (queue.length > 0) {
      const id = queue.shift()!;
      for (const to of out.get(id) ?? []) visit(to);
      if (byId.get(id)?.typeKind === 'interface') for (const impl of implementers.get(id) ?? []) visit(impl);
    }
    return seen;
  };

  const sliceRows: string[] = [];
  for (const n of map.nodes) if (n.row !== OTHER_ROW && !sliceRows.includes(n.row)) sliceRows.push(n.row);

  const placed = new Map<string, string[]>(); // real id → rows it is drawn in
  const place = (id: string, row: string) => {
    const rows = placed.get(id) ?? [];
    if (!rows.includes(row)) placed.set(id, [...rows, row]);
  };
  for (const row of sliceRows) {
    for (const id of reach(map.nodes.filter((n) => n.row === row).map((n) => n.id))) place(id, row);
  }
  if (placed.size === 0) return { map, originOf: new Map(), rowsOf: new Map() };

  // What no slice reaches stays in "Other", together with everything it reaches.
  const kept = map.nodes.filter((n) => n.row === OTHER_ROW && !placed.has(n.id)).map((n) => n.id);
  for (const id of kept) place(id, OTHER_ROW);
  for (const id of reach(kept)) place(id, OTHER_ROW);

  const originOf = new Map<string, string>();
  const rowsOf = new Map<string, string[]>();
  const cardIn = (id: string, row: string): string | undefined => {
    if (!isOther(id)) return byId.get(id)?.row === row ? id : undefined;
    if (!placed.get(id)?.includes(row)) return undefined;
    return row === OTHER_ROW ? id : copyId(id, row);
  };
  const cardsOf = (id: string): { card: string; row: string }[] =>
    isOther(id) ? (placed.get(id) ?? []).map((row) => ({ card: cardIn(id, row)!, row })) : [{ card: id, row: byId.get(id)!.row }];

  const nodes: N[] = [];
  for (const n of map.nodes) {
    if (n.row !== OTHER_ROW) {
      nodes.push(n);
      continue;
    }
    const rows = placed.get(n.id) ?? [OTHER_ROW];
    if (rows.length > 1 || rows[0] !== OTHER_ROW) rowsOf.set(n.id, rows);
    for (const row of rows) {
      if (row === OTHER_ROW) nodes.push(n);
      else {
        const id = copyId(n.id, row);
        originOf.set(id, n.id);
        nodes.push({ ...n, id, row });
      }
    }
  }

  const seen = new Set<string>();
  const edges: E[] = [];
  for (const e of map.edges) {
    if (!byId.has(e.from) || !byId.has(e.to)) continue;
    for (const { card: from, row } of cardsOf(e.from)) {
      const to = cardIn(e.to, row) ?? cardsOf(e.to)[0]!.card;
      const key = `${from}>${to}>${e.kind}>${e.payload ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push(from === e.from && to === e.to ? e : { ...e, from, to });
    }
  }
  return { map: { ...map, nodes, edges }, originOf, rowsOf };
}
