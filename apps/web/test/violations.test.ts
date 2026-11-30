import { describe, expect, it } from 'vitest';
import type { Violation } from '@keel/core';
import { edgeViolations, groupByRule, violationEdge, violationIndex, violationKey, violationsOf } from '../lib/violations';

const v = (from: string, to: string, rule: Violation['rule'], edgeKind: Violation['edgeKind'] = 'uses'): Violation => ({
  from, to, edgeKind, rule, message: `${from} ${edgeKind} ${to}`,
});

describe('violations', () => {
  const rows = v('OrderService', 'CustomerService', 'rows');
  const col = v('Order', 'OrderRepository', 'column');
  const col2 = v('Order', 'OrderRepository', 'column', 'inherits');
  const map = { violations: [rows, col, col2] };

  it('keys a violation by from>to>kind', () => {
    expect(violationKey('A', 'B', 'uses')).toBe('A>B>uses');
    const index = violationIndex(map);
    expect(index.get('Order>OrderRepository>uses')).toEqual([col]);
    expect(index.get('Order>OrderRepository>inherits')).toEqual([col2]);
    expect(index.get('OrderService>CustomerService>uses')).toEqual([rows]);
    expect(index.has('OrderRepository>Order>uses')).toBe(false);
  });

  it('lists the violations a type is the source or the target of', () => {
    expect(violationsOf(map, 'Order')).toEqual([col, col2]);
    expect(violationsOf(map, 'CustomerService')).toEqual([rows]);
    expect(violationsOf(map, 'Nobody')).toEqual([]);
  });

  it('groups by rule, column rules first', () => {
    const groups = groupByRule([rows, col, col2]);
    expect(groups.map((g) => g.rule)).toEqual(['column', 'rows']);
    expect(groups[0]!.violations).toEqual([col, col2]);
    expect(groups[1]!.violations).toEqual([rows]);
    expect(groupByRule([rows]).map((g) => g.rule)).toEqual(['rows']);
  });
});

describe('edgeViolations', () => {
  const onIface = v('OrdersController', 'IOrderRepository', 'column');
  const rowsV = v('OrderService', 'Customer', 'rows');
  const index = violationIndex({ violations: [onIface, rowsV] });
  const originOf = new Map([['OrderService@Orders', 'OrderService'], ['Customer@Orders', 'Customer']]);
  const realOf = (id: string) => originOf.get(id) ?? id;
  const interfaceOf = new Map([['OrderRepository', [{ id: 'IOrderRepository' }]]]);

  it('finds a violation on the interface folded into a pair card', () => {
    expect(edgeViolations(index, realOf, interfaceOf, { from: 'OrdersController', to: 'OrderRepository', kind: 'uses' })).toEqual([onIface]);
    expect(edgeViolations(index, realOf, interfaceOf, { from: 'OrdersController', to: 'OrderRepository', kind: 'inherits' })).toEqual([]);
  });

  it('finds a violation keyed on any interface folded into either end', () => {
    const idx = violationIndex({ violations: [v('X', 'IB', 'column', 'uses')] });
    const ifaces = new Map([['Foo', [{ id: 'IA' }, { id: 'IB' }]]]);
    expect(edgeViolations(idx, (id) => id, ifaces, { from: 'X', to: 'Foo', kind: 'uses' })).toHaveLength(1);
  });

  it('finds a violation on an edge between copies of shared types', () => {
    expect(edgeViolations(index, realOf, interfaceOf, { from: 'OrderService@Orders', to: 'Customer@Orders', kind: 'uses' })).toEqual([rowsV]);
    expect(edgeViolations(index, realOf, interfaceOf, { from: 'Customer@Orders', to: 'OrderService@Orders', kind: 'uses' })).toEqual([]);
  });
});

describe('violationEdge', () => {
  it('draws a broken edge as a violation edge carrying the messages for its tooltip', () => {
    const a = v('A', 'B', 'column');
    const b = v('A', 'B', 'rows');
    expect(violationEdge([a, b], undefined)).toEqual({
      type: 'violation', className: 'violation', label: '⚠', ariaLabel: 'A uses B\nA uses B', data: { messages: 'A uses B\nA uses B' },
    });
    expect(violationEdge([a], 'sends')!.label).toBe('sends');
    expect(violationEdge([], 'sends')).toBeNull();
  });
});
