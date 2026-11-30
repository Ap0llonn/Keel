import { describe, expect, it } from 'vitest';
import { buildArchitectureMap, inferConventions, MAP_SCHEMA_VERSION, OTHER_ROW, parseArchitectureMap } from '../src/index.js';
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

function build(f = facts()) {
  return buildArchitectureMap(f, inferConventions(f, now));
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
    expect(map.schemaVersion).toBe(5);
    expect(MAP_SCHEMA_VERSION).toBe(5);
    expect(map.columns).toEqual(['entry', 'logic', 'data']);
    expect(byName(map, 'UsersController')).toMatchObject({ column: 'entry', columnOverridden: false });
    expect(byName(map, 'UserSupervisor').column).toBe('logic');
    expect(byName(map, 'UserRepository').column).toBe('data');
    expect(byName(map, 'Repository`1').column).toBe('data');
    expect(byName(map, 'UserSupervisor').columnReason).toMatch(/^Logic: /);
  });

  it('round-trips through parseArchitectureMap and rejects an unknown column', () => {
    const map = build();
    expect(parseArchitectureMap(JSON.parse(JSON.stringify(map)))).toEqual(map);
    const bad = JSON.parse(JSON.stringify(map));
    bad.nodes[0].column = 'domain';
    expect(parseArchitectureMap(bad)).toBeNull();
  });

  it('applies conventions overrides and reports unknown ones', () => {
    const f = facts();
    const c = inferConventions(f, now);
    const over = buildArchitectureMap(f, { ...c, columns: { UserDto: 'data' } });
    expect(byName(over, 'UserDto')).toMatchObject({ column: 'data', columnOverridden: true, columnOverrideKey: 'UserDto' });
    expect(parseArchitectureMap(JSON.parse(JSON.stringify(over)))).toEqual(over);
    const nope = buildArchitectureMap(f, { ...c, columns: { Nope: 'data' } });
    expect(nope.diagnostics).toContain('conventions.json: columns.Nope: no such type');
  });
});
