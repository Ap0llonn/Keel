import { describe, expect, it } from 'vitest';
import type { Violation } from '@keel/core';
import { groupByRule, violationIndex, violationKey, violationsOf } from '../lib/violations';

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
