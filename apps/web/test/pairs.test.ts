import { describe, expect, it } from 'vitest';
import type { MapEdge, MapNode } from '@slice-planner/core';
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
    expect(paired.interfaceOf.get('OrderSupervisor')?.id).toBe('IOrderSupervisor');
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

  it('keeps an interface with several implementations on its own card', () => {
    const map = {
      nodes: [node({ id: 'IQuery', typeKind: 'interface' }), node({ id: 'GetA' }), node({ id: 'GetB' })],
      edges: [impl('GetA', 'IQuery'), impl('GetB', 'IQuery')],
    };
    const paired = pairInterfaces(map);
    expect(paired.map.nodes).toHaveLength(3);
    expect(paired.map.edges).toHaveLength(2);
    expect(paired.interfaceOf.size).toBe(0);
  });

  it('keeps an interface whose implementation sits in another row or column', () => {
    const map = {
      nodes: [
        node({ id: 'IA', typeKind: 'interface' }), node({ id: 'A', row: 'Other' }),
        node({ id: 'IB', typeKind: 'interface' }), node({ id: 'B', column: 'data' }),
      ],
      edges: [impl('A', 'IA'), impl('B', 'IB')],
    };
    expect(pairInterfaces(map).map.nodes).toHaveLength(4);
  });

  it('pairs a class with the first of two pairable interfaces by name', () => {
    const map = {
      nodes: [
        node({ id: 'IB', typeKind: 'interface' }), node({ id: 'IA', typeKind: 'interface' }), node({ id: 'C' }),
      ],
      edges: [impl('C', 'IB'), impl('C', 'IA')],
    };
    const paired = pairInterfaces(map);
    expect(paired.interfaceOf.get('C')?.id).toBe('IA');
    expect(paired.map.nodes.map((n) => n.id).sort()).toEqual(['C', 'IB']);
    expect(paired.map.edges).toEqual([impl('C', 'IB')]);
  });

  it('returns the same map when nothing pairs', () => {
    const map = { nodes: [node({ id: 'A' })], edges: [] as MapEdge[] };
    expect(pairInterfaces(map).map).toBe(map);
  });
});
