import { describe, expect, it } from 'vitest';
import { columnOverride } from '../lib/roles';

const node = (p: { columnOverridden: boolean; columnOverrideKey?: string }) => ({ id: 'App.Orders.OrderDto', ...p });

describe('columnOverride', () => {
  it('is none for a computed column', () => {
    expect(columnOverride(node({ columnOverridden: false }))).toEqual({ kind: 'none' });
  });
  it('offers Reset only when the type id key set the column', () => {
    expect(columnOverride(node({ columnOverridden: true, columnOverrideKey: 'App.Orders.OrderDto' }))).toEqual({ kind: 'id' });
  });
  it('points at conventions.json for a name key', () => {
    expect(columnOverride(node({ columnOverridden: true, columnOverrideKey: 'OrderDto' }))).toEqual({ kind: 'name', key: 'OrderDto' });
  });
});
