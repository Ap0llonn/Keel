import { describe, expect, it } from 'vitest';
import { mapEndpoints, type EndpointFact, type MethodFact } from '../src/index.js';
import { m } from './fixtures.js';
import { makeFacts, makeType } from './helpers.js';

const ep = (p: Partial<EndpointFact>): EndpointFact => ({
  kind: 'controller', typeId: 'Test.C', method: 'Get', httpMethod: 'GET', route: 'api/a', file: 'C.cs', line: 5, ...p,
});
const withFlow = (name: string, signature: string, startLine: number): MethodFact => ({
  ...m(name), signature,
  flow: { spans: [{ file: 'C.cs', startLine, endLine: startLine + 3, text: '' }], steps: [] },
});
const facts = (endpoints: EndpointFact[], methods: MethodFact[] = [m('Get')]) =>
  makeFacts({ types: [makeType({ name: 'C', methods })], endpoints });
const ids = new Set(['Test.C']);

describe('mapEndpoints', () => {
  it('maps a controller action to its method signature', () => {
    expect(mapEndpoints(facts([ep({})]), ids)).toEqual([
      { id: 'GET api/a', httpMethod: 'GET', route: 'api/a', typeId: 'Test.C', method: 'Get', signature: 'Get()' },
    ]);
  });

  it('picks the overload whose body follows the endpoint line', () => {
    const f = facts([ep({ line: 28 })], [withFlow('Get', 'Get(int id)', 10), withFlow('Get', 'Get(string s)', 30)]);
    expect(mapEndpoints(f, ids)[0]!.signature).toBe('Get(string s)');
  });

  it('falls back to the only method with that name when it has no flow', () => {
    expect(mapEndpoints(facts([ep({ line: 28 })], [m('Get'), m('Other')]), ids)[0]!.signature).toBe('Get()');
  });

  it('falls back to the first overload by signature when several have no matching body', () => {
    const f = facts([ep({ line: 99 })], [withFlow('Get', 'Get(string s)', 30), withFlow('Get', 'Get(int id)', 10)]);
    expect(mapEndpoints(f, ids)[0]!.signature).toBe('Get(int id)');
  });

  it('drops minimal-API endpoints (typeId null) and types not on the map', () => {
    const f = facts([ep({ typeId: null, method: null, kind: 'minimal' }), ep({ route: 'api/b' })]);
    expect(mapEndpoints(f, ids).map((e) => e.route)).toEqual(['api/b']);
    expect(mapEndpoints(f, new Set())).toEqual([]);
  });

  it('drops an endpoint whose method name does not exist', () => {
    expect(mapEndpoints(facts([ep({ method: 'Nope' })]), ids)).toEqual([]);
  });

  it('sorts by route then http method', () => {
    const f = facts([
      ep({ route: 'api/b' }), ep({ httpMethod: 'POST', route: 'api/a' }), ep({ route: 'api/a' }),
    ]);
    expect(mapEndpoints(f, ids).map((e) => e.id)).toEqual(['GET api/a', 'POST api/a', 'GET api/b']);
  });

  it('suffixes duplicate ids', () => {
    const f = facts([ep({ route: 'api/x' }), ep({ route: 'api/x', line: 9 }), ep({ route: 'api/x', line: 12 })]);
    expect(mapEndpoints(f, ids).map((e) => e.id)).toEqual(['GET api/x', 'GET api/x (2)', 'GET api/x (3)']);
  });

  it('numbers duplicate ids by type id, not by facts order', () => {
    const f = makeFacts({
      types: [makeType({ name: 'A', methods: [m('Get')] }), makeType({ name: 'B', methods: [m('Get')] })],
      endpoints: [ep({ typeId: 'Test.B', route: 'api/x' }), ep({ typeId: 'Test.A', route: 'api/x' })],
    });
    const out = mapEndpoints(f, new Set(['Test.A', 'Test.B']));
    expect(out.map((e) => [e.id, e.typeId])).toEqual([['GET api/x', 'Test.A'], ['GET api/x (2)', 'Test.B']]);
  });
});
