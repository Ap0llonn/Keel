import { describe, expect, it } from 'vitest';
import {
  buildTypeGraph, clusterTypes, CSHARP_PROFILE, inferConventions, isLayerColumn, mergeConventions, placeColumns,
  type LayerColumn, type FactsDocument, type TypeFact,
} from '../src/index.js';
import { m } from './fixtures.js';
import { folderAppFacts } from './folderAppFixture.js';
import { makeType } from './helpers.js';

const NOW = new Date('2026-11-29T00:00:00Z');

function place(facts: FactsDocument, columns?: Record<string, LayerColumn>) {
  const conventions = inferConventions(facts, NOW);
  return placeColumns(facts, buildTypeGraph(facts, CSHARP_PROFILE), clusterTypes(facts, CSHARP_PROFILE), conventions, CSHARP_PROFILE, columns ?? {});
}

const appType = (name: string, p: Partial<TypeFact> = {}) =>
  makeType({ name, id: `App.${name}`, namespace: 'App.Data', project: 'App', file: `Data/${name}.cs`, ...p });

function withExtras(): FactsDocument {
  const facts = folderAppFacts();
  const types = facts.types.map((t) => (t.id === 'App.OrderRepository' ? { ...t, baseType: 'App.Repository`1' } : t));
  return {
    ...facts,
    types: [
      ...types,
      appType('Repository`1', { methods: [m('Save')] }),
      appType('HelperA', { methods: [m('Run')], references: ['App.HelperB'] }),
      appType('HelperB', { methods: [m('Run')], references: ['App.HelperA'] }),
    ],
  };
}

const placed = place(withExtras());
const col = (id: string) => placed.placements.get(id)?.column;
const reason = (id: string) => placed.placements.get(id)?.reason;

describe('placeColumns', () => {
  it('places every type', () => {
    const facts = withExtras();
    expect([...placed.placements.keys()].sort()).toEqual(facts.types.map((t) => t.id).sort());
    expect(placed.warnings).toEqual([]);
  });

  it('places classes by their kind role', () => {
    expect(col('App.OrdersController')).toBe('entry');
    expect(reason('App.OrdersController')).toBe('Entry: Controller');
    expect(col('App.OrderService')).toBe('logic');
    expect(col('App.CancelOrderHandler')).toBe('logic');
    expect(col('App.OrderPolicy')).toBe('logic');
    expect(col('App.OrderRepository')).toBe('data');
    expect(reason('App.OrderRepository')).toBe('Data: Repository');
  });

  it('puts contracts and sent messages in Entry', () => {
    expect(col('App.OrderDto')).toBe('entry');
    expect(reason('App.OrderDto')).toBe('Entry: in OrdersController.Get');
    expect(col('App.CancelOrderCommand')).toBe('entry');
    expect(reason('App.CancelOrderCommand')).toBe('Entry: sent by OrdersController');
  });

  it('puts DbSet types, what they contain, and holders used only by repositories in Data', () => {
    expect(col('App.OrderRecord')).toBe('data');
    expect(reason('App.OrderRecord')).toBe('Data: DbSet on AppDbContext');
    expect(col('App.OrderLineRecord')).toBe('data');
    expect(reason('App.OrderLineRecord')).toBe('Data: inside OrderRecord');
    expect(col('App.AppDb')).toBe('data');
    expect(reason('App.AppDb')).toBe('Data: used by CustomerRepository');
  });

  it('puts domain entities in Logic', () => {
    expect(col('App.Order')).toBe('logic');
    expect(reason('App.Order')).toBe('Logic: domain type');
  });

  it('makes interfaces and base classes follow their implementations', () => {
    expect(col('App.IOrderService')).toBe('logic');
    expect(reason('App.IOrderService')).toBe('Logic: implemented by OrderService');
    expect(col('App.IOrderRepository')).toBe('data');
    expect(col('App.Repository`1')).toBe('data');
    expect(reason('App.Repository`1')).toBe('Data: base of OrderRepository');
  });

  it('makes a method-less base class follow the types deriving from it', () => {
    const facts = folderAppFacts();
    const types = facts.types.map((t) => (t.id === 'App.OrderDto' ? { ...t, baseType: 'App.BaseResponse' } : t));
    const r = place({ ...facts, types: [...types, appType('BaseResponse', { kind: 'record' })] });
    expect(r.placements.get('App.BaseResponse')).toEqual({ column: 'entry', reason: 'Entry: base of OrderDto', overridden: false });
  });

  it('lets an override by id or by name win, flagged as overridden', () => {
    const byId = place(folderAppFacts(), { 'App.OrderDto': 'data' });
    expect(byId.placements.get('App.OrderDto')).toEqual({ column: 'data', reason: 'Data: set in conventions.json', overridden: true, overrideKey: 'App.OrderDto' });
    expect(byId.placements.get('App.OrdersController')!.overridden).toBe(false);
    const byName = place(folderAppFacts(), { CustomerDto: 'logic' });
    expect(byName.placements.get('App.CustomerDto')!.column).toBe('logic');
  });

  it('lets an id key beat a name key whatever the order, and names the key that matched', () => {
    const facts = folderAppFacts();
    const dto = (id: string, ns: string) => makeType({ name: 'OrderDto', id, namespace: ns, project: 'App', file: `${ns}/OrderDto.cs`, kind: 'record' });
    const twin = { ...facts, types: [...facts.types.filter((t) => t.id !== 'App.OrderDto'), dto('App.Orders.OrderDto', 'App.Orders'), dto('App.Admin.OrderDto', 'App.Admin')] };
    for (const columns of [
      { OrderDto: 'data', 'App.Orders.OrderDto': 'logic' },
      { 'App.Orders.OrderDto': 'logic', OrderDto: 'data' },
    ] as Record<string, LayerColumn>[]) {
      const r = place(twin, columns);
      expect(r.placements.get('App.Orders.OrderDto')).toEqual({
        column: 'logic', reason: 'Logic: set in conventions.json', overridden: true, overrideKey: 'App.Orders.OrderDto',
      });
      expect(r.placements.get('App.Admin.OrderDto')).toEqual({
        column: 'data', reason: 'Data: set in conventions.json (OrderDto)', overridden: true, overrideKey: 'OrderDto',
      });
      expect(r.warnings).toEqual([]);
    }
  });

  it('reports invalid and stale overrides and ignores them', () => {
    const r = place(folderAppFacts(), { OrderDto: 'domain' as LayerColumn, GoneDto: 'data' });
    expect(r.warnings).toEqual([
      'conventions.json: columns.layered.OrderDto: must be entry, logic or data',
      'conventions.json: columns.layered.GoneDto: no such type',
    ]);
    expect(r.placements.get('App.OrderDto')!.column).toBe('entry');
  });

  it('terminates on leftover cycles and puts them in Logic', () => {
    expect(col('App.HelperA')).toBe('logic');
    expect(col('App.HelperB')).toBe('logic');
  });

  it('recognises column values', () => {
    expect(isLayerColumn('entry')).toBe(true);
    expect(isLayerColumn('domain')).toBe(false);
    expect(isLayerColumn(1)).toBe(false);
  });
});

describe('mergeConventions and columns', () => {
  const prev = inferConventions(folderAppFacts(), NOW);
  const fresh = inferConventions(folderAppFacts(), new Date('2026-12-01T00:00:00Z'));
  it('keeps the columns object the user wrote', () => {
    expect(mergeConventions({ ...prev, columns: { OrderDto: 'data' } }, fresh).columns).toEqual({ OrderDto: 'data' });
  });
  it('adds none when previous had none', () => {
    expect(mergeConventions(prev, fresh).columns).toBeUndefined();
  });
});

/** ~2k types: 100 controllers with 5 actions each, their DTOs and requests, nested items and a DbContext. */
function bigFacts(): FactsDocument {
  const facts = folderAppFacts();
  const types: TypeFact[] = [];
  const records: string[] = [];
  for (let i = 0; i < 100; i++) {
    const methods = [];
    const references: string[] = [];
    for (let j = 0; j < 5; j++) {
      const k = i * 5 + j;
      methods.push({ ...m(`A${j}`), returnType: `Task<ActionResult<D${k}Dto>>`, parameters: [{ name: 'r', type: `D${k}Request` }] });
      references.push(`App.D${k}Dto`, `App.D${k}Request`);
      types.push(appType(`D${k}Dto`, { kind: 'record', properties: [{ name: 'Items', type: `List<I${k}Item>` }], references: [`App.I${k}Item`] }));
      types.push(appType(`D${k}Request`, { kind: 'record', properties: [{ name: 'Id', type: 'int' }] }));
      types.push(appType(`I${k}Item`, { kind: 'record', properties: [{ name: 'Id', type: 'int' }] }));
    }
    types.push(appType(`C${i}Controller`, { attributes: ['ApiController'], methods, references }));
    records.push(`R${i}Record`, `S${i}Record`);
  }
  for (const r of records) types.push(appType(r, { kind: 'record', properties: [{ name: 'Id', type: 'int' }] }));
  types.push(appType('BigDbContext', {
    baseType: 'Microsoft.EntityFrameworkCore.DbContext',
    properties: records.map((r) => ({ name: r, type: `DbSet<${r}>` })),
    references: records.map((r) => `App.${r}`),
  }));
  return { ...facts, types: [...facts.types, ...types] };
}

describe('placeColumns at size', () => {
  it('places ~2k types well under a second', () => {
    const facts = bigFacts();
    expect(facts.types.length).toBeGreaterThan(1800);
    const conventions = inferConventions(facts, NOW);
    const graph = buildTypeGraph(facts, CSHARP_PROFILE);
    const clusters = clusterTypes(facts, CSHARP_PROFILE);
    const t0 = performance.now();
    const r = placeColumns(facts, graph, clusters, conventions, CSHARP_PROFILE, {});
    const ms = performance.now() - t0;
    expect(r.placements.get('App.D7Dto')!.reason).toBe('Entry: in C1Controller.A2');
    expect(r.placements.get('App.D7Request')!.reason).toBe('Entry: in C1Controller.A2');
    expect(r.placements.get('App.I7Item')!.reason).toBe('Entry: inside D7Dto');
    expect(r.placements.get('App.R3Record')!.reason).toBe('Data: DbSet on BigDbContext');
    expect(ms).toBeLessThan(300);
  });
});
