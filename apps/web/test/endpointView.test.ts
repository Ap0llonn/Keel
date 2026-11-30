import { describe, expect, it } from 'vitest';
import type { MapEndpoint, TypeFlows } from '@keel/core';
import { cachedFlows, escapeAction, groupEndpoints, routesOf, rowIndent } from '../lib/endpointView';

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
