import { describe, expect, it } from 'vitest';
import {
  connect, createSlicePlan, planDetails, focusMap, mergePlansIntoMap, planMethodOnExisting, plannedNodeId, sliceSlug,
  plannedColumn, planRow, tieColumn, buildArchitectureMap, inferConventions, type Conventions, type ArchitectureMap, type EditContext, type MapNode, type Plan, type TypeFact,
} from '../src/index.js';
import { chainFacts } from './fixtures.js';
import { folderAppFacts } from './folderAppFixture.js';
import { makeType } from './helpers.js';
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

/** The Order slice's types as re-analysis finds them once implemented. */
const orderTypes: Record<string, TypeFact> = {
  OrdersController: makeType({
    name: 'OrdersController', id: 'CleanApi.Api.Controllers.OrdersController', namespace: 'CleanApi.Api.Controllers',
    project: 'CleanApi.Api', file: 'src/CleanApi.Api/Controllers/OrdersController.cs',
    baseType: 'Microsoft.AspNetCore.Mvc.ControllerBase', attributes: ['ApiController', 'Route'],
    constructorDependencies: ['CleanApi.Application.Supervisors.OrderSupervisor'],
  }),
  OrderSupervisor: makeType({
    name: 'OrderSupervisor', id: 'CleanApi.Application.Supervisors.OrderSupervisor',
    namespace: 'CleanApi.Application.Supervisors', project: 'CleanApi.Application',
    file: 'src/CleanApi.Application/Supervisors/OrderSupervisor.cs',
    references: ['CleanApi.Application.Dtos.OrderDto'],
  }),
  OrderRepository: makeType({
    name: 'OrderRepository', id: 'CleanApi.Infrastructure.Repositories.OrderRepository',
    namespace: 'CleanApi.Infrastructure.Repositories', project: 'CleanApi.Infrastructure',
    file: 'src/CleanApi.Infrastructure/Repositories/OrderRepository.cs', references: ['CleanApi.Domain.Entities.Order'],
  }),
  OrderDto: makeType({
    name: 'OrderDto', id: 'CleanApi.Application.Dtos.OrderDto', kind: 'record', namespace: 'CleanApi.Application.Dtos',
    project: 'CleanApi.Application', file: 'src/CleanApi.Application/Dtos/OrderDto.cs',
  }),
  Order: makeType({
    name: 'Order', id: 'CleanApi.Domain.Entities.Order', namespace: 'CleanApi.Domain.Entities',
    project: 'CleanApi.Domain', file: 'src/CleanApi.Domain/Entities/Order.cs',
  }),
};
const SUPERVISOR = 'CleanApi.Application.Supervisors.OrderSupervisor';
const reanalysed = (names: string[]) => setup(names.map((n) => orderTypes[n]!)).map;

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

  it('carries each component status onto its planned node', () => {
    const { map, conventions, plan } = fixture();
    const sup = plan.components.find((c) => c.name === 'OrderSupervisor')!;
    const marked: Plan = {
      ...plan, components: plan.components.map((c) => (c.id === sup.id ? { ...c, status: 'in_progress' as const } : c)),
    };
    const pm = mergePlansIntoMap(map, [marked], conventions);
    expect(pm.nodes.find((n) => n.id === plannedNodeId('order', sup.id))!.planned)
      .toMatchObject({ slug: 'order', componentId: sup.id, status: 'in_progress' });
    expect(pm.nodes.find((n) => n.name === 'OrderDto')!.planned!.status).toBe('planned');
    expect(pm.nodes.find((n) => n.id === plannedNodeId('order', sup.id))!.folded).toBeNull();
    expect(pm.nodes.find((n) => n.id === REPO)!.folded).toBeNull();
  });

  it('folds a planned component onto the real node once its class exists', () => {
    const { conventions, plan } = fixture();
    const sup = plan.components.find((c) => c.name === 'OrderSupervisor')!;
    const ctrl = plan.components.find((c) => c.name === 'OrdersController')!;
    const marked: Plan = {
      ...plan, components: plan.components.map((c) => (c.id === sup.id ? { ...c, status: 'implemented' as const } : c)),
    };
    const pm = mergePlansIntoMap(reanalysed(['OrderSupervisor']), [marked], conventions);
    expect(pm.nodes.some((n) => n.id === plannedNodeId('order', sup.id))).toBe(false);
    expect(pm.nodes.filter((n) => n.name === 'OrderSupervisor')).toHaveLength(1);
    expect(pm.nodes.find((n) => n.id === SUPERVISOR)).toMatchObject({
      planned: null, folded: { slug: 'order', componentId: sup.id, status: 'implemented' },
    });
    const planned = pm.edges.filter((e) => e.kind === 'planned');
    expect(planned).toContainEqual(expect.objectContaining({ from: plannedNodeId('order', ctrl.id), to: SUPERVISOR }));
    expect(planned.every((e) => pm.nodes.some((n) => n.id === e.from) && pm.nodes.some((n) => n.id === e.to))).toBe(true);
    expect(pm.plannedRows).toEqual([{ name: 'Order', slug: 'order' }]);

    // The fold is part of the identity cache key: same fold, same object; a new status, a new object.
    const map = reanalysed(['OrderSupervisor']);
    const real = (p: Plan) => mergePlansIntoMap(map, [p], conventions).nodes.find((n) => n.id === SUPERVISOR)!;
    const done: Plan = {
      ...marked, components: marked.components.map((c) => (c.id === sup.id ? { ...c, status: 'done' as const } : c)),
    };
    expect(real(marked)).toBe(real(marked));
    expect(real(done)).not.toBe(real(marked));
    expect(real(done).folded!.status).toBe('done');
  });

  it('focus on a fully folded plan leaves out other plans that connect to its nodes', () => {
    const { conventions, plan } = fixture();
    const map = reanalysed(Object.keys(orderTypes));
    const ctx: EditContext = { map, conventions, otherPlans: [], now };
    let invoice = createSlicePlan({ slice: 'Invoice', ops: ['get'], now }, map, conventions, []);
    const invSup = invoice.components.find((c) => c.kind === 'Supervisor')!;
    invoice = connect(invoice, invSup.id, SUPERVISOR, null, ctx);
    const pm = mergePlansIntoMap(map, [invoice, plan], conventions);
    const f = focusMap(pm, 'order');
    expect(f.nodes.some((n) => n.id === SUPERVISOR)).toBe(true);
    expect(f.nodes.some((n) => n.planned?.slug === 'invoice')).toBe(false);
    expect(f.rows.map((r) => r.name)).not.toContain('Invoice');
  });

  it('drops planned edges a real dependency already draws, and the row of a fully folded plan', () => {
    const { conventions, plan } = fixture();
    const map = reanalysed(Object.keys(orderTypes));
    const pm = mergePlansIntoMap(map, [plan], conventions);
    expect(pm.nodes.some((n) => n.id.startsWith('plan:'))).toBe(false);
    for (const c of plan.components.filter((x) => x.origin === 'new')) {
      expect(pm.nodes.filter((n) => n.folded?.componentId === c.id)).toHaveLength(1);
    }
    const dto = 'CleanApi.Application.Dtos.OrderDto';
    expect(map.edges).toContainEqual({ from: SUPERVISOR, to: dto, kind: 'uses' });
    expect(pm.edges.filter((e) => e.from === SUPERVISOR && e.to === dto)).toEqual([{ from: SUPERVISOR, to: dto, kind: 'uses' }]);
    expect(pm.edges.filter((e) => e.kind === 'planned').every((e) => e.from !== e.to)).toBe(true);
    expect(pm.plannedRows).toEqual([]);

    const f = focusMap(pm, 'order');
    const folded = pm.nodes.filter((n) => n.folded?.slug === 'order').map((n) => n.id);
    expect(folded).toHaveLength(5);
    for (const id of folded) expect(f.nodes.some((n) => n.id === id)).toBe(true);
    expect(f.nodes.some((n) => n.id === REPO)).toBe(true);
    expect(f.nodes.some((n) => n.row === 'Product')).toBe(false);
  });

  it('folds a class onto one plan only, the first in order', () => {
    const { conventions, plan } = fixture();
    const twin: Plan = { ...plan, slice: 'Order2' };
    const pm = mergePlansIntoMap(reanalysed(['OrderSupervisor']), [twin, plan], conventions);
    const sup = plan.components.find((c) => c.name === 'OrderSupervisor')!;
    expect(pm.nodes.find((n) => n.id === SUPERVISOR)!.folded!.slug).toBe('order');
    expect(pm.nodes.some((n) => n.id === plannedNodeId('order2', sup.id))).toBe(true);
  });

  it('counts only pending planned methods not already on the node', () => {
    const { map, conventions, plan } = fixture();
    const existing = plan.components.find((c) => c.origin === 'existing' && c.name === REPO)!;
    const base = existing.methods[0]!;
    const withMethods = (methods: Plan['components'][number]['methods']): Plan => ({
      ...plan, components: plan.components.map((c) => (c.id === existing.id ? { ...c, methods } : c)),
    });
    const done = { ...base, id: 'm-done', name: 'ArchiveAsync', status: 'done' as const };
    const present = { ...base, id: 'm-present', name: 'FindAsync' };
    const pending = { ...base, id: 'm-pending', name: 'PurgeAsync' };
    const two = mergePlansIntoMap(map, [withMethods([done, present])], conventions);
    expect(two.nodes.find((n) => n.id === REPO)).toMatchObject({ plannedMethodCount: 0, methodsFrom: ['order'] });
    const three = mergePlansIntoMap(map, [withMethods([done, present, pending])], conventions);
    expect(three.nodes.find((n) => n.id === REPO)!.plannedMethodCount).toBe(1);
  });

  it('does not redraw a planned edge a real dependency on the implemented interface already draws', () => {
    const { conventions, plan } = fixture();
    const iface = 'CleanApi.Application.Supervisors.IOrderSupervisor';
    const map = setup([
      { ...orderTypes.OrdersController!, constructorDependencies: [iface] },
      makeType({
        name: 'IOrderSupervisor', id: iface, kind: 'interface', namespace: 'CleanApi.Application.Supervisors',
        project: 'CleanApi.Application', file: 'src/CleanApi.Application/Supervisors/IOrderSupervisor.cs',
      }),
      { ...orderTypes.OrderSupervisor!, interfaces: [iface] },
    ]).map;
    const ctrl = 'CleanApi.Api.Controllers.OrdersController';
    expect(map.edges).toContainEqual({ from: ctrl, to: iface, kind: 'uses' });
    expect(map.edges).toContainEqual({ from: SUPERVISOR, to: iface, kind: 'implements' });
    const pm = mergePlansIntoMap(map, [plan], conventions);
    const between = pm.edges.filter((e) => e.from === ctrl && (e.to === iface || e.to === SUPERVISOR));
    expect(between).toEqual([{ from: ctrl, to: iface, kind: 'uses' }]);
  });

  it('keeps the row of a plan with only existing components', () => {
    const { map, conventions, plan } = fixture();
    const onlyExisting: Plan = {
      ...plan, slice: 'Audit', components: plan.components.filter((c) => c.origin === 'existing'), connections: [],
    };
    expect(onlyExisting.components.length).toBeGreaterThan(0);
    const pm = mergePlansIntoMap(map, [onlyExisting], conventions);
    expect(pm.plannedRows).toEqual([{ name: 'Audit', slug: 'audit' }]);
    expect(pm.rows.map((r) => r.name)).toContain('Audit');
  });
});

describe('planned node columns', () => {
  const withNodes = (map: ArchitectureMap, nodes: Partial<MapNode>[]): ArchitectureMap => ({
    ...map, nodes: [...map.nodes, ...nodes.map((p, i) => ({ ...map.nodes[0]!, id: `X.${i}`, name: `X${i}`, ...p }))],
  });

  it('puts a planned Supervisor in logic', () => {
    const { map, conventions, plan } = fixture();
    const pm = mergePlansIntoMap(map, [plan], conventions);
    const sup = pm.nodes.find((n) => n.name === 'OrderSupervisor')!;
    expect(sup).toMatchObject({ column: 'logic', columnReason: 'Planned Supervisor', columnOverridden: false });
  });

  it('takes the column most existing nodes of the kind sit in, ties going to logic', () => {
    const { map, conventions } = fixture();
    const dto = (column: MapNode['column']): Partial<MapNode> => ({ kind: 'Widget', column });
    expect(plannedColumn(withNodes(map, [dto('data'), dto('data'), dto('entry')]), 'Widget', conventions)).toBe('data');
    expect(plannedColumn(withNodes(map, [dto('data'), dto('entry')]), 'Widget', conventions)).toBe('logic');
    const plan = fixture().plan;
    const asEntry = { ...map, nodes: map.nodes.map((n) => (n.kind === 'Dto' ? { ...n, column: 'entry' as const } : n)) };
    expect(asEntry.nodes.some((n) => n.kind === 'Dto')).toBe(true);
    const pm = mergePlansIntoMap(asEntry, [plan], conventions);
    expect(pm.nodes.find((n) => n.name === 'OrderDto')!.column).toBe('entry');
  });

  it('falls back to the kind role when no node has the kind', () => {
    const { map, conventions } = fixture();
    const lanes = [...map.lanes, { kind: 'Gizmo', role: 'model' as const, depth: null }];
    expect(plannedColumn({ ...map, lanes }, 'Gizmo', conventions)).toBe('logic');
    expect(plannedColumn(map, 'Nothing', conventions)).toBe('logic');
    const roles = [...map.lanes, { kind: 'Gate', role: 'entry' as const, depth: 0 }, { kind: 'Store', role: 'data-access' as const, depth: 3 }];
    expect(plannedColumn({ ...map, lanes: roles }, 'Gate', conventions)).toBe('entry');
    expect(plannedColumn({ ...map, lanes: roles }, 'Store', conventions)).toBe('data');
  });

  it('keeps the real node column when a component folds, and puts missing references in logic', () => {
    const { map, conventions, plan } = fixture();
    const types = ['OrdersController', 'OrderSupervisor', 'OrderRepository', 'OrderDto', 'Order'];
    const real = reanalysed(types);
    const pm = mergePlansIntoMap(real, [plan], conventions);
    const repo = pm.nodes.find((n) => n.name === 'OrderRepository')!;
    expect(repo.planned).toBeNull();
    expect(repo.column).toBe(real.nodes.find((n) => n.id === repo.id)!.column);
    const gone = mergePlansIntoMap({ ...map, nodes: map.nodes.filter((n) => n.id !== REPO) }, [plan], conventions);
    expect(gone.nodes.find((n) => n.id === REPO)).toMatchObject({ missing: true, column: 'logic', columnOverridden: false });
  });
});

describe('plans in an architecture style', () => {
  const inStyle = (c: Conventions, style: string): Conventions => ({ ...c, architecture: { style, source: 'user-edited' } });
  const bare = { ...setup().map, nodes: [] as MapNode[] };

  it('puts a planned Repository in the clean infrastructure column, counting classes only', () => {
    const { map, conventions } = setup();
    const f = chainFacts();
    const clean = buildArchitectureMap(f, inStyle(inferConventions(f, now), 'clean'));
    const kind = clean.nodes.find((n) => n.name === 'UserRepository')!.kind!;
    expect(clean.nodes.some((n) => n.kind === kind && n.typeKind === 'interface')).toBe(true);
    expect(plannedColumn(clean, kind, conventions)).toBe('infrastructure');
    expect(plannedColumn(map, kind, conventions)).toBe('data');
  });

  it('falls back to the role column when no node has the kind', () => {
    const { map, conventions } = setup();
    const f = chainFacts();
    const clean = buildArchitectureMap(f, inStyle(inferConventions(f, now), 'clean'));
    const lanes = [{ kind: 'Repository', role: 'data-access' as const, depth: 3 }];
    const noNodes = (m: ArchitectureMap): ArchitectureMap => ({ ...m, nodes: [], lanes });
    expect(plannedColumn(noNodes(clean), 'Repository', conventions)).toBe('infrastructure');
    expect(plannedColumn(noNodes(map), 'Repository', conventions)).toBe('data');
  });

  it('puts a missing reference in the style tie column', () => {
    const { conventions, plan } = fixture();
    const f = chainFacts();
    const clean = buildArchitectureMap(f, inStyle(inferConventions(f, now), 'clean'));
    expect(tieColumn(clean)).toBe('application');
    expect(tieColumn({ ...bare, style: { ...bare.style, id: 'mystery' } })).toBe('logic');
    const gone = mergePlansIntoMap({ ...clean, nodes: clean.nodes.filter((n) => n.id !== REPO) }, [plan], conventions);
    expect(gone.nodes.find((n) => n.id === REPO)).toMatchObject({ missing: true, column: 'application' });
  });

  it('sends ties and unknown kinds to the style tie column', () => {
    const { map, conventions } = setup();
    const f = chainFacts();
    const clean = buildArchitectureMap(f, inStyle(inferConventions(f, now), 'clean'));
    expect(plannedColumn(clean, 'Nothing', conventions)).toBe('application');
    expect(plannedColumn({ ...bare, style: { ...map.style, id: 'mystery' } }, 'Nothing', conventions)).toBe('logic');
  });

  it('takes the map row whose singular stem matches the plan slice', () => {
    const f = folderAppFacts();
    const conv = inferConventions(f, now);
    const full = buildArchitectureMap(f, conv);
    expect(full.style.id).toBe('vertical-slices');
    // Orders as if not yet implemented, so the plan's components stay planned rather than folding onto classes.
    const map = { ...full, nodes: full.nodes.filter((n) => n.row !== 'Orders') };
    expect(planRow(map, 'Order')).toBe('Orders');
    expect(planRow(map, 'Invoice')).toBe('Invoice');
    const plan = createSlicePlan({ slice: 'Order', ops: ['get'], now }, map, conv, []);
    const pm = mergePlansIntoMap(map, [plan], conv);
    const planned = pm.nodes.filter((n) => n.planned);
    expect(planned.length).toBeGreaterThan(0);
    expect(planned.every((n) => n.row === 'Orders')).toBe(true);
    expect(pm.plannedRows).toEqual([{ name: 'Orders', slug: sliceSlug('Order') }]);
    expect(pm.rows.filter((r) => r.name === 'Orders')).toHaveLength(1);
    const inv = mergePlansIntoMap(map, [createSlicePlan({ slice: 'Invoice', ops: ['get'], now }, map, conv, [])], conv);
    expect(inv.nodes.filter((n) => n.planned).every((n) => n.row === 'Invoice')).toBe(true);
    const details = planDetails(plan, conv, pm as ArchitectureMap, new Set());
    expect(details.violations.some((v) => v.from.startsWith('plan:') || v.to.startsWith('plan:'))).toBe(false);
    expect(pm.edges.every((e) => e.kind === 'planned' || !e.from.startsWith('plan:'))).toBe(true);
  });
});
