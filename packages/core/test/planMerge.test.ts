import { describe, expect, it } from 'vitest';
import {
  connect, createSlicePlan, focusMap, mergePlansIntoMap, planMethodOnExisting, plannedNodeId, sliceSlug,
  type EditContext, type Plan,
} from '../src/index.js';
import { now, setup } from './planFixture.js';

const REPO = 'CleanApi.Infrastructure.Repositories.UserRepository';

function fixture() {
  const { map, conventions } = setup();
  const ctx: EditContext = { map, conventions, otherPlans: [], now };
  let plan = createSlicePlan({ slice: 'Order', ops: ['get', 'create'], now }, map, conventions, []);
  const dto = plan.components.find((c) => c.name === 'OrderDto')!;
  const repo = plan.components.find((c) => c.name === 'OrderRepository')!;
  plan = connect(plan, repo.id, dto.id, 'returns', ctx);
  plan = connect(plan, repo.id, REPO, null, ctx);
  plan = planMethodOnExisting(plan, REPO, ctx);
  return { map, conventions, plan };
}

describe('mergePlansIntoMap', () => {
  it('adds one row per plan before Other and planned nodes with derived files', () => {
    const { map, conventions, plan } = fixture();
    expect(mergePlansIntoMap(map, [plan], conventions).rows.map((r) => r.name)).toEqual(['Product', 'User', 'Order']);
    const other = { ...map.nodes[0]!, id: 'Loose', row: 'Other' };
    const withOther = { ...map, rows: [...map.rows, { name: 'Other' }], nodes: [...map.nodes, other] };
    const pm = mergePlansIntoMap(withOther, [plan], conventions);
    expect(pm.rows.map((r) => r.name)).toEqual(['Product', 'User', 'Order', 'Other']);
    const repo = pm.nodes.find((n) => n.name === 'OrderRepository')!;
    expect(repo.id).toBe(plannedNodeId('order', plan.components.find((c) => c.name === 'OrderRepository')!.id));
    expect(repo).toMatchObject({ row: 'Order', lane: 'Repository', methods: [], planned: { slug: sliceSlug('Order') } });
    expect(repo.file).toMatch(/OrderRepository\.cs$/);
    expect(pm.nodes.find((n) => n.id === REPO)).toMatchObject({ planned: null, plannedMethodCount: 1, missing: false });
    expect(pm.nodes.find((n) => n.name === 'UserSupervisor')!.plannedMethodCount).toBe(0);
  });

  it('maps connections to planned edges', () => {
    const { map, conventions, plan } = fixture();
    const pm = mergePlansIntoMap(map, [plan], conventions);
    const planned = pm.edges.filter((e) => e.kind === 'planned');
    expect(planned).toHaveLength(plan.connections.length);
    expect(planned.find((e) => e.to === REPO)).toMatchObject({ payload: null });
    expect(planned.find((e) => e.payload === 'returns')!.to).toMatch(/^plan:order:/);
  });

  it('marks references to removed types as missing without throwing', () => {
    const { map, conventions, plan } = fixture();
    const pm = mergePlansIntoMap({ ...map, nodes: map.nodes.filter((n) => n.id !== REPO) }, [plan], conventions);
    expect(pm.nodes.find((n) => n.id === REPO)).toMatchObject({ missing: true, lane: null, row: 'Order' });
  });

  it('focuses on one plan', () => {
    const { map, conventions, plan } = fixture();
    const pm = mergePlansIntoMap(map, [plan], conventions);
    const f = focusMap(pm, 'order');
    expect(f.rows.map((r) => r.name)).toEqual(['User', 'Order']);
    expect(f.nodes.some((n) => n.id === REPO)).toBe(true);
    expect(f.nodes.some((n) => n.row === 'Product')).toBe(false);
    expect(f.nodes.filter((n) => n.row === 'User').map((n) => n.id)).toEqual([REPO]);
    expect(f.edges.every((e) => f.nodes.some((n) => n.id === e.from) && f.nodes.some((n) => n.id === e.to))).toBe(true);
    expect(f.edges.some((e) => e.kind === 'planned')).toBe(true);
  });

  it('lists plan rows by name, so an empty plan keeps its row, also in focus', () => {
    const { map, conventions, plan } = fixture();
    const empty: Plan = { ...plan, slice: 'Invoice', components: [], connections: [] };
    const pm = mergePlansIntoMap(map, [plan, empty], conventions);
    expect(pm.plannedRows).toEqual([{ name: 'Invoice', slug: 'invoice' }, { name: 'Order', slug: 'order' }]);
    expect(pm.rows.map((r) => r.name)).toContain('Invoice');
    expect(pm.nodes.some((n) => n.row === 'Invoice')).toBe(false);
    const f = focusMap(pm, 'invoice');
    expect(f.rows.map((r) => r.name)).toEqual(['Invoice']);
    expect(f.plannedRows).toEqual([{ name: 'Invoice', slug: 'invoice' }]);
    expect(f.nodes).toEqual([]);
  });

  it('keeps the identity of existing nodes a plan edit does not touch', () => {
    const { map, conventions, plan } = fixture();
    const first = mergePlansIntoMap(map, [plan], conventions);
    const repo = plan.components.find((c) => c.name === 'OrderRepository')!;
    const edited: Plan = {
      ...plan,
      components: plan.components.map((c) => (c.id === repo.id ? { ...c, name: 'OrderStore' } : c)),
    };
    const second = mergePlansIntoMap(map, [edited], conventions);
    const existing = map.nodes.map((n) => n.id);
    for (const id of existing) {
      expect(second.nodes.find((n) => n.id === id)).toBe(first.nodes.find((n) => n.id === id));
    }
    expect(second.nodes.find((n) => n.id === REPO)).toMatchObject({ plannedMethodCount: 1, methodsFrom: ['order'] });

    const more = planMethodOnExisting(edited, REPO, { map, conventions, otherPlans: [], now });
    const third = mergePlansIntoMap(map, [more], conventions);
    expect(third.nodes.find((n) => n.id === REPO)).not.toBe(second.nodes.find((n) => n.id === REPO));
    expect(third.nodes.find((n) => n.id === REPO)!.plannedMethodCount).toBe(2);
    const untouched = existing.filter((id) => id !== REPO);
    for (const id of untouched) expect(third.nodes.find((n) => n.id === id)).toBe(first.nodes.find((n) => n.id === id));
  });
});
