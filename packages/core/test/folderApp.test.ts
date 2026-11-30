import { describe, expect, it } from 'vitest';
import {
  buildArchitectureMap, buildTypeGraph, clusterTypes, deriveSliceTemplate, detectSlices, inferConventions,
  orderLayers, type FactsDocument, type TypeFact,
} from '../src/index.js';
import { m } from './fixtures.js';
import { makeFacts, makeType } from './helpers.js';

/**
 * One project, feature folders, MediatR: the shape of `fixtures/dotnet/FolderApi`.
 * Controllers reach handlers only through `IMediator.Send(new CancelOrderCommand(..))`.
 */
function folderAppFacts(): FactsDocument {
  const t = (name: string, folder: string, p: Partial<TypeFact> = {}) =>
    makeType({ name, id: `App.${name}`, namespace: `App.${folder.replace(/\//g, '.')}`, project: 'App', file: `${folder}/${name}.cs`, ...p });
  const feature = (S: string, verb: string) => {
    const dir = `Features/${S}s`;
    return [
      t(`${S}sController`, dir, {
        attributes: ['ApiController'],
        methods: [m('Get')],
        constructorDependencies: [`App.I${S}Service`, 'MediatR.IMediator'],
        references: [`App.${verb}${S}Command`],
      }),
      t(`I${S}Service`, dir, { kind: 'interface', methods: [m('GetAsync')] }),
      t(`${S}Service`, dir, { interfaces: [`App.I${S}Service`], methods: [m('GetAsync')], constructorDependencies: [`App.I${S}Repository`] }),
      t(`I${S}Repository`, dir, { kind: 'interface', methods: [m('GetAsync')] }),
      t(`${S}Repository`, dir, { interfaces: [`App.I${S}Repository`], methods: [m('GetAsync')], constructorDependencies: ['App.AppDb'] }),
      t(`${S}Policy`, dir, { methods: [m('CanChange')], references: [`App.${S}`] }),
      t(`${verb}${S}Command`, dir, { kind: 'record', interfaces: ['MediatR.IRequest`1'], properties: [{ name: 'Id', type: 'int' }] }),
      t(`${verb}${S}Handler`, dir, {
        interfaces: ['MediatR.IRequestHandler`2'],
        methods: [m('Handle')],
        constructorDependencies: [`App.I${S}Repository`, `App.${S}Policy`],
        references: [`App.${verb}${S}Command`],
      }),
      t(S, dir, { properties: [{ name: 'Id', type: 'int' }] }),
      t(`${S}Dto`, dir, { kind: 'record', properties: [{ name: 'Id', type: 'int' }] }),
    ];
  };
  const reg = (service: string, implementation: string, lifetime = 'Scoped') =>
    ({ service: `App.${service}`, implementation: `App.${implementation}`, lifetime, file: 'Program.cs', line: 1 });
  return makeFacts({
    solutionPath: 'App.csproj',
    types: [
      ...feature('Order', 'Cancel'),
      ...feature('Customer', 'Deactivate'),
      t('AppDb', 'Data', { properties: [{ name: 'Orders', type: 'List<Order>' }] }),
    ],
    registrations: [
      reg('AppDb', 'AppDb', 'Singleton'),
      ...['Order', 'Customer'].flatMap((S) => [
        reg(`I${S}Service`, `${S}Service`),
        reg(`I${S}Repository`, `${S}Repository`),
        reg(`${S}Policy`, `${S}Policy`),
      ]),
    ],
  });
}

const NOW = new Date('2026-11-29T00:00:00Z');

describe('a single-project app with MediatR handlers', () => {
  it('links a type that creates a command to the command handler', () => {
    const graph = buildTypeGraph(folderAppFacts());
    expect([...graph.dispatches.get('App.OrdersController')!]).toEqual(['App.CancelOrderHandler']);
    expect(graph.dispatches.get('App.CancelOrderHandler')).toBeUndefined();
  });

  it('places handlers and the policies they use in the layer order', () => {
    const facts = folderAppFacts();
    const layers = orderLayers(facts, buildTypeGraph(facts), clusterTypes(facts)).map((l) => [l.kind, l.role, l.depth]);
    expect(layers).toContainEqual(['Handler', 'orchestration', 1]);
    expect(layers).toContainEqual(['Policy', 'orchestration', 2]);
    expect(layers).toContainEqual(['Repository', 'data-access', 2]);
  });

  it('draws a dispatches edge from the controller to the handler', () => {
    const facts = folderAppFacts();
    const map = buildArchitectureMap(facts, inferConventions(facts, NOW));
    expect(map.edges).toContainEqual({ from: 'App.OrdersController', to: 'App.CancelOrderHandler', kind: 'dispatches' });
  });

  it('puts action-named handlers and commands in their entity row', () => {
    const facts = folderAppFacts();
    const rowOf = Object.fromEntries(buildArchitectureMap(facts, inferConventions(facts, NOW)).nodes.map((n) => [n.name, n.row]));
    expect(rowOf['CancelOrderHandler']).toBe('Order');
    expect(rowOf['CancelOrderCommand']).toBe('Order');
    expect(rowOf['DeactivateCustomerHandler']).toBe('Customer');
    expect(rowOf['AppDb']).toBe('Other');
  });

  it('keeps action-named kinds out of the new-slice template', () => {
    const facts = folderAppFacts();
    const clusters = clusterTypes(facts);
    const layers = orderLayers(facts, buildTypeGraph(facts), clusters);
    const template = deriveSliceTemplate(detectSlices(facts, clusters, layers), clusters, layers)!;
    expect(template.steps.map((s) => s.kind)).not.toContain('Handler');
    expect(template.steps.map((s) => s.kind)).not.toContain('Command');
    expect(template.steps.map((s) => s.kind)).toContain('Policy');
  });

  it('learns the feature folder of action-named kinds from the entity', () => {
    const conv = inferConventions(folderAppFacts(), NOW);
    const handler = conv.components.find((c) => c.kind === 'Handler')!;
    expect(handler.placement.folderPattern).toBe('Features/{Names}');
    expect(handler.placement.namespacePattern).toBe('App.Features.{Names}');
  });

  it('gives a kind a registration line only when most of its classes are registered', () => {
    const conv = inferConventions(folderAppFacts(), NOW);
    expect(conv.components.find((c) => c.kind === 'Model')!.registration).toBeNull();
    expect(conv.components.find((c) => c.kind === 'Policy')!.registration!.callPattern).toBe('AddScoped<{Name}Policy>()');
  });
});
