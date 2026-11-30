import { plannedColumn } from '@slice-planner/core';
import type { ArchitectureMap, Column, Conventions, MapNode, PlanningNode } from '@slice-planner/core';
import { COLUMN_LABEL } from './roles';

export const NODE_W = 280;
export const NODE_H = 52;
export const GAP = 14;
export const LANE_W = 320;
export const ROW_PAD = 28;
export const HEADER_H = 40;
const COLUMNS: Column[] = ['entry', 'logic', 'data'];
const COLUMN_ROLE: Record<Column, string> = { entry: 'entry', logic: 'orchestration', data: 'data-access' };

export interface PositionedNode { id: string; x: number; y: number; columnIndex: number; rowIndex: number }
export interface Band { name: string; y: number; height: number }
export interface LayoutColumn { column: Column; label: string; role: string; x: number }
/** Room for the "+" button in one column cell of a planned row. */
export interface Slot { slug: string; row: string; column: Column; kinds: string[]; x: number; y: number }

/**
 * Kinds (in lane order) a planned node would land in `column`: core's `plannedColumn`, so the "+" offering a kind
 * and the node it creates always agree (ties go to logic; empty kinds by role).
 */
export function kindsOfColumn(map: Pick<ArchitectureMap, 'lanes' | 'nodes'>, column: Column): string[] {
  const full = map as ArchitectureMap;
  const conventions = { layers: [] } as unknown as Conventions;
  return map.lanes.filter((l) => plannedColumn(full, l.kind, conventions) === column).map((l) => l.kind);
}

/**
 * Deterministic grid: three columns (entry, logic, data), one band per slice row.
 * Rows named in `plannedRows` (empty or not) get one "+" slot below the nodes of every column cell.
 */
export function layoutMap(
  map: Pick<ArchitectureMap, 'lanes' | 'rows'> & {
    nodes: (MapNode | PlanningNode)[];
    plannedRows?: { name: string; slug: string }[];
  },
): { nodes: PositionedNode[]; rows: Band[]; columns: LayoutColumn[]; slots: Slot[] } {
  const columns: LayoutColumn[] = COLUMNS.map((column, i) => ({
    column, label: COLUMN_LABEL[column], role: COLUMN_ROLE[column], x: i * LANE_W,
  }));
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
  for (const n of map.nodes) {
    const key = `${rowIndex.get(n.row)}:${COLUMNS.indexOf(n.column)}`;
    const list = cells.get(key);
    if (list) list.push(n);
    else cells.set(key, [n]);
  }
  for (const list of cells.values()) {
    list.sort((a, b) =>
      Number(b.typeKind === 'interface') - Number(a.typeKind === 'interface')
      || laneRank(a.lane) - laneRank(b.lane) || a.name.localeCompare(b.name));
  }

  // A planned row keeps one empty slot per cell, room for the "+" button.
  const slugOfRow = new Map((map.plannedRows ?? []).map((r) => [rowIndex.get(r.name)!, r.slug]));

  const rows: Band[] = [];
  let y = HEADER_H;
  rowNames.forEach((name, r) => {
    let max = 0;
    for (let c = 0; c < columns.length; c++) max = Math.max(max, cells.get(`${r}:${c}`)?.length ?? 0);
    if (slugOfRow.has(r)) max += 1;
    const height = Math.max(ROW_PAD * 2, ROW_PAD * 2 + max * (NODE_H + GAP) - GAP);
    rows.push({ name, y, height });
    y += height;
  });

  const nodes: PositionedNode[] = [];
  for (const [key, list] of cells) {
    const [r, c] = key.split(':').map(Number) as [number, number];
    list.forEach((n, i) =>
      nodes.push({
        id: n.id,
        x: c * LANE_W + (LANE_W - NODE_W) / 2,
        y: rows[r]!.y + ROW_PAD + i * (NODE_H + GAP),
        columnIndex: c,
        rowIndex: r,
      }),
    );
  }
  const slots: Slot[] = [];
  for (const [r, slug] of slugOfRow) {
    columns.forEach((col, c) => {
      const count = cells.get(`${r}:${c}`)?.length ?? 0;
      slots.push({
        slug, row: rowNames[r]!, column: col.column, kinds: kindsOfColumn(map, col.column),
        x: c * LANE_W + (LANE_W - NODE_W) / 2,
        y: rows[r]!.y + ROW_PAD + count * (NODE_H + GAP),
      });
    });
  }
  return { nodes, rows, columns, slots };
}

/**
 * Which sides a link uses. Cards in different columns join side to side, facing each other. In one column, cards directly above
 * or below each other (`adjacent`) join vertically; with cards between them the link brackets the column on its
 * right edge instead of running through those cards.
 */
export function edgeHandles(
  source: Pick<PositionedNode, 'columnIndex' | 'y'>, target: Pick<PositionedNode, 'columnIndex' | 'y'>, adjacent: boolean,
): { sourceHandle: string; targetHandle: string } {
  if (source.columnIndex < target.columnIndex) return { sourceHandle: 's-right', targetHandle: 't-left' };
  // A link back to an earlier column leaves from the left, so it does not loop around the cards in between.
  if (source.columnIndex > target.columnIndex) return { sourceHandle: 's-left', targetHandle: 't-right' };
  if (!adjacent) return { sourceHandle: 's-right', targetHandle: 't-right' };
  return source.y <= target.y
    ? { sourceHandle: 's-bottom', targetHandle: 't-top' }
    : { sourceHandle: 's-top', targetHandle: 't-bottom' };
}

/** Each card's position in the stack of its column, top to bottom: two cards are adjacent when these differ by 1. */
export function columnStackIndex(nodes: PositionedNode[]): Map<string, number> {
  const out = new Map<string, number>();
  const byColumn = new Map<number, PositionedNode[]>();
  for (const n of nodes) byColumn.set(n.columnIndex, [...(byColumn.get(n.columnIndex) ?? []), n]);
  for (const list of byColumn.values()) list.sort((a, b) => a.y - b.y).forEach((n, i) => out.set(n.id, i));
  return out;
}
