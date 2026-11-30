import type { ArchitectureMap, Column, MapNode, PlanningNode } from '@slice-planner/core';
import { COLUMN_LABEL } from './roles';

export const NODE_W = 220;
export const NODE_H = 52;
export const GAP = 14;
export const LANE_W = 260;
export const ROW_PAD = 28;
export const HEADER_H = 40;
const COLUMNS: Column[] = ['entry', 'logic', 'data'];
const COLUMN_ROLE: Record<Column, string> = { entry: 'entry', logic: 'orchestration', data: 'data-access' };
const ROLE_COLUMN: Record<string, Column> = { entry: 'entry', orchestration: 'logic', 'data-access': 'data' };

export interface PositionedNode { id: string; x: number; y: number; columnIndex: number; rowIndex: number }
export interface Band { name: string; y: number; height: number }
export interface LayoutColumn { column: Column; label: string; role: string; x: number }
/** Room for the "+" button in one column cell of a planned row. */
export interface Slot { slug: string; row: string; column: Column; kinds: string[]; x: number; y: number }

type Laned = Pick<ArchitectureMap, 'lanes'> & { nodes: Pick<MapNode, 'lane' | 'column'>[] };

/**
 * Kinds (in lane order) whose nodes mostly sit in `column`; ties go to logic.
 * A kind with no nodes goes by its role (unknown roles to logic).
 */
export function kindsOfColumn(map: Laned, column: Column): string[] {
  return map.lanes
    .filter((lane) => {
      const counts: Record<Column, number> = { entry: 0, logic: 0, data: 0 };
      for (const n of map.nodes) if (n.lane === lane.kind) counts[n.column]++;
      const top = Math.max(...COLUMNS.map((c) => counts[c]));
      if (top === 0) return (ROLE_COLUMN[lane.role] ?? 'logic') === column;
      const winners = COLUMNS.filter((c) => counts[c] === top);
      return (winners.includes('logic') ? 'logic' : winners[0]) === column;
    })
    .map((l) => l.kind);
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
