import { describe, expect, it } from 'vitest';
import type { ArchitectureMap, MapColumn, MapNode, PlanningMap, PlanningNode } from '@keel/core';
import { chipIdsOf, chipTag, chipWidth, CHIP_GAP, CHIP_H, columnStackIndex, edgeHandles, GAP, kindsOfColumn, LANE_W, layoutMap, NODE_H, NODE_W, ROW_PAD } from '../lib/layout';

function node(p: Partial<MapNode> & { id: string }): MapNode {
  return {
    name: p.id, kind: p.lane ?? null, lane: null, row: 'User', column: 'logic', columnReason: '', columnOverridden: false, typeKind: 'class', file: `${p.id}.cs`,
    methods: [], hasConstructorFlow: false, properties: [], dependencies: [], ...p,
  };
}

const LAYERED_COLUMNS: MapColumn[] = [
  { id: 'entry', label: 'Entry', subtitle: null, role: 'entry' },
  { id: 'logic', label: 'Logic', subtitle: null, role: 'orchestration' },
  { id: 'data', label: 'Data', subtitle: null, role: 'data-access' },
];
const CLEAN_COLUMNS: MapColumn[] = [
  { id: 'presentation', label: 'Presentation', subtitle: 'API', role: 'entry' },
  { id: 'application', label: 'Application', subtitle: 'use cases', role: 'orchestration' },
  { id: 'domain', label: 'Domain', subtitle: 'entities', role: 'model' },
  { id: 'infrastructure', label: 'Infrastructure', subtitle: 'data & services', role: 'data-access' },
];

function mapOf(nodes: MapNode[], rows = ['Product', 'User', 'Other']): ArchitectureMap {
  return {
    schemaVersion: 8, generatedAt: '', solutionPath: 'A.sln', diagnostics: [], edges: [], endpoints: [], violations: [],
    style: { id: 'layered', displayName: 'Layered', reason: 'No Clean Architecture projects or feature folders found' },
    columns: LAYERED_COLUMNS,
    lanes: [
      { kind: 'Controller', role: 'entry', depth: 0 },
      { kind: 'Service', role: 'orchestration', depth: 1 },
      { kind: 'Handler', role: 'orchestration', depth: 1 },
      { kind: 'Policy', role: 'orchestration', depth: 1 },
      { kind: 'Repository', role: 'data-access', depth: 2 },
    ],
    rows: rows.map((name) => ({ name })),
    nodes,
  };
}

const base = [
  node({ id: 'UsersController', lane: 'Controller', row: 'User', column: 'entry' }),
  node({ id: 'UserService', lane: 'Service', row: 'User' }),
  node({ id: 'IUserService', lane: 'Service', row: 'User', typeKind: 'interface' }),
  node({ id: 'ProductService', lane: 'Service', row: 'Product' }),
  node({ id: 'Repository`1', lane: null, row: 'Other', column: 'data' }),
];

describe('layoutMap', () => {
  it('has three fixed columns and no Unassigned, even for a laneless node', () => {
    const { columns } = layoutMap(mapOf(base));
    expect(columns.map((c) => c.label)).toEqual(['Entry', 'Logic', 'Data']);
    expect(columns.map((c) => c.column)).toEqual(['entry', 'logic', 'data']);
    expect(columns.map((c) => c.role)).toEqual(['entry', 'orchestration', 'data-access']);
    expect(columns.map((c) => c.x)).toEqual([0, LANE_W, 2 * LANE_W]);
  });

  it('takes its columns from the map, in map order, with the map labels and roles', () => {
    const clean: ArchitectureMap = {
      ...mapOf([
        node({ id: 'OrdersController', lane: 'Controller', row: 'User', column: 'presentation' }),
        node({ id: 'Order', lane: null, row: 'User', column: 'domain' }),
        node({ id: 'OrderRepository', lane: 'Repository', row: 'User', column: 'infrastructure' }),
      ]),
      style: { id: 'clean', displayName: 'Clean Architecture', reason: 'Projects A.Application, A.Domain' },
      columns: CLEAN_COLUMNS,
    };
    const { columns, nodes } = layoutMap(clean);
    expect(columns).toEqual([
      { column: 'presentation', label: 'Presentation', role: 'entry', x: 0, width: LANE_W, across: 1 },
      { column: 'application', label: 'Application', role: 'orchestration', x: LANE_W, width: LANE_W, across: 1 },
      { column: 'domain', label: 'Domain', role: 'model', x: 2 * LANE_W, width: LANE_W, across: 1 },
      { column: 'infrastructure', label: 'Infrastructure', role: 'data-access', x: 3 * LANE_W, width: LANE_W, across: 1 },
    ]);
    expect(nodes.find((n) => n.id === 'Order')!.columnIndex).toBe(2);
    expect(nodes.find((n) => n.id === 'OrderRepository')!.x).toBe(3 * LANE_W + (LANE_W - NODE_W) / 2);
    expect(kindsOfColumn(clean, 'infrastructure')).toContain('Repository');
  });

  it('places a node by its column, not its lane', () => {
    const m = mapOf([node({ id: 'Odd', lane: 'Controller', row: 'User', column: 'data' })]);
    const odd = layoutMap(m).nodes[0]!;
    expect(odd.x).toBe(2 * LANE_W + (LANE_W - NODE_W) / 2);
  });

  it('orders a cell: interfaces, then lane order, then name', () => {
    const m = mapOf([
      node({ id: 'Zed', lane: 'Service' }), node({ id: 'Abe', lane: 'Policy' }),
      node({ id: 'Mid', lane: 'Handler' }), node({ id: 'Bob', lane: 'Service' }),
      node({ id: 'IZ', lane: 'Policy', typeKind: 'interface' }),
    ]);
    const ys = new Map(layoutMap(m).nodes.map((n) => [n.id, n.y]));
    const order = [...ys.keys()].sort((a, b) => ys.get(a)! - ys.get(b)!);
    expect(order).toEqual(['IZ', 'Bob', 'Zed', 'Mid', 'Abe']);
  });

  it('kindsOfColumn lists kinds by where their nodes sit, empty kinds by role, ties to logic', () => {
    const m = mapOf([
      node({ id: 'S1', lane: 'Service' }),
      node({ id: 'H1', lane: 'Handler', column: 'logic' }),
      node({ id: 'R1', lane: 'Repository', column: 'data' }),
      node({ id: 'C1', lane: 'Controller', column: 'entry' }),
      node({ id: 'T1', lane: 'Policy', column: 'entry' }), node({ id: 'T2', lane: 'Policy', column: 'logic' }),
    ]);
    expect(kindsOfColumn(m, 'logic')).toEqual(['Service', 'Handler', 'Policy']);
    expect(kindsOfColumn(m, 'entry')).toEqual(['Controller']);
    expect(kindsOfColumn(m, 'data')).toEqual(['Repository']);
    // an entry-vs-data tie goes to Logic only, as core's plannedColumn does
    const tie = mapOf([node({ id: 'P1', lane: 'Policy', column: 'entry' }), node({ id: 'P2', lane: 'Policy', column: 'data' })]);
    expect(kindsOfColumn(tie, 'logic')).toContain('Policy');
    expect(kindsOfColumn(tie, 'entry')).not.toContain('Policy');
    expect(kindsOfColumn(tie, 'data')).not.toContain('Policy');
    expect(kindsOfColumn(mapOf([]), 'logic')).toEqual(['Service', 'Handler', 'Policy']);
    expect(kindsOfColumn(mapOf([]), 'data')).toEqual(['Repository']);
  });

  it('stacks a cell vertically with interfaces first', () => {
    const { nodes } = layoutMap(mapOf(base));
    const iface = nodes.find((n) => n.id === 'IUserService')!;
    const impl = nodes.find((n) => n.id === 'UserService')!;
    expect(iface.x).toBe(impl.x);
    expect(iface.x).toBe(LANE_W + (LANE_W - NODE_W) / 2);
    expect(impl.y - iface.y).toBe(NODE_H + GAP);
  });

  it('wraps a crowded cell up to 3 across and widens only that column', () => {
    const crowd = Array.from({ length: 9 }, (_, i) => node({ id: `P${i}Service`, lane: 'Service', row: 'Product' }));
    const { columns, nodes, rows } = layoutMap(mapOf([...base, ...crowd]));
    // Product/logic holds 10 cards → ceil(10/4) = 3 across
    expect(columns.map((c) => c.across)).toEqual([1, 3, 1]);
    expect(columns[1]!.width).toBe(3 * NODE_W + 2 * GAP + (LANE_W - NODE_W));
    expect(columns[2]!.x).toBe(LANE_W + columns[1]!.width);
    const first = nodes.find((n) => n.id === 'P0Service')!;
    const second = nodes.find((n) => n.id === 'P1Service')!;
    expect(second.x - first.x).toBe(NODE_W + GAP);
    expect(second.y).toBe(first.y);
    expect(rows.find((r) => r.name === 'Product')!.height).toBe(ROW_PAD * 2 + 4 * (NODE_H + GAP) - GAP);
  });

  it('caps a cell at 3 across', () => {
    const crowd = Array.from({ length: 30 }, (_, i) => node({ id: `P${String(i).padStart(2, '0')}Service`, lane: 'Service', row: 'Product' }));
    const { columns, rows } = layoutMap(mapOf([...base, ...crowd]));
    expect(columns[1]!.across).toBe(3);
    expect(rows.find((r) => r.name === 'Product')!.height).toBe(ROW_PAD * 2 + 11 * (NODE_H + GAP) - GAP);
  });

  it('never overlaps nodes', () => {
    const crowd = Array.from({ length: 30 }, (_, i) => node({
      id: `X${i}`, lane: i % 2 ? 'Repository' : null, row: i % 3 ? 'User' : 'Other', column: (['entry', 'logic', 'data'] as const)[i % 3],
      ...(i % 3 === 0 ? { typeKind: 'record' } : {}),
    }));
    const plain = (n: MapNode): PlanningNode => ({ ...n, planned: null, plannedMethodCount: 0, missing: false });
    const m = mapOf([...base, ...crowd], ['Product', 'User', 'Other', 'Order']);
    const pm = {
      ...m, nodes: m.nodes.map(plain), edges: [], plannedRows: [{ name: 'Order', slug: 'order' }],
      rows: m.rows,
    } as PlanningMap;
    const orderDtos = Array.from({ length: 9 }, (_, i) => plain(node({ id: `OrderDto${i}`, typeKind: 'record', row: 'Order', column: 'logic' })));
    const orderCards = Array.from({ length: 5 }, (_, i) => plain(node({ id: `OrderSvc${i}`, lane: 'Service', row: 'Order', column: 'logic', methods: [{ name: 'Do' } as MapNode['methods'][number]] })));
    pm.nodes = [...pm.nodes, ...orderDtos, ...orderCards];
    const { nodes, chips, slots } = layoutMap(pm, chipIdsOf(pm.nodes, []));
    expect(chips.length).toBeGreaterThan(0);
    expect(chips.some((c) => pm.nodes.find((n) => n.id === c.id)!.row === 'Order')).toBe(true);
    expect(slots.length).toBeGreaterThan(0);
    const boxes = [
      ...nodes.map((n) => ({ id: n.id, x: n.x, y: n.y, w: NODE_W, h: NODE_H })),
      ...chips.map((c) => ({ id: c.id, x: c.x, y: c.y, w: c.width, h: CHIP_H })),
      ...slots.map((s) => ({ id: `slot ${s.row}/${s.column}`, x: s.x, y: s.y, w: NODE_W, h: NODE_H })),
    ];
    for (const a of boxes) for (const b of boxes) {
      if (a === b) continue;
      const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      expect(overlap, `${a.id} overlaps ${b.id}`).toBe(false);
    }
  });

  it('leaves one extra empty slot in planned rows', () => {
    const planned = (id: string, lane: string): PlanningNode => ({
      ...node({ id, lane, row: 'Order' }), planned: { slug: 'order', componentId: id, interfaceName: null },
      plannedMethodCount: 0, missing: false,
    });
    const plain = (n: MapNode): PlanningNode => ({ ...n, planned: null, plannedMethodCount: 0, missing: false });
    const m = mapOf([...base.map(plain), planned('A', 'Service'), planned('B', 'Service')], ['User', 'Order']);
    const pm: PlanningMap = {
      ...m, nodes: m.nodes as PlanningNode[], edges: [], plannedRows: [{ name: 'Order', slug: 'order' }],
    };
    const { rows, slots, nodes } = layoutMap(pm);
    const order = rows.find((r) => r.name === 'Order')!;
    expect(order.height).toBe(ROW_PAD * 2 + 3 * (NODE_H + GAP) - GAP);
    // unplanned rows are unchanged and get no slot
    expect(rows.find((r) => r.name === 'User')!.height).toBe(ROW_PAD * 2 + 2 * (NODE_H + GAP) - GAP);
    expect(slots.map((s) => s.column)).toEqual(['entry', 'logic', 'data']);
    expect(slots.find((s) => s.column === 'logic')!.kinds).toEqual(['Service', 'Handler', 'Policy']);
    expect(slots.every((s) => s.slug === 'order' && s.row === 'Order')).toBe(true);
    // the slot sits below the cell's nodes
    const b = nodes.find((n) => n.id === 'B')!;
    expect(slots.find((s) => s.column === 'logic')).toMatchObject({ x: b.x, y: b.y + NODE_H + GAP });
    expect(slots.find((s) => s.column === 'entry')!.y).toBe(order.y + ROW_PAD);
  });

  it('gives an empty plan row a "+" slot in every column', () => {
    const plain = (n: MapNode): PlanningNode => ({ ...n, planned: null, plannedMethodCount: 0, missing: false });
    const m = mapOf(base.slice(0, 4), ['Product', 'User']);
    const pm: PlanningMap = {
      ...m, rows: [...m.rows, { name: 'Order' }], nodes: m.nodes.map(plain), edges: [],
      plannedRows: [{ name: 'Order', slug: 'order' }],
    };
    const { rows, slots } = layoutMap(pm);
    const order = rows.find((r) => r.name === 'Order')!;
    expect(order.height).toBe(ROW_PAD * 2 + NODE_H);
    expect(slots).toHaveLength(3);
    expect(slots.map((s) => s.y)).toEqual([order.y + ROW_PAD, order.y + ROW_PAD, order.y + ROW_PAD]);
    expect(slots.map((s) => s.x)).toEqual([0, 1, 2].map((c) => c * LANE_W + (LANE_W - NODE_W) / 2));
  });

  it('adds a planned row missing from rows after the others', () => {
    const { rows, slots } = layoutMap({ ...mapOf(base.slice(0, 4), ['Product', 'User']), plannedRows: [{ name: 'Order', slug: 'order' }] });
    expect(rows.map((r) => r.name)).toEqual(['Product', 'User', 'Order']);
    expect(slots).toHaveLength(3);
  });
});

describe('chips', () => {
  const dto = (id: string, row = 'User', column = 'logic') => node({ id, row, column, typeKind: 'record', lane: null });

  it('chipIdsOf picks method-less non-interfaces, not violated, mapped through copies', () => {
    const nodes = [
      dto('UserDto'), dto('OrderStatus'), node({ id: 'IUserService', typeKind: 'interface' }),
      node({ id: 'UserService', methods: [{ name: 'Get' } as MapNode['methods'][number]] }), dto('BadDto'), dto('UserDto@Product'),
    ];
    const chips = chipIdsOf(nodes, [{ from: 'BadDto', to: 'UserService' }], new Map([['UserDto@Product', 'UserDto']]));
    expect([...chips].sort()).toEqual(['OrderStatus', 'UserDto', 'UserDto@Product']);
  });

  it('chipIdsOf keeps a class a card when a hidden interface of it is violated', () => {
    const nodes = [dto('GetUserQuery'), dto('Other')];
    const ifaces = new Map([['GetUserQuery', [{ id: 'IQuery' }]], ['Other', [{ id: 'IOther' }]]]);
    const chips = chipIdsOf(nodes, [{ from: 'X', to: 'IQuery' }], undefined, undefined, ifaces);
    expect([...chips]).toEqual(['Other']);
  });

  it('chipIdsOf keeps the end of a planned edge a card, not a chip', () => {
    const nodes = [dto('PlannedTarget'), dto('UsedDto'), dto('Copy@Product')];
    const edges = [
      { from: 'Svc', to: 'PlannedTarget', kind: 'planned' },
      { from: 'Svc', to: 'UsedDto', kind: 'uses' },
      { from: 'Svc', to: 'Copy', kind: 'planned' },
    ];
    const chips = chipIdsOf(nodes, [], new Map([['Copy@Product', 'Copy']]), edges);
    expect([...chips]).toEqual(['UsedDto']);
  });

  it('lays chips in a strip under the cell cards, not as cards', () => {
    // `base`'s UserService has no methods, so it would itself be a chip: give it one to stay a card.
    const service = node({ id: 'UserService', lane: 'Service', methods: [{ name: 'Get' } as MapNode['methods'][number]] });
    const m = mapOf([...base.filter((n) => n.id !== 'UserService'), service, dto('UserDto'), dto('UserQuery')]);
    const { nodes, chips, rows } = layoutMap(m, chipIdsOf(m.nodes, []));
    expect(nodes.map((n) => n.id)).not.toContain('UserDto');
    const impl = nodes.find((n) => n.id === 'UserService')!;
    const a = chips.find((c) => c.id === 'UserDto')!;
    const b = chips.find((c) => c.id === 'UserQuery')!;
    expect(a).toMatchObject({ x: impl.x, y: impl.y + NODE_H + GAP, columnIndex: 1 });
    expect(b.y).toBe(a.y);
    expect(b.x).toBe(a.x + a.width + CHIP_GAP);
    expect(rows.find((r) => r.name === 'User')!.height).toBe(ROW_PAD * 2 + 2 * (NODE_H + GAP) + CHIP_H);
  });

  it('gives a cell of only chips a band tall enough for them', () => {
    const m = mapOf([dto('ADto', 'Product', 'data')], ['Product']);
    const { chips, rows } = layoutMap(m, chipIdsOf(m.nodes, []));
    expect(chips[0]!.y).toBe(rows[0]!.y + ROW_PAD);
    expect(rows[0]!.height).toBe(ROW_PAD * 2 + CHIP_H);
  });

  it('caps a chip at its cell width and wraps the strip', () => {
    expect(chipWidth('X'.repeat(200), 'record', NODE_W)).toBe(NODE_W);
    expect(chipWidth('UserDto', 'record', NODE_W)).toBeGreaterThan(chipWidth('UserDto', '', NODE_W));
    expect(chipTag({ kind: null, typeKind: 'record' })).toBe('record');
    expect(chipTag({ kind: 'Dto', typeKind: 'record' })).toBe('Dto');
    const many = Array.from({ length: 12 }, (_, i) => dto(`Dto${i}Long`));
    const m = mapOf(many, ['User']);
    const { chips } = layoutMap(m, chipIdsOf(m.nodes, []));
    const lines = new Set(chips.map((c) => c.y));
    expect(lines.size).toBeGreaterThan(1);
    for (const c of chips) expect(c.x + c.width).toBeLessThanOrEqual(LANE_W + (LANE_W - NODE_W) / 2 + NODE_W);
  });
});

describe('edgeHandles', () => {
  const at = (columnIndex: number, y: number) => ({ id: '', x: 0, y, columnIndex, rowIndex: 0 });
  it('joins cards of the same column top to bottom, downward', () => {
    expect(edgeHandles(at(1, 100), at(1, 200), true)).toEqual({ sourceHandle: 's-bottom', targetHandle: 't-top' });
  });
  it('joins cards of the same column bottom to top, upward', () => {
    expect(edgeHandles(at(1, 200), at(1, 100), true)).toEqual({ sourceHandle: 's-top', targetHandle: 't-bottom' });
  });
  it('brackets cards of the same column with cards between them on the right side', () => {
    expect(edgeHandles(at(1, 100), at(1, 400), false)).toEqual({ sourceHandle: 's-right', targetHandle: 't-right' });
  });
  it('keeps links across columns side to side', () => {
    expect(edgeHandles(at(0, 100), at(1, 100), false)).toEqual({ sourceHandle: 's-right', targetHandle: 't-left' });
  });
  it('joins cards side by side in one cell from the facing sides', () => {
    const p = (x: number, y: number) => ({ columnIndex: 1, x, y });
    expect(edgeHandles(p(0, 100), p(300, 100), false)).toEqual({ sourceHandle: 's-right', targetHandle: 't-left' });
    expect(edgeHandles(p(300, 100), p(0, 166), false)).toEqual({ sourceHandle: 's-left', targetHandle: 't-right' });
  });
  it('joins a link back to an earlier column from the left side to the right side', () => {
    expect(edgeHandles(at(2, 100), at(1, 300), false)).toEqual({ sourceHandle: 's-left', targetHandle: 't-right' });
  });
});

describe('columnStackIndex', () => {
  it('numbers the cards of each column top to bottom', () => {
    const p = (id: string, columnIndex: number, y: number) => ({ id, x: 0, y, columnIndex, rowIndex: 0 });
    const idx = columnStackIndex([p('b', 0, 200), p('a', 0, 100), p('c', 1, 50), p('d', 0, 300)]);
    expect([idx.get('a'), idx.get('b'), idx.get('d'), idx.get('c')]).toEqual([0, 1, 2, 0]);
  });
  it('stacks each grid column of a cell separately', () => {
    const p = (id: string, x: number, y: number) => ({ id, x, y, columnIndex: 0, rowIndex: 0 });
    const idx = columnStackIndex([p('a', 0, 100), p('b', 300, 100), p('c', 0, 166)]);
    expect([idx.get('a'), idx.get('c'), idx.get('b')]).toEqual([0, 1, 0]);
  });
});
