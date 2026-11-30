/** The row core gives to types no slice owns. */
export const OTHER_ROW = 'Other';

interface SharedNode { id: string; row: string; typeKind: string }
interface SharedEdge { from: string; to: string; kind: string; payload?: string | null }

export interface Shared<M> {
  /** The map as drawn: each slice holds a copy of every type its own types use. */
  map: M;
  /** Copy id → the real type id. Real ids are not in this map. */
  originOf: Map<string, string>;
  /** Real type id → every row it is drawn in, for types drawn more than once or moved out of "Other". */
  rowsOf: Map<string, string[]>;
}

const copyId = (id: string, row: string) => `${id}@${row}`;

/**
 * Makes each slice self-contained, one class deep: every type a slice's own types link to (from "Other" or from
 * another slice) is drawn as a copy in that slice's row. What that copy itself uses is not followed, and a copy
 * only draws links to cards in its own row. "Other" keeps the types no slice uses, plus what those use directly.
 */
export function replicateShared<N extends SharedNode, E extends SharedEdge, M extends { nodes: N[]; edges: E[] }>(map: M): Shared<M> {
  const byId = new Map(map.nodes.map((n) => [n.id, n]));
  const rowOf = (id: string) => byId.get(id)!.row;
  const edges = map.edges.filter((e) => byId.has(e.from) && byId.has(e.to));

  const copies = new Map<string, string[]>(); // real id → slice rows it is copied into
  for (const e of edges) {
    const row = rowOf(e.from);
    if (row === OTHER_ROW || rowOf(e.to) === row) continue;
    const rows = copies.get(e.to) ?? [];
    if (!rows.includes(row)) copies.set(e.to, [...rows, row]);
  }
  if (copies.size === 0) return { map, originOf: new Map(), rowsOf: new Map() };

  // "Other" keeps what no slice uses, and what those kept types use directly.
  const inOther = new Set(map.nodes.filter((n) => n.row === OTHER_ROW && !copies.has(n.id)).map((n) => n.id));
  for (const e of edges) if (inOther.has(e.from) && rowOf(e.to) === OTHER_ROW) inOther.add(e.to);

  const homeShown = (id: string) => rowOf(id) !== OTHER_ROW || inOther.has(id);
  const rowsOfCard = (id: string): string[] => [...(homeShown(id) ? [rowOf(id)] : []), ...(copies.get(id) ?? [])];
  const cardIn = (id: string, row: string): string | undefined => {
    if (row === rowOf(id)) return homeShown(id) ? id : undefined;
    return copies.get(id)?.includes(row) ? copyId(id, row) : undefined;
  };

  const originOf = new Map<string, string>();
  const rowsOf = new Map<string, string[]>();
  const nodes: N[] = [];
  for (const n of map.nodes) {
    const rows = rowsOfCard(n.id);
    if (copies.has(n.id)) rowsOf.set(n.id, rows);
    for (const row of rows) {
      if (row === n.row) nodes.push(n);
      else {
        const id = copyId(n.id, row);
        originOf.set(id, n.id);
        nodes.push({ ...n, id, row });
      }
    }
  }

  const seen = new Set<string>();
  const out: E[] = [];
  for (const e of edges) {
    for (const row of rowsOfCard(e.from)) {
      const from = cardIn(e.from, row)!;
      const isCopy = from !== e.from;
      // A copy is a snapshot: it links only inside its row. A real card falls back to the target's real card.
      const to = cardIn(e.to, row) ?? (isCopy ? undefined : homeShown(e.to) ? e.to : cardIn(e.to, rowsOfCard(e.to)[0]!));
      if (!to) continue;
      const key = `${from}>${to}>${e.kind}>${e.payload ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(from === e.from && to === e.to ? e : { ...e, from, to });
    }
  }
  return { map: { ...map, nodes, edges: out }, originOf, rowsOf };
}
