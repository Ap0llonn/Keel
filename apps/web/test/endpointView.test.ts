import { describe, expect, it } from 'vitest';
import type { MapEndpoint, MapNode, Step, TypeFlows } from '@keel/core';
import { expandEndpoint } from '../lib/endpoint';
import { cachedFlows, endpointPairs, escapeAction, groupEndpoints, routesOf, rowIndent } from '../lib/endpointView';
import { pairInterfaces } from '../lib/pairs';

const ep = (httpMethod: string, route: string, typeId: string): MapEndpoint =>
  ({ id: `${httpMethod} ${route}`, httpMethod, route, typeId, method: 'M', signature: 'M()' });

describe('groupEndpoints', () => {
  it('groups by controller, sorted by display name, keeping route order inside', () => {
    const list = [
      ep('GET', 'api/orders', 'App.OrdersController'),
      ep('GET', 'api/carts', 'App.CartsController'),
      ep('POST', 'api/orders', 'App.OrdersController'),
    ];
    const groups = groupEndpoints(list);
    expect(groups.map((g) => g.name)).toEqual(['CartsController', 'OrdersController']);
    expect(groups[1]!.endpoints.map((e) => e.id)).toEqual(['GET api/orders', 'POST api/orders']);
  });
  it('is empty for no endpoints', () => expect(groupEndpoints([])).toEqual([]));
});

it('routesOf keeps the type’s endpoints', () => {
  const list = [ep('GET', 'a', 'X'), ep('GET', 'b', 'Y')];
  expect(routesOf(list, 'Y').map((e) => e.route)).toEqual(['b']);
});

describe('escapeAction', () => {
  it('pops the drill-in first', () => expect(escapeAction(2, true)).toBe('back'));
  it('pops the drill-in opened from the map', () => expect(escapeAction(1, false)).toBe('back'));
  it('closes the endpoint view when nothing is drilled', () => expect(escapeAction(0, true)).toBe('close-endpoint'));
  it('does nothing on the map', () => expect(escapeAction(0, false)).toBeNull());
});

describe('cachedFlows', () => {
  const data = { typeId: 'A', constructorFlow: null, methods: [] } as TypeFlows;
  const cache = { A: { gen: 'g2', data }, B: { gen: 'g2', data: { error: 'boom' } }, C: { gen: 'g1', data } };
  const of = cachedFlows(cache, 'g2');
  it('returns current flows', () => expect(of('A')).toBe(data));
  it('maps an error to null', () => expect(of('B')).toBeNull());
  it('treats an older analysis or a missing entry as not fetched', () => {
    expect(of('C')).toBeUndefined();
    expect(of('D')).toBeUndefined();
  });
});

it('rowIndent adds call depth and branch nesting', () => {
  expect(rowIndent(0, 0)).toBe(0);
  expect(rowIndent(2, 1)).toBe(60);
});

describe('endpointPairs', () => {
  const node = (id: string, column: string, signature: string, typeKind = 'class') => ({
    id, name: id, row: 'R', column, typeKind, methods: [{ signature, name: signature.split('(')[0], hasFlow: true }],
  }) as unknown as MapNode;
  const call = (typeId: string, signature: string, impls: { typeId: string; signature: string }[] = []): Step => ({
    kind: 'call', target: { typeId, signature }, implementations: impls, awaited: false, span: 0, context: [], notImplemented: false,
  });
  const span = { file: 'f.cs', startLine: 1, endLine: 1, text: 'x();' };
  const flows = (typeId: string, signature: string, steps: Step[]): TypeFlows =>
    ({ typeId, constructorFlow: null, methods: [{ signature, name: signature, flow: { spans: [span], steps } }] }) as unknown as TypeFlows;
  const all: Record<string, TypeFlows> = {
    Ctrl: flows('Ctrl', 'Get()', [call('ISup', 'Run()', [{ typeId: 'Sup', signature: 'Run()' }])]),
    Sup: flows('Sup', 'Run()', [call('Repo', 'Find()')]),
    Repo: flows('Repo', 'Find()', []),
  };
  const analyzed = {
    nodes: [node('Ctrl', 'entry', 'Get()'), node('ISup', 'logic', 'Run()', 'interface'), node('Sup', 'logic', 'Run()'), node('Repo', 'data', 'Find()')],
    edges: [{ from: 'Sup', to: 'ISup', kind: 'implements' }],
  };
  // Planning focus hides Repo from the drawn map.
  const focused = { ...analyzed, nodes: analyzed.nodes.filter((n) => n.id !== 'Repo') };
  const expand = (p: { map: { nodes: MapNode[] }; classOf: Map<string, string> }) =>
    expandEndpoint({ typeId: 'Ctrl', signature: 'Get()' }, {
      flowsOf: (t) => all[t], map: p.map, classOf: p.classOf, choices: {}, folded: new Set(),
    }).rows.map((r) => [r.id, r.state ?? null]);

  it('expands a call into a type that focus hides', () => {
    expect(expand(endpointPairs(analyzed))).toEqual([['root', null], ['0', 'expanded'], ['0/0', 'expanded']]);
  });
  it('(the focused map would cut it)', () => {
    expect(expand(pairInterfaces(focused))).toEqual([['root', null], ['0', 'expanded'], ['0/0', 'leaf']]);
  });
});
