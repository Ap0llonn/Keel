import { describe, expect, it } from 'vitest';
import { buildTypeGraph, clusterTypes, CSHARP_PROFILE, inferConventions, placeColumns, type ColumnPlacement } from '../src/index.js';
import { placeInStyle } from '../src/styles/place.js';
import { chainFacts, chainTypes } from './fixtures.js';
import { makeType } from './helpers.js';
import { folderAppFacts } from './folderAppFixture.js';
import { detectSlices, orderLayers } from '../src/index.js';
import { rowsInStyle } from '../src/styles/rows.js';
import { checkRules } from '../src/styles/rules.js';
import { STYLES, DEFAULT_STYLE_ID, styleById, parseStyle } from '../src/styles/schema.js';

describe('styles', () => {
  it('lists the built-in styles in detection order', () => {
    expect(STYLES.map((s) => s.id)).toEqual(['clean', 'vertical-slices', 'layered']);
    expect(DEFAULT_STYLE_ID).toBe('layered');
  });

  it('defines Clean Architecture columns and rules', () => {
    const clean = styleById('clean')!;
    expect(clean.columns.map((c) => c.id)).toEqual(['presentation', 'application', 'domain', 'infrastructure']);
    expect(clean.rules.columns!.domain).toEqual([]);
    expect(clean.columns.find((c) => c.id === 'domain')!.role).toBe('model');
  });

  it('makes layered check nothing and have no detection', () => {
    const layered = styleById('layered')!;
    expect(layered.rules).toEqual({ columns: null, rowsIndependent: false });
    expect(layered.detect).toBeNull();
  });

  it('returns undefined for an unknown style', () => {
    expect(styleById('nope')).toBeUndefined();
  });

  const base = () => structuredClone(styleById('clean')!);

  it('rejects a rule naming an undefined column', () => {
    const s = base();
    s.rules.columns!.presentation = ['ui'];
    expect(() => parseStyle(s)).toThrow(/ui/);
  });

  it('rejects an invalid regex in a matcher', () => {
    const s = base();
    s.columns[0]!.place = [{ project: '(' }];
    expect(() => parseStyle(s)).toThrow(/regular expression/);
  });
});

import { detectStyle, detectStyleWithReason, overridesByStyle, withOverride } from '../src/index.js';
import { chainFacts as chainFactsX } from './fixtures.js';
import { folderAppFacts as folderAppFactsX } from './folderAppFixture.js';
import { makeFacts as makeFactsX, makeType as makeTypeX } from './helpers.js';
import { inferConventions as inferX } from '../src/index.js';

describe('detectStyle', () => {
  it('detects clean, vertical-slices and the layered fallback', () => {
    expect(detectStyle(chainFactsX())).toBe('clean');
    expect(detectStyle(folderAppFactsX())).toBe('vertical-slices');
    const flat = makeFactsX({ types: [makeTypeX({ name: 'A', id: 'App.A', project: 'App', file: 'A.cs' })] });
    expect(detectStyle(flat)).toBe('layered');
  });
});

describe('detectStyleWithReason', () => {
  it('names the matching projects for Clean', () => {
    expect(detectStyleWithReason(chainFactsX())).toEqual({
      id: 'clean', reason: 'Projects CleanApi.Application, CleanApi.Domain, CleanApi.Infrastructure',
    });
  });
  it('counts the types in feature folders', () => {
    const r = detectStyleWithReason(folderAppFactsX());
    expect(r.id).toBe('vertical-slices');
    expect(r.reason).toMatch(/^\d+ types in feature folders \(Features\/\w+(, Features\/\w+)*\)$/);
  });
  it('explains the default', () => {
    const flat = makeFactsX({ types: [makeTypeX({ name: 'A', id: 'App.A', project: 'App', file: 'A.cs' })] });
    expect(detectStyleWithReason(flat)).toEqual({ id: 'layered', reason: 'No Clean Architecture projects or feature folders found' });
  });
});

describe('column overrides', () => {
  const base = inferX(chainFactsX(), new Date('2026-11-29T12:00:00Z'));
  const legacy = { ...base, columns: { OrderDto: 'entry' } } as never;
  it('normalises legacy flat, nested and broken forms', () => {
    expect(overridesByStyle(legacy)).toEqual({ layered: { OrderDto: 'entry' } });
    const nested = { ...base, columns: { clean: { T: 'domain' } } } as never;
    expect(overridesByStyle(nested)).toEqual({ clean: { T: 'domain' } });
    expect(overridesByStyle({ ...base, columns: 'x' } as never)).toEqual({});
    expect(overridesByStyle(base)).toEqual({});
  });
  it('writes the normalised form and removes keys', () => {
    const next = withOverride(legacy, 'clean', 'T', 'domain');
    expect(next.columns).toEqual({ layered: { OrderDto: 'entry' }, clean: { T: 'domain' } });
    const cleared = withOverride(next, 'clean', 'T', null);
    expect(cleared.columns).toEqual({ layered: { OrderDto: 'entry' } });
    expect(withOverride(cleared, 'layered', 'OrderDto', null).columns).toBeUndefined();
  });
  it('keeps both halves of a mixed flat and nested object', () => {
    const mixed = { ...base, columns: { OrderDto: 'entry', clean: { T: 'domain' }, layered: { UserDto: 'data' } } } as never;
    expect(overridesByStyle(mixed)).toEqual({ layered: { OrderDto: 'entry', UserDto: 'data' }, clean: { T: 'domain' } });
    const next = withOverride(mixed, 'clean', 'U', 'application');
    expect(next.columns).toEqual({ layered: { OrderDto: 'entry', UserDto: 'data' }, clean: { T: 'domain', U: 'application' } });
    expect(overridesByStyle(next)).toEqual(next.columns);
  });
});

describe('placeInStyle', () => {
  const layerOf = (column: ColumnPlacement['column']): ColumnPlacement => ({ column, reason: `${column}: test`, overridden: false });
  const types = chainTypes();
  const ids = new Set(types.map((t) => t.id));
  const layers = new Map(types.map((t) => [t.id, layerOf('logic')]));
  const clean = styleById('clean')!;
  const id = (name: string) => types.find((t) => t.name === name)!.id;

  it('places by project in Clean columns', () => {
    const r = placeInStyle(clean, types, layers, {}, ids);
    const at = (n: string) => r.placements.get(id(n))!;
    expect(at('UsersController')).toMatchObject({ column: 'presentation', reason: 'Presentation: project CleanApi.Api', overridden: false });
    expect(at('UserSupervisor').column).toBe('application');
    expect(at('IUserRepository').column).toBe('application');
    expect(at('User').column).toBe('domain');
    expect(at('UserRepository').column).toBe('infrastructure');
    expect(r.warnings).toEqual([]);
  });

  it('matches nothing with an empty matcher and requires every key of a multi-key matcher', () => {
    const style = structuredClone(clean);
    // Presentation: an empty matcher; Application: project AND namespace.
    style.columns[0]!.place = [{}];
    style.columns[1]!.place = [{ project: '\\.Application$', namespace: '\\.Supervisors$' }];
    for (const c of style.columns) c.fallbackFromLayer = null;
    const r = placeInStyle(style, types, layers, {}, ids);
    const at = (n: string) => r.placements.get(id(n))!;
    // UsersController matches no rule (not the empty one) and falls to the first column by default.
    expect(at('UsersController').reason).toContain('no Clean Architecture rule matched');
    expect(at('UserSupervisor')).toMatchObject({ column: 'application', reason: 'Application: project CleanApi.Application' });
    // Same project, other namespace: the multi-key matcher does not match.
    expect(at('IUserRepository').column).not.toBe('application');
  });

  it('falls back from the layer when no rule matches', () => {
    const tool = makeType({ name: 'Tool', id: 'CleanApi.Tools.Tool', namespace: 'CleanApi.Tools', project: 'CleanApi.Tools', file: 'Tool.cs' });
    const r = placeInStyle(clean, [tool], new Map([[tool.id, layerOf('logic')]]), {}, new Set([tool.id]));
    expect(r.placements.get(tool.id)!.column).toBe('application');
    expect(r.placements.get(tool.id)!.reason).toContain('no Clean Architecture rule matched');
  });

  it('applies overrides by id and by name, and ignores unknown columns with a warning', () => {
    const user = id('User');
    expect(placeInStyle(clean, types, layers, { [user]: 'infrastructure' }, ids).placements.get(user)).toMatchObject({
      column: 'infrastructure', overridden: true, overrideKey: user,
    });
    const byName = placeInStyle(clean, types, layers, { User: 'infrastructure' }, ids).placements.get(user)!;
    expect(byName).toMatchObject({ column: 'infrastructure', overridden: true, overrideKey: 'User' });
    expect(byName.reason).toBe('Infrastructure: set in conventions.json (User)');
    const bad = placeInStyle(clean, types, layers, { User: 'data' }, ids);
    expect(bad.placements.get(user)!.column).toBe('domain');
    expect(bad.warnings.join()).toContain('data is not a column of Clean Architecture');
  });

  it('mirrors the layer placement under layered', () => {
    const facts = chainFacts();
    const conventions = inferConventions(facts, new Date('2026-11-29T00:00:00Z'));
    const layer = placeColumns(facts, buildTypeGraph(facts, CSHARP_PROFILE), clusterTypes(facts, CSHARP_PROFILE), conventions, CSHARP_PROFILE, { User: 'data' });
    const r = placeInStyle(styleById('layered')!, facts.types, layer.placements, { User: 'data' }, new Set(facts.types.map((t) => t.id)));
    for (const t of facts.types) {
      expect(r.placements.get(t.id)).toEqual(layer.placements.get(t.id));
    }
    expect(r.placements.get(id('User'))!.overridden).toBe(true);
  });
});

describe('rowsInStyle', () => {
  const setup = () => {
    const base = folderAppFacts();
    // The shared fixture has no Shared folder; add one locally.
    const facts = { ...base, types: [...base.types, makeType({ name: 'PricingService', id: 'App.PricingService', namespace: 'App.Shared.Pricing', project: 'App', file: 'Shared/Pricing/PricingService.cs' })] };
    const clusters = clusterTypes(facts);
    const layers = orderLayers(facts, buildTypeGraph(facts), clusters);
    return { facts, slices: detectSlices(facts, clusters, layers) };
  };

  it('takes feature folders as rows under vertical slices', () => {
    const { facts, slices } = setup();
    const r = rowsInStyle(styleById('vertical-slices')!, facts.types, slices);
    expect(r.rows).toEqual(['Customers', 'Orders', 'Shared']);
    expect(r.rowOf.get('App.CancelOrderHandler')).toBe('Orders');
    expect(r.rowOf.get('App.PricingService')).toBe('Shared');
    expect(r.rowOf.has('App.AppDb')).toBe(false);
  });

  it('ignores a file directly in a feature root', () => {
    const { facts, slices } = setup();
    const stray = makeType({ name: 'Stray', id: 'App.Stray', project: 'App', file: 'Features/Stray.cs' });
    const r = rowsInStyle(styleById('vertical-slices')!, [...facts.types, stray], slices);
    expect(r.rowOf.has('App.Stray')).toBe(false);
  });

  it('lists Shared only when used', () => {
    const t = makeType({ name: 'A', id: 'App.A', project: 'App', file: 'Features/Orders/A.cs' });
    expect(rowsInStyle(styleById('vertical-slices')!, [t], []).rows).toEqual(['Orders']);
  });

  it('treats a feature folder named like a shared root as the Shared row, listed once', () => {
    const at = (name: string, file: string) => makeType({ name, id: `App.${name}`, project: 'App', file });
    const types = [
      at('A', 'Features/Orders/A.cs'), at('B', 'Features/Shared/B.cs'), at('C', 'Shared/C.cs'), at('D', 'Features/common/D.cs'),
    ];
    const r = rowsInStyle(styleById('vertical-slices')!, types, []);
    expect(r.rows).toEqual(['Orders', 'Shared']);
    expect(r.rowOf.get('App.B')).toBe('Shared');
    expect(r.rowOf.get('App.D')).toBe('Shared');
    expect(rowsInStyle(styleById('vertical-slices')!, [types[1]!], []).rows).toEqual(['Shared']);
  });

  it('uses detected slices under layered', () => {
    const { facts, slices } = setup();
    const r = rowsInStyle(styleById('layered')!, facts.types, slices);
    expect(r.rows).toEqual(slices.map((s) => s.name));
    expect(r.rowOf.get('App.CancelOrderHandler')).toBe('Order');
  });
});

describe('checkRules', () => {
  const n = (name: string, column: string, row = 'Other') => ({ id: name, name, row, column });
  const clean = styleById('clean')!;

  it('flags a column depending on one it must not', () => {
    const v = checkRules(clean, [n('Order', 'domain'), n('OrderRepository', 'infrastructure')], [{ from: 'Order', to: 'OrderRepository', kind: 'uses' }]);
    expect(v).toEqual([{ from: 'Order', to: 'OrderRepository', edgeKind: 'uses', rule: 'column', message: 'Domain must not depend on Infrastructure: Order uses OrderRepository' }]);
  });

  it('allows permitted and same-column edges', () => {
    const nodes = [n('OrderRepository', 'infrastructure'), n('IOrderRepository', 'application'), n('A', 'domain'), n('B', 'domain')];
    expect(checkRules(clean, nodes, [
      { from: 'OrderRepository', to: 'IOrderRepository', kind: 'implements' },
      { from: 'A', to: 'B', kind: 'uses' },
    ])).toEqual([]);
  });

  it('words an inherits edge', () => {
    const v = checkRules(clean, [n('Controller', 'presentation'), n('Base', 'infrastructure')], [{ from: 'Controller', to: 'Base', kind: 'inherits' }]);
    expect(v[0]!.message).toBe('Presentation must not depend on Infrastructure: Controller inherits from Base');
  });

  it('flags slices depending on each other, not on Shared', () => {
    const vs = styleById('vertical-slices')!;
    const nodes = [n('CancelOrderHandler', 'logic', 'Orders'), n('CustomerRepository', 'data', 'Customers'), n('PricingService', 'logic', 'Shared')];
    const v = checkRules(vs, nodes, [
      { from: 'CancelOrderHandler', to: 'CustomerRepository', kind: 'uses' },
      { from: 'CancelOrderHandler', to: 'PricingService', kind: 'uses' },
    ]);
    expect(v).toEqual([{ from: 'CancelOrderHandler', to: 'CustomerRepository', edgeKind: 'uses', rule: 'rows', message: 'Slices must not depend on each other: CancelOrderHandler uses CustomerRepository (Customers)' }]);
  });

  it('never flags layered, and skips unknown ids', () => {
    const nodes = [n('A', 'x', 'R1'), n('B', 'y', 'R2')];
    expect(checkRules(styleById('layered')!, nodes, [{ from: 'A', to: 'B', kind: 'uses' }])).toEqual([]);
    expect(checkRules(clean, [n('Order', 'domain')], [{ from: 'Order', to: 'Ghost', kind: 'uses' }])).toEqual([]);
  });

  it('words a dispatches edge', () => {
    const v = checkRules(clean, [n('Order', 'domain'), n('CreateOrderHandler', 'application')], [{ from: 'Order', to: 'CreateOrderHandler', kind: 'dispatches' }]);
    expect(v[0]!.message).toBe('Domain must not depend on Application: Order dispatches to CreateOrderHandler');
  });

  it('displays generic names with arity as <T>', () => {
    const v = checkRules(clean, [n('Order', 'domain'), n('Repository`1', 'infrastructure')], [{ from: 'Order', to: 'Repository`1', kind: 'uses' }]);
    expect(v[0]!.message).toBe('Domain must not depend on Infrastructure: Order uses Repository<T>');
  });
});
