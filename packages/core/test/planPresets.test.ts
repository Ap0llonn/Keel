import { describe, expect, it } from 'vitest';
import {
  CSHARP_PROFILE, PlanEditError, buildArchitectureMap, classifyOperation, createSlicePlan, inferConventions, inferOperationNaming,
  parsePlan, pluralize, substituteStem, type MethodFact, type Plan, type TypeFact,
} from '../src/index.js';
import { chainFacts } from './fixtures.js';
import { tsProfile, withProfile } from './planFixture.js';

const now = new Date('2026-11-29T12:00:00Z');

const meth = (name: string, returnType: string, params: [string, string][] = []): MethodFact => ({
  name, signature: `${name}(${params.map(([, type]) => type).join(', ')})`, returnType, parameters: params.map(([n, type]) => ({ name: n, type })), isAsync: false,
  accessibility: 'public', attributes: [], bodyKind: 'implemented', flow: null,
});

const controllerMethods = (S: string) => [
  meth('Get', 'Task<IActionResult>', [['id', 'int']]),
  meth('Create', 'Task<IActionResult>', [['dto', `${S}Dto`]]),
];
const supervisorMethods = (S: string) => [
  meth('GetAsync', `Task<${S}Dto?>`, [['id', 'int']]),
  meth('CreateAsync', `Task<${S}Dto>`, [['dto', `${S}Dto`]]),
];
const repositoryMethods = (S: string) => [meth('FindAsync', `Task<${S}?>`, [['id', 'int']])];

/** The chain fixture with realistic CRUD-ish methods on the User slice. */
function setup(extraTypes: TypeFact[] = []) {
  const methodsFor: Record<string, MethodFact[]> = {
    UsersController: controllerMethods('User'),
    ProductsController: controllerMethods('Product'),
    UserSupervisor: supervisorMethods('User'),
    ProductSupervisor: supervisorMethods('Product'),
    UserRepository: repositoryMethods('User'),
    ProductRepository: repositoryMethods('Product'),
  };
  const base = chainFacts(extraTypes);
  const facts = {
    ...base,
    types: base.types.map((t) => {
      const key = t.name.replace(/^I(?=(User|Product)(Supervisor|Repository)$)/, '');
      return methodsFor[key] ? { ...t, methods: methodsFor[key] } : t;
    }),
  };
  const conventions = inferConventions(facts, now);
  return { map: buildArchitectureMap(facts, conventions), conventions };
}

const sig = (m: { name: string; params: { name: string; type: string }[]; returnType: string }) =>
  `${m.name}(${m.params.map((p) => `${p.type} ${p.name}`).join(', ')}): ${m.returnType}`;

describe('words', () => {
  it('pluralizes', () => {
    expect(pluralize('Order')).toBe('Orders');
    expect(pluralize('Category')).toBe('Categories');
    expect(pluralize('Box')).toBe('Boxes');
  });
  it('substitutes the stem only at identifier starts', () => {
    expect(substituteStem('Task<UserDto?>', 'User', 'Order')).toBe('Task<OrderDto?>');
    expect(substituteStem('IEnumerable<Users>', 'User', 'Order')).toBe('IEnumerable<Orders>');
    expect(substituteStem('UserName', 'User', 'Order')).toBe('OrderName');
    expect(substituteStem('Username', 'User', 'Order')).toBe('Username');
    expect(substituteStem('SuperUser', 'User', 'Order')).toBe('SuperUser');
  });
});

describe('inferOperationNaming', () => {
  it('picks the repo naming per kind and op', () => {
    const { map, conventions } = setup();
    const naming = inferOperationNaming(map, conventions);
    const get = naming.Supervisor?.get;
    // Both slices use the same names; the first example (by node id) supplies the signature.
    expect(['User', 'Product']).toContain(get?.sourceStem);
    expect(get && sig(get)).toBe(`GetAsync(int id): Task<${get?.sourceStem}Dto?>`);
    expect(naming.Repository?.get?.name).toBe('FindAsync');
    expect(naming.Supervisor?.list).toBeUndefined();
  });
});

describe('createSlicePlan', () => {
  it('rejects the names of the Shared and Other rows', () => {
    const { map, conventions } = setup();
    expect(map.rows.some((r) => r.name === 'Shared' || r.name === 'Other')).toBe(false);
    const make = (slice: string) => () => createSlicePlan({ slice, ops: [], now }, map, conventions, []);
    expect(make('Shared')).toThrow(PlanEditError);
    expect(make('Shared')).toThrow('"Shared" is reserved for Shared types');
    expect(make('other')).toThrow('"other" is reserved for Other types');
    expect(make('Others')).toThrow('"Others" is reserved for Other types');
    expect(make('Order')).not.toThrow();
  });

  it('expands a preset in the repo style', () => {
    const { map, conventions } = setup();
    const plan = createSlicePlan({ slice: 'Order', ops: ['get', 'list', 'create'], now }, map, conventions, []);
    expect(parsePlan(plan)).toEqual(plan);
    expect(plan.createdAt).toBe(now.toISOString());
    expect(plan.components.map((c) => c.name)).toEqual([
      'OrdersController', 'OrderSupervisor', 'OrderRepository', 'OrderDto', 'Order',
    ]);
    expect(plan.components.every((c) => c.origin === 'new' && c.stem === 'Order')).toBe(true);
    const by = (n: string) => plan.components.find((c) => c.name === n)!;
    expect(by('OrderSupervisor').methods.map(sig)).toEqual([
      'GetAsync(int id): Task<OrderDto?>',
      'ListAsync(): Task<IReadOnlyList<OrderDto>>',
      'CreateAsync(OrderDto dto): Task<OrderDto>',
    ]);
    expect(by('OrdersController').methods.map((x) => [x.name, x.returnType])).toEqual([
      ['Get', 'Task<IActionResult>'], ['List', 'Task<IActionResult>'], ['Create', 'Task<IActionResult>'],
    ]);
    expect(by('OrderRepository').methods.map(sig)).toEqual([
      'FindAsync(int id): Task<Order?>',
      'ListAsync(): Task<IReadOnlyList<Order>>',
      'CreateAsync(Order entity): Task<Order>',
    ]);
    expect(by('OrderDto').properties).toEqual([{ name: 'Id', type: 'int' }]);
    expect(by('Order').properties).toEqual([{ name: 'Id', type: 'int' }]);
    const edges = plan.connections.map((k) => {
      const name = (id: string) => plan.components.find((c) => c.id === id)!.name;
      return `${name(k.from)}>${name(k.to)}`;
    });
    expect(edges).toEqual([
      'OrdersController>OrderSupervisor', 'OrderSupervisor>OrderRepository',
      'OrdersController>OrderDto', 'OrderSupervisor>OrderDto', 'OrderRepository>Order',
    ]);
    expect(new Set(plan.connections.map((k) => k.id)).size).toBe(plan.connections.length);
  });

  it('defaults update and delete signatures', () => {
    const { map, conventions } = setup();
    const plan = createSlicePlan({ slice: 'Order', ops: ['update', 'delete'], now }, map, conventions, []);
    const sup = plan.components.find((c) => c.name === 'OrderSupervisor')!;
    expect(sup.methods.map(sig)).toEqual([
      'UpdateAsync(int id, OrderDto dto): Task', 'DeleteAsync(int id): Task',
    ]);
  });

  it('allows no ops and rejects bad or taken slices', () => {
    const { map, conventions } = setup();
    const empty = createSlicePlan({ slice: 'Order', ops: [], now }, map, conventions, []);
    expect(empty.components.every((c) => c.methods.length === 0)).toBe(true);
    const make = (slice: string, existing: Plan[] = []) =>
      () => createSlicePlan({ slice, ops: ['get'], now }, map, conventions, existing);
    expect(make('User')).toThrow(PlanEditError);
    expect(make('user')).toThrow(PlanEditError);
    expect(make('1Bad')).toThrow(PlanEditError);
    expect(make('Order', [empty])).toThrow(PlanEditError);
    expect(make('ORDER', [empty])).toThrow(PlanEditError);
  });

  it('returns an empty plan without a slice template', () => {
    const { map, conventions } = setup();
    const plan = createSlicePlan({ slice: 'Order', ops: ['get'], now }, map, { ...conventions, sliceTemplate: null }, []);
    expect(plan.components).toEqual([]);
  });
});

describe('createSlicePlan with a language profile', () => {
  const sigOf = (p: Plan, comp: string) =>
    p.components.find((c) => c.name === comp)!.methods.map((m) => ({ n: m.name, p: m.params, r: m.returnType }));
  const withNodes = (map: ReturnType<typeof setup>['map'], f: (n: ReturnType<typeof setup>['map']['nodes'][number]) => ReturnType<typeof setup>['map']['nodes'][number] | null) =>
    ({ ...map, nodes: map.nodes.map(f).filter((n): n is NonNullable<typeof n> => n !== null) });
  const noMethods = (map: ReturnType<typeof setup>['map'], kind: string) =>
    withNodes(map, (n) => (n.kind === kind ? { ...n, methods: [] } : n));

  it('uses the profile templates for fallback signatures', () => {
    const { map, conventions } = setup();
    const conv = withProfile({
      ...conventions,
      components: conventions.components.map((c) => (c.kind === 'Supervisor' ? { ...c, shape: { ...c.shape, asyncMethods: true } } : c)),
    }, tsProfile);
    const plan = createSlicePlan({ slice: 'Order', ops: ['get', 'list', 'update'], now }, noMethods(map, 'Supervisor'), conv, []);
    expect(sigOf(plan, 'OrderSupervisor')).toEqual([
      { n: 'Get', p: [{ name: 'id', type: 'string' }], r: 'Promise<OrderDto | null>' },
      { n: 'List', p: [], r: 'Promise<OrderDto[]>' },
      { n: 'Update', p: [{ name: 'id', type: 'string' }, { name: 'dto', type: 'OrderDto' }], r: 'Promise<void>' },
    ]);
  });

  it('decides async from isAsync when the suffix is empty', () => {
    const { map, conventions } = setup();
    const conv = withProfile(conventions, tsProfile);
    const mark = (isAsync: boolean) => withNodes(map, (n) =>
      (n.kind === 'Supervisor' ? { ...n, methods: n.methods.map((m) => ({ ...m, isAsync })) } : n));
    const asyncPlan = createSlicePlan({ slice: 'Order', ops: ['update'], now }, mark(true), conv, []);
    expect(sigOf(asyncPlan, 'OrderSupervisor')[0]!.r).toBe('Promise<void>');
    const syncPlan = createSlicePlan({ slice: 'Order', ops: ['update'], now }, mark(false), conv, []);
    expect(sigOf(syncPlan, 'OrderSupervisor')[0]!.r).toBe('void');
  });

  it('drops async wrapping when the profile has no async', () => {
    const { map, conventions } = setup();
    const conv = withProfile(conventions, { ...tsProfile, templates: { ...tsProfile.templates, async: null } });
    const plan = createSlicePlan({ slice: 'Order', ops: ['get', 'update'], now }, noMethods(map, 'Supervisor'), conv, []);
    expect(sigOf(plan, 'OrderSupervisor').map((m) => [m.n, m.r])).toEqual([['Get', 'OrderDto | null'], ['Update', 'void']]);
  });

  it('uses the profile default properties when no model exists', () => {
    const { map, conventions } = setup();
    const conv = withProfile(conventions, {
      ...tsProfile, templates: { ...tsProfile.templates, defaultProperties: [{ name: 'id', type: 'string' }] },
    });
    const modelKinds = conv.layers.filter((l) => l.role === 'model').map((l) => l.kind);
    const plan = createSlicePlan({ slice: 'Order', ops: [], now }, withNodes(map, (n) => (modelKinds.includes(n.kind ?? '') ? null : n)), conv, []);
    const model = plan.components.find((c) => modelKinds.includes(c.kind))!;
    expect(model.properties).toEqual([{ name: 'id', type: 'string' }]);
  });

  it('classifies operations by the profile suffix', () => {
    expect(classifyOperation('GetAsync', 1, tsProfile)).toBeNull();
    expect(classifyOperation('Get', 1, tsProfile)).toBe('get');
    expect(classifyOperation('GetAsync', 1, CSHARP_PROFILE)).toBe('get');
    expect(classifyOperation('GetAsync', 1)).toBe('get');
  });
});
