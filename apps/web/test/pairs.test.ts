import { describe, expect, it } from 'vitest';
import type { MapEdge, MapNode } from '@keel/core';
import { pairInterfaces } from '../lib/pairs';

function node(p: Partial<MapNode> & { id: string }): MapNode {
  return {
    name: p.id, kind: null, lane: null, row: 'Order', column: 'logic', columnReason: '', columnOverridden: false,
    typeKind: 'class', file: `${p.id}.cs`, methods: [], properties: [], dependencies: [], ...p,
  };
}
const impl = (from: string, to: string): MapEdge => ({ from, to, kind: 'implements' });
const uses = (from: string, to: string): MapEdge => ({ from, to, kind: 'uses' });

describe('pairInterfaces', () => {
  it('folds an interface with one implementation in the same cell into the class', () => {
    const map = {
      nodes: [node({ id: 'IOrderSupervisor', typeKind: 'interface' }), node({ id: 'OrderSupervisor' })],
      edges: [impl('OrderSupervisor', 'IOrderSupervisor')],
    };
    const paired = pairInterfaces(map);
    expect(paired.map.nodes.map((n) => n.id)).toEqual(['OrderSupervisor']);
    expect(paired.map.edges).toEqual([]);
    expect(paired.interfacesOf.get('OrderSupervisor')?.map((n) => n.id)).toEqual(['IOrderSupervisor']);
    expect(paired.classOf.get('IOrderSupervisor')).toBe('OrderSupervisor');
  });

  it('points links at the interface to the pair card and draws duplicates once', () => {
    const map = {
      nodes: [
        node({ id: 'OrdersController', column: 'entry' }),
        node({ id: 'IOrderSupervisor', typeKind: 'interface' }), node({ id: 'OrderSupervisor' }),
      ],
      edges: [
        uses('OrdersController', 'IOrderSupervisor'), uses('OrdersController', 'OrderSupervisor'),
        impl('OrderSupervisor', 'IOrderSupervisor'),
      ],
    };
    expect(pairInterfaces(map).map.edges).toEqual([uses('OrdersController', 'OrderSupervisor')]);
  });

  it('hides an interface whose implementation sits in another row or column', () => {
    const m = { nodes: [node({ id: 'IRepo', typeKind: 'interface', column: 'logic' }), node({ id: 'Repo', column: 'data', row: 'Product' }), node({ id: 'Sup' })],
      edges: [impl('Repo', 'IRepo'), uses('Sup', 'IRepo')] };
    const p = pairInterfaces(m);
    expect(p.map.nodes.map((n) => n.id)).toEqual(['Repo', 'Sup']);
    expect(p.map.edges).toEqual([uses('Sup', 'Repo')]);
    expect(p.classOf.get('IRepo')).toBe('Repo');
    expect(p.interfacesOf.get('Repo')!.map((n) => n.id)).toEqual(['IRepo']);
  });

  it('hides an interface with several implementations and fans its links out', () => {
    const m = { nodes: [node({ id: 'IRule', typeKind: 'interface' }), node({ id: 'A' }), node({ id: 'B' }), node({ id: 'C' }), node({ id: 'Svc' })],
      edges: [impl('A', 'IRule'), impl('B', 'IRule'), impl('C', 'IRule'), uses('Svc', 'IRule'), { from: 'P', to: 'IRule', kind: 'planned' } as MapEdge] };
    const p = pairInterfaces(m);
    expect(p.map.nodes.map((n) => n.id)).not.toContain('IRule');
    expect(p.map.edges).toEqual([uses('Svc', 'A'), uses('Svc', 'B'), uses('Svc', 'C'),
      { from: 'P', to: 'A', kind: 'planned' }, { from: 'P', to: 'B', kind: 'planned' }, { from: 'P', to: 'C', kind: 'planned' }]);
    expect(p.classOf.has('IRule')).toBe(false);
    expect(p.interfacesOf.get('B')!.map((n) => n.id)).toEqual(['IRule']);
  });

  it('lists every hidden interface of a class, by name', () => {
    const m = { nodes: [node({ id: 'IB', typeKind: 'interface' }), node({ id: 'IA', typeKind: 'interface' }), node({ id: 'X' })],
      edges: [impl('X', 'IB'), impl('X', 'IA')] };
    expect(pairInterfaces(m).interfacesOf.get('X')!.map((n) => n.id)).toEqual(['IA', 'IB']);
  });

  it('keeps an interface with no implementation on the map', () => {
    const m = { nodes: [node({ id: 'IOrphan', typeKind: 'interface' }), node({ id: 'Svc' })], edges: [uses('Svc', 'IOrphan')] };
    expect(pairInterfaces(m).map).toBe(m);
  });

  it('returns the same map when nothing pairs', () => {
    const map = { nodes: [node({ id: 'A' })], edges: [] as MapEdge[] };
    expect(pairInterfaces(map).map).toBe(map);
  });

  it('keeps an interface a card when a violation sits on its implements link', () => {
    const m = { nodes: [node({ id: 'IRepo', typeKind: 'interface' }), node({ id: 'Repo' })], edges: [impl('Repo', 'IRepo')] };
    expect(pairInterfaces(m).map.nodes.map((n) => n.id)).toEqual(['Repo']);
    const v = { ...m, violations: [{ from: 'Repo', to: 'IRepo', edgeKind: 'implements' }] };
    const p = pairInterfaces(v);
    expect(p.map.nodes.map((n) => n.id).sort()).toEqual(['IRepo', 'Repo']);
    expect(p.map.edges).toEqual([impl('Repo', 'IRepo')]);
    expect(p.interfacesOf.has('Repo')).toBe(false);
    expect(p.classOf.has('IRepo')).toBe(false);
  });
});
