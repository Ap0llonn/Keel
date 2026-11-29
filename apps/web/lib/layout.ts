import type { ArchitectureMap, MapNode, PlanningNode } from '@slice-planner/core';

export const NODE_W = 220;
export const NODE_H = 52;
export const GAP = 14;
export const LANE_W = 260;
export const ROW_PAD = 28;
export const HEADER_H = 40;
export const UNASSIGNED = 'Unassigned';

export interface PositionedNode { id: string; x: number; y: number; laneIndex: number; rowIndex: number }
export interface Band { name: string; y: number; height: number }
export interface Column { name: string; role: string; x: number }
/** Room for the "+" button in one lane cell of a planned row. */
export interface Slot { slug: string; row: string; lane: string; x: number; y: number }

/**
 * Deterministic grid: one column per lane (Unassigned last), one band per slice row.
 * Rows named in `plannedRows` (empty or not) get one "+" slot below the nodes of every lane cell.
 */
export function layoutMap(
  map: Pick<ArchitectureMap, 'lanes' | 'rows'> & {
    nodes: (MapNode | PlanningNode)[];
    plannedRows?: { name: string; slug: string }[];
  },
): { nodes: PositionedNode[]; rows: Band[]; columns: Column[]; slots: Slot[] } {
  const columns: Column[] = map.lanes.map((l, i) => ({ name: l.kind, role: l.role, x: i * LANE_W }));
  const laneIndex = new Map(map.lanes.map((l, i) => [l.kind, i]));
  const unassigned = map.nodes.some((n) => n.lane === null || !laneIndex.has(n.lane));
  if (unassigned) columns.push({ name: UNASSIGNED, role: 'other', x: columns.length * LANE_W });
  const colOf = (lane: string | null) => (lane !== null && laneIndex.has(lane) ? laneIndex.get(lane)! : columns.length - 1);

  const rowNames = map.rows.map((r) => r.name);
  const rowIndex = new Map(rowNames.map((r, i) => [r, i]));
  const addRow = (name: string) => {
    if (!rowIndex.has(name)) rowIndex.set(name, rowNames.push(name) - 1);
  };
  for (const n of map.nodes) addRow(n.row);
  for (const r of map.plannedRows ?? []) addRow(r.name);

  // Group into cells, interfaces first then by name.
  const cells = new Map<string, (MapNode | PlanningNode)[]>();
  for (const n of map.nodes) {
    const key = `${rowIndex.get(n.row)}:${colOf(n.lane)}`;
    const list = cells.get(key);
    if (list) list.push(n);
    else cells.set(key, [n]);
  }
  for (const list of cells.values()) {
    list.sort((a, b) =>
      Number(b.typeKind === 'interface') - Number(a.typeKind === 'interface') || a.name.localeCompare(b.name));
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
        laneIndex: c,
        rowIndex: r,
      }),
    );
  }
  const slots: Slot[] = [];
  for (const [r, slug] of slugOfRow) {
    map.lanes.forEach((lane, c) => {
      const count = cells.get(`${r}:${c}`)?.length ?? 0;
      slots.push({
        slug, row: rowNames[r]!, lane: lane.kind,
        x: c * LANE_W + (LANE_W - NODE_W) / 2,
        y: rows[r]!.y + ROW_PAD + count * (NODE_H + GAP),
      });
    });
  }
  return { nodes, rows, columns, slots };
}
