import { describe, expect, it } from 'vitest';
import {
  buildArchitectureMap, buildTypeGraph, clusterTypes, deriveSliceTemplate, detectSlices, inferConventions,
  orderLayers, type Conventions,
} from '../src/index.js';
import { folderAppFacts } from './folderAppFixture.js';
import { m } from './fixtures.js';
import { makeType } from './helpers.js';

const NOW = new Date('2026-11-29T00:00:00Z');
const layered = (c: Conventions): Conventions => ({ ...c, architecture: { style: 'layered', source: 'user-edited' } });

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
    const rowOf = Object.fromEntries(buildArchitectureMap(facts, layered(inferConventions(facts, NOW))).nodes.map((n) => [n.name, n.row]));
    expect(rowOf['CancelOrderHandler']).toBe('Order');
    expect(rowOf['CancelOrderCommand']).toBe('Order');
    expect(rowOf['DeactivateCustomerHandler']).toBe('Customer');
    expect(rowOf['AppDb']).toBe('Other');
  });

  it('takes rows from feature folders in the vertical-slices style', () => {
    const facts = folderAppFacts();
    facts.types.push(makeType({
      name: 'Clock', id: 'App.Clock', namespace: 'App.Shared', project: 'App', file: 'Shared/Clock.cs',
      methods: [m('Now')], constructorDependencies: ['App.IOrderService'],
    }));
    const conv = inferConventions(facts, NOW);
    expect(conv.architecture).toEqual({ style: 'vertical-slices', source: 'detected' });
    const map = buildArchitectureMap(facts, conv);
    expect(map.style.id).toBe('vertical-slices');
    const rowOf = Object.fromEntries(map.nodes.map((n) => [n.name, n.row]));
    expect(rowOf['Clock']).toBe('Shared');
    expect(rowOf['CancelOrderHandler']).toBe('Orders');
    expect(rowOf['AppDb']).toBe('Other');
    expect(map.rows.map((r) => r.name)).toEqual(['Customers', 'Orders', 'Shared', 'Other']);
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
