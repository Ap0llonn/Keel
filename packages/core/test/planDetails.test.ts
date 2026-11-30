import { describe, expect, it } from 'vitest';
import { createSlicePlan, deriveTargets, planDetails, targetFiles, type Plan } from '../src/index.js';
import { now, setup } from './planFixture.js';

function fixture() {
  const { map, conventions } = setup();
  const plan = createSlicePlan({ slice: 'Order', ops: ['get', 'create'], now }, map, conventions, []);
  return { map, conventions, plan };
}
const none = new Set<string>();
const comp = (d: ReturnType<typeof planDetails>, name: string) => d.components.find((c) => c.name === name)!;
const withComponent = (plan: Plan, name: string, patch: object): Plan => ({
  ...plan, components: plan.components.map((c) => (c.name === name ? { ...c, ...patch } : c)),
});
const existingComponent = (plan: Plan, nodeId: string): Plan => ({
  ...plan,
  components: [...plan.components, {
    id: 'c99', origin: 'existing', kind: 'Repository', name: nodeId, stem: null,
    methods: [{ id: 'm99', name: 'Foo', params: [{ name: 'id', type: 'int' }], returnType: 'void', note: '', status: 'planned' }],
    properties: [], status: 'planned',
  }],
});

describe('planDetails violations', () => {
  it('keeps only the violations touching the plan row', () => {
    const { map, conventions } = setup();
    const plan = createSlicePlan({ slice: 'Order', ops: ['get'], now }, map, conventions, []);
    const [first, outside] = map.nodes;
    const inRow = { ...first!, row: 'Order' };
    const mk = (from: string, to: string, message: string) => ({ from, to, edgeKind: 'uses' as const, rule: 'column' as const, message });
    const withV = { ...map, nodes: [inRow, ...map.nodes.slice(1)], violations: [mk(inRow.id, outside!.id, 'inside'), mk(outside!.id, outside!.id, 'outside')] };
    expect(planDetails(plan, conventions, withV, none).violations.map((v) => v.message)).toEqual(['inside']);
    expect(planDetails(plan, conventions, null, none).violations).toEqual([]);
  });
});

describe('planDetails', () => {
  it('derives targets, registration and names for the supervisor', () => {
    const { map, conventions, plan } = fixture();
    const d = planDetails(plan, conventions, map, none);
    const sup = comp(d, 'OrderSupervisor');
    const source = plan.components.find((c) => c.name === 'OrderSupervisor')!;
    const t = deriveTargets(source, conventions)!;
    const convention = conventions.components.find((c) => c.kind === 'Supervisor')!;
    expect(sup.targets).toEqual({
      ...t, project: convention.placement.project, interfaceProject: convention.placement.project, exists: false, interfaceExists: false,
    });
    expect(sup.registration).toEqual({
      file: convention.registration!.file, line: 'AddScoped<IOrderSupervisor, OrderSupervisor>()',
    });
    expect(sup.placeable).toBe(true);
    expect(sup.methods[0]!.signature).toMatch(/^Task<OrderDto\?> GetAsync\(int id\)$/);
    expect(d.slug).toBe('order');
    expect(d.language).toBe('csharp');
    expect(d.counts.planned).toBeGreaterThan(0);
    expect(d.connections).toContainEqual({ from: 'OrdersController', to: 'OrderSupervisor', payload: null });
    expect(d.warnings).toEqual([]);
  });

  it('uses the interface derived for a renamed class in the registration line', () => {
    const { map, conventions, plan } = fixture();
    const d = planDetails(withComponent(plan, 'OrderSupervisor', { name: 'OrderService' }), conventions, map, none);
    expect(comp(d, 'OrderService').registration!.line).toBe('AddScoped<IOrderService, OrderService>()');
  });

  it('marks a component with no convention as not placeable and warns', () => {
    const { map, conventions, plan } = fixture();
    const d = planDetails(withComponent(plan, 'OrderSupervisor', { kind: 'Mystery' }), conventions, map, none);
    const c = comp(d, 'OrderSupervisor');
    expect(c).toMatchObject({ placeable: false, targets: null, convention: null, registration: null });
    expect(d.warnings).toHaveLength(1);
    expect(d.warnings[0]).toContain('OrderSupervisor');
  });

  it('flags an existing reference whose node is gone', () => {
    const { map, conventions, plan } = fixture();
    const d = planDetails(existingComponent(plan, 'Ghost.Nowhere.GhostRepo'), conventions, map, none);
    const c = d.components.find((x) => x.id === 'c99')!;
    expect(c.existing).toEqual({ nodeId: 'Ghost.Nowhere.GhostRepo', name: 'GhostRepo', file: null, missing: true });
    expect(c.placeable).toBe(false);
    expect(d.warnings.some((w) => w.includes('GhostRepo'))).toBe(true);
  });

  it('resolves an existing reference through the map', () => {
    const { map, conventions, plan } = fixture();
    const node = map.nodes.find((n) => n.name === 'UserRepository')!;
    const d = planDetails(existingComponent(plan, node.id), conventions, map, none);
    expect(d.components.find((x) => x.id === 'c99')!.existing)
      .toEqual({ nodeId: node.id, name: node.name, file: node.file, missing: false });
    expect(d.components.find((x) => x.id === 'c99')!.placeable).toBe(true);
  });

  it('warns once about a missing map and leaves file null', () => {
    const { conventions, plan } = fixture();
    const p = existingComponent(existingComponent(plan, 'A.B.One'), 'A.B.Two');
    const d = planDetails({ ...p, components: p.components.map((c, i) => (i === p.components.length - 1 ? { ...c, id: 'c100' } : c)) }, conventions, null, none);
    const existing = d.components.filter((c) => c.origin === 'existing');
    expect(existing.map((c) => c.existing)).toEqual([
      { nodeId: 'A.B.One', name: 'One', file: null, missing: false },
      { nodeId: 'A.B.Two', name: 'Two', file: null, missing: false },
    ]);
    expect(existing.every((c) => c.placeable)).toBe(true);
    expect(d.warnings.filter((w) => w.includes('keel analyze'))).toHaveLength(1);
  });

  it('reports files that already exist', () => {
    const { map, conventions, plan } = fixture();
    const t = deriveTargets(plan.components.find((c) => c.name === 'OrderSupervisor')!, conventions)!;
    const d = planDetails(plan, conventions, map, new Set([t.file]));
    expect(comp(d, 'OrderSupervisor').targets).toMatchObject({ exists: true, interfaceExists: false });
    expect(targetFiles(plan, conventions)).toContain(t.file);
    expect(targetFiles(plan, conventions)).toContain(t.interfaceFile);
  });

  it('uses the classOnly template without an interface, and no registration without a lifetime', () => {
    const { map, conventions, plan } = fixture();
    const noIface = {
      ...conventions,
      components: conventions.components.map((k) =>
        k.kind === 'Supervisor' ? { ...k, naming: { ...k.naming, interfacePattern: null } } : k),
    };
    expect(comp(planDetails(plan, noIface, map, none), 'OrderSupervisor').registration!.line)
      .toBe('AddScoped<OrderSupervisor>()');
    const noLife = {
      ...conventions,
      components: conventions.components.map((k) =>
        k.kind === 'Supervisor' ? { ...k, shape: { ...k.shape, lifetime: null } } : k),
    };
    expect(comp(planDetails(plan, noLife, map, none), 'OrderSupervisor').registration).toBeNull();
  });
});
