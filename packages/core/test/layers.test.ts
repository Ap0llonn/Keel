import { describe, expect, it } from 'vitest';
import { buildTypeGraph, clusterTypes, orderLayers, type FactsDocument } from '../src/index.js';
import { chainFacts, m } from './fixtures.js';
import { makeType } from './helpers.js';

const layersOf = (facts: FactsDocument) =>
  orderLayers(facts, buildTypeGraph(facts), clusterTypes(facts)).map((l) => [l.kind, l.role, l.depth]);

describe('orderLayers', () => {
  it('orders the Controller → Supervisor → Repository chain, models last', () => {
    expect(layersOf(chainFacts())).toEqual([
      ['Controller', 'entry', 0],
      ['Supervisor', 'orchestration', 1],
      ['Repository', 'data-access', 2],
      ['Dto', 'model', 3],
      ['Model', 'model', 3],
    ]);
  });

  it('does not hang on a Supervisor ↔ Repository cycle', () => {
    const facts = chainFacts();
    const repo = facts.types.find((t) => t.name === 'UserRepository')!;
    repo.references.push('CleanApi.Application.Supervisors.UserSupervisor');
    const layers = layersOf(facts);
    expect(layers).toContainEqual(['Supervisor', 'orchestration', 1]);
    expect(layers).toContainEqual(['Repository', 'data-access', 2]);
  });

  it('marks unreachable kinds as other, sorted last', () => {
    const facts = chainFacts([
      makeType({ name: 'UserJob', methods: [m('Run')] }),
      makeType({ name: 'ProductJob', methods: [m('Run')] }),
    ]);
    expect(layersOf(facts).at(-1)).toEqual(['Job', 'other', null]);
  });

  it('treats a kind using a DbContext as data-access even when not deepest', () => {
    const ctx = makeType({ name: 'AppDbContext', baseType: 'Microsoft.EntityFrameworkCore.DbContext', methods: [m('Save')] });
    const store = (S: string) =>
      makeType({ name: `${S}Store`, methods: [m('Load')], constructorDependencies: [ctx.id, `Test.${S}Supervisor`] });
    const ctrl = (S: string) =>
      makeType({ name: `${S}sController`, attributes: ['ApiController'], methods: [m('Get')], constructorDependencies: [`Test.${S}Store`] });
    const sup = (S: string) => makeType({ name: `${S}Supervisor`, methods: [m('Run')] });
    const facts = {
      ...chainFacts(),
      types: [ctx, ...['User', 'Product'].flatMap((S) => [ctrl(S), store(S), sup(S)])],
      endpoints: [],
      registrations: [],
    };
    expect(layersOf(facts)).toEqual([
      ['Controller', 'entry', 0],
      ['Store', 'data-access', 1],
      ['Supervisor', 'orchestration', 2],
    ]);
  });
});

describe('orderLayers performance', () => {
  it('handles many mutually-referencing kinds quickly', () => {
    const kinds = Array.from({ length: 16 }, (_, i) => `K${String.fromCharCode(65 + i)}x`);
    const types = kinds.flatMap((k) =>
      ['User', 'Product'].map((S) =>
        makeType({
          name: `${S}${k}`,
          methods: [m('Run')],
          constructorDependencies: kinds.filter((o) => o !== k).map((o) => `Test.${S}${o}`),
        }),
      ),
    );
    const ctrl = ['User', 'Product'].map((S) =>
      makeType({ name: `${S}sController`, attributes: ['ApiController'], methods: [m('Get')],
        constructorDependencies: [`Test.${S}${kinds[0]}`] }),
    );
    const facts = { ...chainFacts(), types: [...ctrl, ...types], endpoints: [], registrations: [] };
    const start = performance.now();
    const layers = layersOf(facts);
    expect(performance.now() - start).toBeLessThan(1000);
    expect(layers.every(([, , d]) => d !== null)).toBe(true);
  });
});
