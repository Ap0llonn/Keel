import { displayName } from './names';
import { plannedColumn } from '@keel/core';
import type { ArchitectureMap, Conventions, MapNode, PlanningNode } from '@keel/core';

export const NODE_W = 280;
export const NODE_H = 52;
export const GAP = 14;
export const LANE_W = 320;
export const ROW_PAD = 28;
export const HEADER_H = 40;
export const CHIP_H = 22;
export const CHIP_GAP = 6;

/** The kind tag a chip shows after its name. */
export function chipTag(node: { kind: string | null; typeKind: string }): string {
  return node.kind ?? node.typeKind;
}

/** Width of a data-type chip: its name and kind tag, capped at `max` (the cell's inner width). */
export function chipWidth(name: string, tag: string, max: number): number {
  return Math.min(max, 28 + 7 * displayName(name).length + 6 + 6 * tag.length);
}

/**
 * Cards drawn as chips: real (not planned, folded or missing) method-less data types that are not interfaces and are
 * not an end of any violation or planned link. `originOf` maps a copy's id to its real id, which is what violations
 * and edges name. A class whose hidden interface (`interfacesOf`) is an end of a violation stays a card too, since
 * that violation is drawn on its links.
 */
export function chipIdsOf(
  nodes: (PlanningNode | MapNode)[], violations: { from: string; to: string }[], originOf?: Map<string, string>,
  edges?: { from: string; to: string; kind: string }[], interfacesOf?: Map<string, { id: string }[]>,
): Set<string> {
  const violated = new Set([
    ...violations.flatMap((v) => [v.from, v.to]),
    ...(edges ?? []).filter((e) => e.kind === 'planned').flatMap((e) => [e.from, e.to]),
  ]);
  const out = new Set<string>();
  for (const n of nodes) {
    const f = n as Partial<PlanningNode>;
    if (f.planned || f.folded || f.missing) continue;
    if (n.typeKind === 'interface' || n.methods.length > 0) continue;
    const real = originOf?.get(n.id) ?? n.id;
    if (violated.has(n.id) || violated.has(real)) continue;
    if (interfacesOf?.get(real)?.some((i) => violated.has(i.id)) || interfacesOf?.get(n.id)?.some((i) => violated.has(i.id))) continue;
    out.add(n.id);
  }
  return out;
}

export interface PositionedNode { id: string; x: number; y: number; columnIndex: number; rowIndex: number }
export interface PositionedChip { id: string; x: number; y: number; width: number; columnIndex: number; rowIndex: number }
export interface Band { name: string; y: number; height: number }
/** A style column: `across` cards fit side by side in its cells, so it is `width` wide. */
export interface LayoutColumn { column: string; label: string; role: string; x: number; width: number; across: number }
/** Room for the "+" button in one column cell of a planned row. */
export interface Slot { slug: string; row: string; column: string; kinds: string[]; x: number; y: number }

/**
 * Kinds (in lane order) a planned node would land in `column`: core's `plannedColumn`, so the "+" offering a kind
 * and the node it creates always agree (ties go to the style's tie column; empty kinds by role).
 */
export function kindsOfColumn(map: Pick<ArchitectureMap, 'lanes' | 'nodes' | 'style'>, column: string): string[] {
  const full = map as ArchitectureMap;
  const conventions = { layers: [] } as unknown as Conventions;
  return map.lanes.filter((l) => plannedColumn(full, l.kind, conventions) === column).map((l) => l.kind);
}

/** Most cards a cell shows side by side, and the count of cards a cell holds per extra card across. */
const MAX_ACROSS = 3;
const PER_ACROSS = 4;

/**
 * Deterministic grid: the map's style columns, in map order, one band per slice row. A crowded cell wraps its
 * cards up to 3 across (`k` per column: the fullest cell's cards / 4, rounded up), which widens that column only.
 * Rows named in `plannedRows` (empty or not) get one "+" slot below the nodes of every column cell.
 */
export function layoutMap(
  map: Pick<ArchitectureMap, 'lanes' | 'rows' | 'columns' | 'style'> & {
    nodes: (MapNode | PlanningNode)[];
    plannedRows?: { name: string; slug: string }[];
  },
  chipIds: Set<string> = new Set(),
): { nodes: PositionedNode[]; chips: PositionedChip[]; rows: Band[]; columns: LayoutColumn[]; slots: Slot[] } {
  const columns: LayoutColumn[] = map.columns.map((c) => ({ column: c.id, label: c.label, role: c.role, x: 0, width: LANE_W, across: 1 }));
  const columnIndex = new Map(columns.map((c, i) => [c.column, i]));
  const laneOrder = new Map(map.lanes.map((l, i) => [l.kind, i]));
  const laneRank = (lane: string | null) => (lane !== null && laneOrder.has(lane) ? laneOrder.get(lane)! : map.lanes.length);

  const rowNames = map.rows.map((r) => r.name);
  const rowIndex = new Map(rowNames.map((r, i) => [r, i]));
  const addRow = (name: string) => {
    if (!rowIndex.has(name)) rowIndex.set(name, rowNames.push(name) - 1);
  };
  for (const n of map.nodes) addRow(n.row);
  for (const r of map.plannedRows ?? []) addRow(r.name);

  // Group into cells (row x column): interfaces first, then lane order, then name.
  const cells = new Map<string, (MapNode | PlanningNode)[]>();
  const chipCells = new Map<string, (MapNode | PlanningNode)[]>();
  for (const n of map.nodes) {
    // A node in a column the style does not have (should not happen) goes to the first column.
    const key = `${rowIndex.get(n.row)}:${columnIndex.get(n.column) ?? 0}`;
    const target = chipIds.has(n.id) ? chipCells : cells;
    const list = target.get(key);
    if (list) list.push(n);
    else target.set(key, [n]);
  }
  for (const list of [...cells.values(), ...chipCells.values()]) {
    list.sort((a, b) =>
      Number(b.typeKind === 'interface') - Number(a.typeKind === 'interface')
      || laneRank(a.lane) - laneRank(b.lane) || a.name.localeCompare(b.name));
  }

  // A planned row keeps one empty slot per cell, room for the "+" button.
  const slugOfRow = new Map((map.plannedRows ?? []).map((r) => [rowIndex.get(r.name)!, r.slug]));

  // Planned "+" slots count as cards for the column's width and the row's height.
  const count = (r: number, c: number) => (cells.get(`${r}:${c}`)?.length ?? 0) + (slugOfRow.has(r) ? 1 : 0);
  let colX = 0;
  columns.forEach((col, c) => {
    let fullest = 0;
    for (let r = 0; r < rowNames.length; r++) fullest = Math.max(fullest, count(r, c));
    col.across = Math.min(MAX_ACROSS, Math.max(1, Math.ceil(fullest / PER_ACROSS)));
    col.width = col.across * NODE_W + (col.across - 1) * GAP + (LANE_W - NODE_W);
    col.x = colX;
    colX += col.width;
  });
  /** Grid spot `i` of the cell at (row `r`, column `c`). */
  const spot = (r: number, c: number, i: number) => {
    const col = columns[c]!;
    return {
      x: col.x + (LANE_W - NODE_W) / 2 + (i % col.across) * (NODE_W + GAP),
      y: rows[r]!.y + ROW_PAD + Math.floor(i / col.across) * (NODE_H + GAP),
    };
  };

  /** Inner width of a column's cells: where the cards sit. */
  const innerWidth = (c: number) => columns[c]!.across * NODE_W + (columns[c]!.across - 1) * GAP;
  /** Chips of a cell, placed left to right, wrapping at the inner width. */
  const flow = (list: (MapNode | PlanningNode)[], c: number) => {
    const max = innerWidth(c);
    let x = 0;
    let line = 0;
    const placed = list.map((n) => {
      const width = chipWidth(n.name, chipTag(n), max);
      if (x > 0 && x + width > max) { x = 0; line++; }
      const at = { id: n.id, dx: x, line, width };
      x += width + CHIP_GAP;
      return at;
    });
    return { placed, lines: list.length === 0 ? 0 : line + 1 };
  };
  const flows = new Map<string, ReturnType<typeof flow>>();
  for (const [key, list] of chipCells) flows.set(key, flow(list, Number(key.split(':')[1])));
  /** Lines of cards and slot in a cell. */
  const cardLines = (r: number, c: number) => Math.ceil(count(r, c) / columns[c]!.across);
  const stripTop = (r: number, c: number) => {
    const lines = cardLines(r, c);
    return ROW_PAD + (lines > 0 ? lines * (NODE_H + GAP) : 0);
  };

  const rows: Band[] = [];
  let y = HEADER_H;
  rowNames.forEach((name, r) => {
    let height = ROW_PAD * 2;
    for (let c = 0; c < columns.length; c++) {
      const lines = cardLines(r, c);
      const chipLines = flows.get(`${r}:${c}`)?.lines ?? 0;
      const cardsH = lines > 0 ? lines * (NODE_H + GAP) - GAP : 0;
      const stripH = chipLines > 0 ? (lines > 0 ? GAP : 0) + chipLines * CHIP_H + (chipLines - 1) * CHIP_GAP : 0;
      height = Math.max(height, ROW_PAD * 2 + cardsH + stripH);
    }
    rows.push({ name, y, height });
    y += height;
  });

  const nodes: PositionedNode[] = [];
  for (const [key, list] of cells) {
    const [r, c] = key.split(':').map(Number) as [number, number];
    list.forEach((n, i) => nodes.push({ id: n.id, ...spot(r, c, i), columnIndex: c, rowIndex: r }));
  }
  const chips: PositionedChip[] = [];
  for (const [key, f] of flows) {
    const [r, c] = key.split(':').map(Number) as [number, number];
    const left = columns[c]!.x + (LANE_W - NODE_W) / 2;
    const top = rows[r]!.y + stripTop(r, c);
    for (const p of f.placed) {
      chips.push({ id: p.id, x: left + p.dx, y: top + p.line * (CHIP_H + CHIP_GAP), width: p.width, columnIndex: c, rowIndex: r });
    }
  }
  const slots: Slot[] = [];
  for (const [r, slug] of slugOfRow) {
    columns.forEach((col, c) => {
      slots.push({
        slug, row: rowNames[r]!, column: col.column, kinds: kindsOfColumn(map, col.column),
        ...spot(r, c, cells.get(`${r}:${c}`)?.length ?? 0),
      });
    });
  }
  return { nodes, chips, rows, columns, slots };
}

/**
 * Which sides a link uses. Cards in different columns, or side by side in one cell, join side to side, facing each
 * other. In one grid column of a cell, cards directly above
 * or below each other (`adjacent`) join vertically; with cards between them the link brackets the column on its
 * right edge instead of running through those cards.
 */
export function edgeHandles(
  source: Pick<PositionedNode, 'columnIndex' | 'x' | 'y'>, target: Pick<PositionedNode, 'columnIndex' | 'x' | 'y'>, adjacent: boolean,
): { sourceHandle: string; targetHandle: string } {
  if (source.columnIndex < target.columnIndex) return { sourceHandle: 's-right', targetHandle: 't-left' };
  // A link back to an earlier column leaves from the left, so it does not loop around the cards in between.
  if (source.columnIndex > target.columnIndex) return { sourceHandle: 's-left', targetHandle: 't-right' };
  // Side by side in one cell: facing sides, by x.
  if (source.x !== target.x) {
    return source.x < target.x ? { sourceHandle: 's-right', targetHandle: 't-left' } : { sourceHandle: 's-left', targetHandle: 't-right' };
  }
  if (!adjacent) return { sourceHandle: 's-right', targetHandle: 't-right' };
  return source.y <= target.y
    ? { sourceHandle: 's-bottom', targetHandle: 't-top' }
    : { sourceHandle: 's-top', targetHandle: 't-bottom' };
}

/** Each card's position in the stack of its grid column (column and x), top to bottom: two cards are adjacent when these differ by 1. */
export function columnStackIndex(nodes: PositionedNode[]): Map<string, number> {
  const out = new Map<string, number>();
  const byColumn = new Map<string, PositionedNode[]>();
  for (const n of nodes) {
    const key = `${n.columnIndex}:${n.x}`;
    byColumn.set(key, [...(byColumn.get(key) ?? []), n]);
  }
  for (const list of byColumn.values()) list.sort((a, b) => a.y - b.y).forEach((n, i) => out.set(n.id, i));
  return out;
}
