import { describe, expect, it } from 'vitest';
import { replicateShared } from '../lib/shared';

type N = { id: string; row: string; typeKind: string };
type E = { from: string; to: string; kind: string };
const n = (id: string, row: string, typeKind = 'class'): N => ({ id, row, typeKind });
const e = (from: string, to: string, kind = 'uses'): E => ({ from, to, kind });
const ids = (m: { nodes: N[] }) => m.nodes.map((x) => `${x.id}|${x.row}`).sort();
const links = (m: { edges: E[] }) => m.edges.map((x) => `${x.from}>${x.to}`).sort();

describe('replicateShared', () => {
  it('moves an Other type used by one slice into that slice', () => {
    const r = replicateShared({ nodes: [n('Sup', 'Order'), n('Pricing', 'Other')], edges: [e('Sup', 'Pricing')] });
    expect(ids(r.map)).toEqual(['Pricing@Order|Order', 'Sup|Order']);
    expect(links(r.map)).toEqual(['Sup>Pricing@Order']);
    expect(r.originOf.get('Pricing@Order')).toBe('Pricing');
    expect(r.rowsOf.get('Pricing')).toEqual(['Order']);
  });

  it('copies a type used by two slices into both, each link staying in its row', () => {
    const r = replicateShared({
      nodes: [n('A', 'Order'), n('B', 'Product'), n('Pricing', 'Other')],
      edges: [e('A', 'Pricing'), e('B', 'Pricing')],
    });
    expect(ids(r.map)).toEqual(['A|Order', 'B|Product', 'Pricing@Order|Order', 'Pricing@Product|Product']);
    expect(links(r.map)).toEqual(['A>Pricing@Order', 'B>Pricing@Product']);
    expect(r.rowsOf.get('Pricing')).toEqual(['Order', 'Product']);
  });

  it('follows Other types transitively', () => {
    const r = replicateShared({
      nodes: [n('A', 'Order'), n('Pricing', 'Other'), n('Tax', 'Other')],
      edges: [e('A', 'Pricing'), e('Pricing', 'Tax')],
    });
    expect(ids(r.map)).toEqual(['A|Order', 'Pricing@Order|Order', 'Tax@Order|Order']);
    expect(links(r.map)).toEqual(['A>Pricing@Order', 'Pricing@Order>Tax@Order']);
  });

  it('brings the implementations of a reached interface', () => {
    const r = replicateShared({
      nodes: [n('A', 'Order'), n('IRule', 'Other', 'interface'), n('Bulk', 'Other'), n('Coupon', 'Other')],
      edges: [e('A', 'IRule'), e('Bulk', 'IRule', 'implements'), e('Coupon', 'IRule', 'implements')],
    });
    expect(ids(r.map)).toEqual(['A|Order', 'Bulk@Order|Order', 'Coupon@Order|Order', 'IRule@Order|Order']);
    expect(links(r.map)).toEqual(['A>IRule@Order', 'Bulk@Order>IRule@Order', 'Coupon@Order>IRule@Order']);
  });

  it('keeps unreached Other types, and their own dependencies, in Other', () => {
    const r = replicateShared({
      nodes: [n('A', 'Order'), n('Pricing', 'Other'), n('Job', 'Other'), n('Clock', 'Other')],
      edges: [e('A', 'Pricing'), e('Job', 'Pricing'), e('Job', 'Clock')],
    });
    expect(ids(r.map)).toEqual(['A|Order', 'Clock|Other', 'Job|Other', 'Pricing@Order|Order', 'Pricing|Other']);
    expect(links(r.map)).toEqual(['A>Pricing@Order', 'Job>Clock', 'Job>Pricing']);
    expect(r.rowsOf.get('Pricing')).toEqual(['Order', 'Other']);
  });

  it('leaves links between slices alone', () => {
    const r = replicateShared({ nodes: [n('A', 'Order'), n('Repo', 'Product')], edges: [e('A', 'Repo')] });
    expect(links(r.map)).toEqual(['A>Repo']);
  });

  it('draws a link once when two copies would duplicate it', () => {
    const r = replicateShared({
      nodes: [n('A', 'Order'), n('P', 'Other')],
      edges: [e('A', 'P'), e('A', 'P')],
    });
    expect(r.map.edges).toHaveLength(1);
  });

  it('returns the same map when nothing is shared', () => {
    const map = { nodes: [n('A', 'Order'), n('Job', 'Other')], edges: [e('Job', 'A')] };
    const r = replicateShared(map);
    expect(r.map).toBe(map);
    expect(r.originOf.size).toBe(0);
  });
});
