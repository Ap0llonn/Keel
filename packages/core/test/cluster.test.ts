import { describe, expect, it } from 'vitest';
import { buildTypeGraph, clusterTypes } from '../src/index.js';
import { makeFacts, makeType } from './helpers.js';

const method = {
  name: 'Run', signature: 'Run()', returnType: 'void', parameters: [], isAsync: false,
  accessibility: 'public' as const, attributes: [], bodyKind: 'implemented' as const, flow: null,
};

const facts = makeFacts({
  types: [
    makeType({ name: 'UsersController', methods: [method] }),
    makeType({ name: 'ProductsController', methods: [method] }),
    makeType({ name: 'IUserSupervisor', kind: 'interface', methods: [method] }),
    makeType({ name: 'UserSupervisor', interfaces: ['Test.IUserSupervisor'], methods: [method], references: ['Test.Unknown'] }),
    makeType({ name: 'ProductSupervisor', methods: [method] }),
    makeType({ name: 'HealthCheck', methods: [method] }),
    makeType({ name: 'User', properties: [{ name: 'Id', type: 'int' }] }),
    makeType({ name: 'Repository`1', methods: [method] }),
  ],
});

describe('clusterTypes', () => {
  const clusters = clusterTypes(facts);
  const byKind = (k: string) => clusters.find((c) => c.kind === k)!;

  it('finds exactly the shared-suffix kinds plus Model', () => {
    expect(clusters.map((c) => c.kind)).toEqual(['Controller', 'Model', 'Supervisor']);
  });

  it('splits interfaces from implementations', () => {
    expect(byKind('Supervisor').interfaceIds).toEqual(['Test.IUserSupervisor']);
    expect(byKind('Supervisor').implementationIds).toEqual(
      expect.arrayContaining(['Test.UserSupervisor', 'Test.ProductSupervisor']),
    );
  });

  it('leaves unmatched and generic types unclustered', () => {
    const all = clusters.flatMap((c) => c.memberIds);
    expect(all).not.toContain('Test.HealthCheck');
    expect(all).not.toContain('Test.Repository`1');
  });

  it('needs distinct normalized stems to form a kind', () => {
    const f = makeFacts({
      types: [makeType({ name: 'UserService', methods: [method] }), makeType({ name: 'UsersService', methods: [method] })],
    });
    expect(clusterTypes(f).map((c) => c.kind)).toEqual([]);
  });
});

describe('buildTypeGraph', () => {
  const g = buildTypeGraph(facts);
  it('maps interfaces to implementations', () => {
    expect(g.implementations.get('Test.IUserSupervisor')).toEqual(['Test.UserSupervisor']);
  });
  it('drops references to unknown ids', () => {
    expect([...(g.uses.get('Test.UserSupervisor') ?? [])]).not.toContain('Test.Unknown');
  });
});
