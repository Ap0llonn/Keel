import { describe, expect, it } from 'vitest';
import {
  buildArchitectureMap, inferConventions, MAP_SCHEMA_VERSION, OTHER_ROW, parseArchitectureMap, resolveStyle, STYLES,
  type Conventions,
} from '../src/index.js';
import { chainFacts, m } from './fixtures.js';
import { makeType } from './helpers.js';

const REPO = 'CleanApi.Infrastructure.Repositories.';
const SUP = 'CleanApi.Application.Supervisors.';
const now = new Date('2026-11-29T12:00:00Z');

function facts(extra = [] as ReturnType<typeof makeType>[]) {
  const f = chainFacts([
    makeType({ name: 'Repository`1', id: `${REPO}Repository\`1`, methods: [m('Count')] }),
    ...extra,
  ]);
  f.diagnostics = ['Warning: x'];
  return f;
}

/** The map in the Layered style: entry / logic / data columns. */
function build(f = facts()) {
  return buildArchitectureMap(f, inferConventions(f, now), { style: 'layered' });
}

describe('buildArchitectureMap', () => {
  it('uses the conventions layers as lanes and slices as rows', () => {
    const f = facts();
    const map = buildArchitectureMap(f, inferConventions(f, now));
    expect(map.lanes).toEqual(inferConventions(f, now).layers);
    expect(map.rows.map((r) => r.name)).toEqual(['Product', 'User', OTHER_ROW]);
    expect(map.diagnostics).toEqual(['Warning: x']);
    expect(map.solutionPath).toBe('CleanApi.sln');
    expect(map.generatedAt).toBe(now.toISOString());
  });

  it('methods carry signature and hasFlow, never the flow itself', () => {
    const flow = { spans: [], steps: [] };
    const f = facts();
    const sup = f.types.find((t) => t.id === `${SUP}UserSupervisor`)!;
    sup.methods = [{ ...m('Ping'), flow }, m('Pong')];
    sup.constructorFlow = flow;
    const node = build(f).nodes.find((n) => n.id === sup.id)!;
    expect(node.methods.map((x) => [x.signature, x.hasFlow])).toEqual([['Ping()', true], ['Pong()', false]]);
    expect(node.methods.every((x) => !('flow' in x))).toBe(true);
    expect(node.hasConstructorFlow).toBe(true);
    expect(build().nodes.find((n) => n.id === sup.id)!.hasConstructorFlow).toBe(false);
  });

  it('places clustered types in their lane and slice', () => {
    const node = build().nodes.find((n) => n.id === `${SUP}UserSupervisor`)!;
    expect(node).toMatchObject({ lane: 'Supervisor', row: 'User', kind: 'Supervisor', typeKind: 'class' });
    expect(node.dependencies).toContain('CleanApi.Application.Abstractions.IUserRepository');
    expect(node.methods.map((x) => x.name)).toEqual(['Get']);
  });

  it('includes unclustered types connected to the architecture, in the Other row', () => {
    expect(build().nodes.find((n) => n.id === `${REPO}Repository\`1`)).toMatchObject({ lane: null, row: OTHER_ROW, kind: null });
  });

  it('draws uses and implements edges between nodes only', () => {
    const map = build();
    expect(map.edges).toContainEqual({ from: `${SUP}UserSupervisor`, to: `${SUP}IUserSupervisor`, kind: 'implements' });
    expect(map.edges).toContainEqual({ from: `${REPO}UserRepository`, to: `${REPO}Repository\`1`, kind: 'inherits' });
    expect(map.edges).toContainEqual({ from: 'CleanApi.Api.Controllers.UsersController', to: `${SUP}IUserSupervisor`, kind: 'uses' });
    const ids = new Set(map.nodes.map((n) => n.id));
    expect(map.edges.every((e) => ids.has(e.from) && ids.has(e.to))).toBe(true);
    expect(new Set(map.edges.map((e) => `${e.from}>${e.to}>${e.kind}`)).size).toBe(map.edges.length);
  });

  it('leaves out isolated types and the Other row when unused', () => {
    const f = chainFacts([makeType({ name: 'HealthCheck', methods: [m('Ping')] })]);
    const map = buildArchitectureMap(f, inferConventions(f, now));
    expect(map.nodes.map((n) => n.name)).not.toContain('HealthCheck');
    expect(map.rows.map((r) => r.name)).not.toContain(OTHER_ROW);
  });
});

describe('buildArchitectureMap with an unknown language', () => {
  it('builds the same rows and reports the missing profile', () => {
    const f = facts();
    const k = { ...f, language: 'kotlin' };
    const map = buildArchitectureMap(k, inferConventions(k, now));
    expect(map.rows).toEqual(build(f).rows);
    expect(map.diagnostics.some((d) => d.startsWith('Profile: No profile for "kotlin"'))).toBe(true);
  });
});

describe('map columns', () => {
  const byName = (map: ReturnType<typeof build>, name: string) => map.nodes.find((n) => n.name === name)!;

  it('places each node in a column with its reason', () => {
    const map = build();
    expect(map.schemaVersion).toBe(8);
    expect(MAP_SCHEMA_VERSION).toBe(8);
    expect(map.columns.map((c) => c.id)).toEqual(['entry', 'logic', 'data']);
    expect(byName(map, 'UsersController')).toMatchObject({ column: 'entry', columnOverridden: false });
    expect(byName(map, 'UserSupervisor').column).toBe('logic');
    expect(byName(map, 'UserRepository').column).toBe('data');
    expect(byName(map, 'Repository`1').column).toBe('data');
    expect(byName(map, 'UserSupervisor').columnReason).toMatch(/^Logic: /);
  });

  it('round-trips through parseArchitectureMap and rejects a schema-7 map', () => {
    for (const style of ['layered', 'clean', 'vertical-slices']) {
      const f = facts();
      const map = buildArchitectureMap(f, inferConventions(f, now), { style });
      expect(parseArchitectureMap(JSON.parse(JSON.stringify(map)))).toEqual(map);
    }
    const old = { ...JSON.parse(JSON.stringify(build())), schemaVersion: 7 };
    expect(parseArchitectureMap(old)).toBeNull();
  });

  it('lists the endpoints of controller nodes', () => {
    const f = facts();
    const type = f.types.find((t) => t.name === 'UsersController')!;
    f.endpoints = [{ kind: 'controller', typeId: type.id, method: 'Get', httpMethod: 'GET', route: 'api/users', file: type.file, line: 12 }];
    expect(build(f).endpoints).toEqual([
      { id: 'GET api/users', httpMethod: 'GET', route: 'api/users', typeId: type.id, method: 'Get', signature: 'Get()' },
    ]);
  });

  it('applies conventions overrides and reports unknown ones', () => {
    const f = facts();
    const c = inferConventions(f, now);
    const layered = { style: 'layered' };
    const over = buildArchitectureMap(f, { ...c, columns: { UserDto: 'data' } }, layered);
    expect(byName(over, 'UserDto')).toMatchObject({ column: 'data', columnOverridden: true, columnOverrideKey: 'UserDto' });
    expect(parseArchitectureMap(JSON.parse(JSON.stringify(over)))).toEqual(over);
    const nope = buildArchitectureMap(f, { ...c, columns: { Nope: 'data' } }, layered);
    expect(nope.diagnostics).toContain('conventions.json: columns.layered.Nope: no such type');
  });
});

describe('map in an architecture style', () => {
  const columnOf = (map: ReturnType<typeof build>) => Object.fromEntries(map.nodes.map((n) => [n.id, n.column]));
  const APP = 'CleanApi.Application.Abstractions.';

  it('builds the Clean Architecture columns from the detected style', () => {
    const f = chainFacts();
    const map = buildArchitectureMap(f, inferConventions(f, now));
    expect(map.style).toEqual({
      id: 'clean', displayName: 'Clean Architecture',
      reason: 'Projects CleanApi.Application, CleanApi.Domain, CleanApi.Infrastructure',
    });
    expect('styles' in map).toBe(false);
    expect(map.columns.map((c) => c.id)).toEqual(['presentation', 'application', 'domain', 'infrastructure']);
    expect(map.columns[0]).toEqual({ id: 'presentation', label: 'Presentation', subtitle: 'API', role: 'entry' });
    expect(map.violations).toEqual([]);
    expect(columnOf(map)[`${APP}IUserRepository`]).toBe('application');
    expect(columnOf(map)['CleanApi.Infrastructure.Repositories.UserRepository']).toBe('infrastructure');
  });

  it('keeps the layer columns in the Layered style', () => {
    const f = chainFacts();
    const map = buildArchitectureMap(f, inferConventions(f, now), { style: 'layered' });
    expect(map.style.id).toBe('layered');
    expect(map.style.displayName).toBe('Layered');
    expect(map.columns.map((c) => c.id)).toEqual(['entry', 'logic', 'data']);
    expect(map.violations).toEqual([]);
    // Captured from the schema-5 build before styles existed.
    expect(map.nodes.map((n) => ({ id: n.id, column: n.column }))).toEqual([
      { id: 'CleanApi.Api.Controllers.ProductsController', column: 'entry' },
      { id: 'CleanApi.Api.Controllers.UsersController', column: 'entry' },
      { id: 'CleanApi.Application.Abstractions.IProductRepository', column: 'data' },
      { id: 'CleanApi.Application.Abstractions.IUserRepository', column: 'data' },
      { id: 'CleanApi.Application.Dtos.ProductDto', column: 'logic' },
      { id: 'CleanApi.Application.Dtos.UserDto', column: 'logic' },
      { id: 'CleanApi.Application.Supervisors.IProductSupervisor', column: 'logic' },
      { id: 'CleanApi.Application.Supervisors.IUserSupervisor', column: 'logic' },
      { id: 'CleanApi.Application.Supervisors.ProductSupervisor', column: 'logic' },
      { id: 'CleanApi.Application.Supervisors.UserSupervisor', column: 'logic' },
      { id: 'CleanApi.Domain.Entities.Product', column: 'data' },
      { id: 'CleanApi.Domain.Entities.User', column: 'data' },
      { id: 'CleanApi.Infrastructure.Repositories.ProductRepository', column: 'data' },
      { id: 'CleanApi.Infrastructure.Repositories.UserRepository', column: 'data' },
    ]);
  });

  it('resolves the detected style, or a known option, and ignores an unknown one', () => {
    const f = chainFacts();
    expect(resolveStyle(f)).toEqual({
      style: STYLES.find((st) => st.id === 'clean'), reason: 'Projects CleanApi.Application, CleanApi.Domain, CleanApi.Infrastructure',
    });
    expect(resolveStyle(f, { style: 'layered' }).style.id).toBe('layered');
    expect(resolveStyle(f, { style: 'hexagonal' }).style.id).toBe('clean');
  });

  it('ignores an `architecture` field left in an old conventions.json', () => {
    const f = chainFacts();
    const old = { ...inferConventions(f, now), architecture: { style: 'layered', source: 'user-edited' } } as unknown as Conventions;
    const map = buildArchitectureMap(f, old);
    expect(map.style.id).toBe('clean');
    expect(map.diagnostics.filter((d) => d.includes('architecture'))).toEqual([]);
  });

  it('says when the saved overrides belong to another style', () => {
    const f = chainFacts();
    const c = { ...inferConventions(f, now), columns: { UserDto: 'data' } };
    const map = buildArchitectureMap(f, c);
    expect(map.diagnostics).toContain('Column overrides saved for Layered do not apply to Clean Architecture');
    expect(map.nodes.every((n) => !n.columnOverridden)).toBe(true);
  });

  it('applies the style\'s own overrides, without warning about types left off the map', () => {
    const f = chainFacts([makeType({ name: 'HealthCheck', methods: [m('Ping')] })]);
    const c = { ...inferConventions(f, now), columns: { clean: { UserDto: 'domain', HealthCheck: 'domain' } } };
    const map = buildArchitectureMap(f, c);
    expect(map.nodes.find((n) => n.name === 'UserDto')).toMatchObject({ column: 'domain', columnOverridden: true, columnOverrideKey: 'UserDto' });
    expect(map.diagnostics.filter((d) => d.includes('no such type'))).toEqual([]);
  });

  it('reports rule violations on the final edges', () => {
    const f = chainFacts();
    const c = { ...inferConventions(f, now), columns: { clean: { IUserRepository: 'infrastructure' } } };
    const map = buildArchitectureMap(f, c);
    expect(map.violations).toContainEqual({
      from: 'CleanApi.Application.Supervisors.UserSupervisor', to: `${APP}IUserRepository`, edgeKind: 'uses', rule: 'column',
      message: 'Application must not depend on Infrastructure: UserSupervisor uses IUserRepository',
    });
    expect(map.violations.every((v) => map.edges.some((e) => e.from === v.from && e.to === v.to && e.kind === v.edgeKind))).toBe(true);
  });
});

describe('detected style reason on the map', () => {
  it('is carried by the map style and survives parsing', () => {
    const f = chainFacts();
    const map = buildArchitectureMap(f, inferConventions(f, now));
    expect(map.style.reason).toBe('Projects CleanApi.Application, CleanApi.Domain, CleanApi.Infrastructure');
    expect(parseArchitectureMap(JSON.parse(JSON.stringify(map)))).toEqual(map);
  });
});
