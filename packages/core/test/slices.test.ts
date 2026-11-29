import { describe, expect, it } from 'vitest';
import {
  buildTypeGraph, clusterTypes, deriveSliceTemplate, detectSlices, orderLayers, type FactsDocument,
} from '../src/index.js';
import { chainFacts, m } from './fixtures.js';
import { makeFacts, makeType } from './helpers.js';

function run(facts: FactsDocument) {
  const clusters = clusterTypes(facts);
  const layers = orderLayers(facts, buildTypeGraph(facts), clusters);
  const slices = detectSlices(facts, clusters, layers);
  return { slices, template: deriveSliceTemplate(slices, clusters, layers) };
}

describe('detectSlices', () => {
  it('detects User and Product slices with all their components', () => {
    const { slices } = run(chainFacts());
    expect(slices.map((s) => s.name)).toEqual(['Product', 'User']);
    const user = slices.find((s) => s.name === 'User')!;
    expect(user.components.map((c) => c.kind).sort()).toEqual(['Controller', 'Dto', 'Model', 'Repository', 'Supervisor']);
    expect(user.components.find((c) => c.kind === 'Supervisor')!.typeIds).toEqual([
      'CleanApi.Application.Supervisors.IUserSupervisor',
      'CleanApi.Application.Supervisors.UserSupervisor',
    ]);
  });

  it('puts a plural controller stem into the singular slice', () => {
    const user = run(chainFacts()).slices.find((s) => s.name === 'User')!;
    expect(user.components.find((c) => c.kind === 'Controller')!.typeIds).toEqual([
      'CleanApi.Api.Controllers.UsersController',
    ]);
  });

  it('does not make a slice from a lone type', () => {
    const facts = chainFacts([makeType({ name: 'HealthController', attributes: ['ApiController'], methods: [m('Get')] })]);
    expect(run(facts).slices.map((s) => s.name)).not.toContain('Health');
  });
});

describe('deriveSliceTemplate', () => {
  it('derives the typical chain with interface pairing', () => {
    expect(run(chainFacts()).template).toEqual({
      steps: [
        { kind: 'Controller', paired: false },
        { kind: 'Supervisor', paired: true },
        { kind: 'Repository', paired: true },
        { kind: 'Dto', paired: false },
        { kind: 'Model', paired: false },
      ],
    });
  });

  it('returns null when there are no slices', () => {
    expect(run(makeFacts({})).template).toBeNull();
  });
});
