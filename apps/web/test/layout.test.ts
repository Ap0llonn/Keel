import { describe, expect, it } from 'vitest';
import type { ArchitectureMap, MapNode, PlanningMap, PlanningNode } from '@slice-planner/core';
import { GAP, HEADER_H, LANE_W, layoutMap, NODE_H, NODE_W, ROW_PAD } from '../lib/layout';

function node(p: Partial<MapNode> & { id: string }): MapNode {
  return {
    name: p.id, kind: p.lane ?? null, lane: null, row: 'User', typeKind: 'class', file: `${p.id}.cs`,
    methods: [], properties: [], dependencies: [], ...p,
  };
}

function mapOf(nodes: MapNode[], rows = ['Product', 'User', 'Other']): ArchitectureMap {
  return {
    schemaVersion: 2, generatedAt: '', solutionPath: 'A.sln', diagnostics: [], edges: [],
    lanes: [
      { kind: 'Controller', role: 'entry', depth: 0 },
      { kind: 'Supervisor', role: 'orchestration', depth: 1 },
      { kind: 'Repository', role: 'data-access', depth: 2 },
    ],
    rows: rows.map((name) => ({ name })),
    nodes,
  };
}

const base = [
  node({ id: 'UsersController', lane: 'Controller', row: 'User' }),
  node({ id: 'UserSupervisor', lane: 'Supervisor', row: 'User' }),
  node({ id: 'IUserSupervisor', lane: 'Supervisor', row: 'User', typeKind: 'interface' }),
  node({ id: 'ProductSupervisor', lane: 'Supervisor', row: 'Product' }),
  node({ id: 'Repository`1', lane: null, row: 'Other' }),
];

describe('layoutMap', () => {
  it('orders columns by lane and adds Unassigned last when used', () => {
    const { columns } = layoutMap(mapOf(base));
    expect(columns.map((c) => c.name)).toEqual(['Controller', 'Supervisor', 'Repository', 'Unassigned']);
    expect(columns.map((c) => c.x)).toEqual([0, LANE_W, 2 * LANE_W, 3 * LANE_W]);
    expect(layoutMap(mapOf(base.slice(0, 4))).columns.map((c) => c.name)).not.toContain('Unassigned');
  });

  it('stacks a cell vertically with interfaces first', () => {
    const { nodes } = layoutMap(mapOf(base));
    const iface = nodes.find((n) => n.id === 'IUserSupervisor')!;
    const impl = nodes.find((n) => n.id === 'UserSupervisor')!;
    expect(iface.x).toBe(impl.x);
    expect(iface.x).toBe(LANE_W + (LANE_W - NODE_W) / 2);
    expect(impl.y - iface.y).toBe(NODE_H + GAP);
  });

  it('grows row bands to fit the fullest cell', () => {
    const crowd = Array.from({ length: 30 }, (_, i) => node({ id: `P${String(i).padStart(2, '0')}Supervisor`, lane: 'Supervisor', row: 'Product' }));
    const { rows } = layoutMap(mapOf([...base, ...crowd]));
    const product = rows.find((r) => r.name === 'Product')!;
    const user = rows.find((r) => r.name === 'User')!;
    expect(product.y).toBe(HEADER_H);
    expect(product.height).toBe(ROW_PAD * 2 + 31 * (NODE_H + GAP) - GAP);
    expect(user.y).toBe(product.y + product.height);
  });

  it('never overlaps nodes', () => {
    const crowd = Array.from({ length: 30 }, (_, i) => node({ id: `X${i}`, lane: i % 2 ? 'Repository' : null, row: i % 3 ? 'User' : 'Other' }));
    const { nodes } = layoutMap(mapOf([...base, ...crowd]));
    for (const a of nodes) for (const b of nodes) {
      if (a === b) continue;
      const overlap = a.x < b.x + NODE_W && b.x < a.x + NODE_W && a.y < b.y + NODE_H && b.y < a.y + NODE_H;
      expect(overlap, `${a.id} overlaps ${b.id}`).toBe(false);
    }
  });

  it('leaves one extra empty slot in planned rows', () => {
    const planned = (id: string, lane: string): PlanningNode => ({
      ...node({ id, lane, row: 'Order' }), planned: { slug: 'order', componentId: id, interfaceName: null },
      plannedMethodCount: 0, missing: false,
    });
    const plain = (n: MapNode): PlanningNode => ({ ...n, planned: null, plannedMethodCount: 0, missing: false });
    const m = mapOf([...base.map(plain), planned('A', 'Supervisor'), planned('B', 'Supervisor')], ['User', 'Order']);
    const pm: PlanningMap = { ...m, nodes: m.nodes as PlanningNode[], edges: [] };
    const { rows } = layoutMap(pm);
    expect(rows.find((r) => r.name === 'Order')!.height).toBe(ROW_PAD * 2 + 3 * (NODE_H + GAP) - GAP);
    // unplanned rows are unchanged
    expect(rows.find((r) => r.name === 'User')!.height).toBe(ROW_PAD * 2 + 2 * (NODE_H + GAP) - GAP);
  });
});
