import { describe, expect, it } from 'vitest';
import type { ArchitectureMap, MapNode, Plan, PlanningNode } from '@slice-planner/core';
import { connectOptions, connectTarget, editContextFor, plannedOnExisting, saveIndicator } from '../lib/planning';
import type { PlanEntry } from '../lib/planSession';

const node = (id: string, row: string, typeKind: MapNode['typeKind'] = 'class'): MapNode => ({
  id, name: id.split('.').pop()!, kind: null, lane: null, row, typeKind, file: '', methods: [], properties: [], dependencies: [],
});
const map: ArchitectureMap = {
  schemaVersion: 2, generatedAt: '', solutionPath: 'A.sln', diagnostics: [], lanes: [], rows: [{ name: 'User' }],
  nodes: [node('App.IUserRepository', 'User', 'interface'), node('App.UserRepository', 'User'), node('App.User', 'User')],
  edges: [{ from: 'App.UserRepository', to: 'App.IUserRepository', kind: 'implements' }],
};
const plan = (slice: string, extra: Partial<Plan> = {}): Plan => ({
  schemaVersion: 1, slice, createdAt: '', updatedAt: '', components: [], connections: [], ...extra,
});
const comp = (id: string, name: string, origin: 'new' | 'existing' = 'new') => ({
  id, origin, kind: 'Repository', name, stem: origin === 'new' ? 'Order' : null, methods: [], properties: [], status: 'planned' as const,
});
const entry = (status: PlanEntry['status']): PlanEntry => ({ plan: plan('A'), hash: null, savedSlug: null, status, conflict: null, conflictReason: null });

describe('saveIndicator', () => {
  it('reports failures first, then pending work, then Saved', () => {
    expect(saveIndicator({})).toBeNull();
    expect(saveIndicator({ a: entry('saved') })).toBe('Saved');
    expect(saveIndicator({ a: entry('saved'), b: entry('dirty') })).toBe('Saving…');
    expect(saveIndicator({ a: entry('saving') })).toBe('Saving…');
    expect(saveIndicator({ a: entry('conflict'), b: entry('saving') })).toBe('Conflict');
    expect(saveIndicator({ a: entry('error'), b: entry('conflict') })).toBe('Save failed');
  });
});

describe('connectTarget', () => {
  const planned = (slug: string): PlanningNode => ({
    ...node('plan:x', 'Order'), planned: { slug, componentId: 'c2', interfaceName: null }, plannedMethodCount: 0, missing: false,
  });
  it('maps own planned nodes to component ids and existing nodes to their id', () => {
    expect(connectTarget(planned('order'), 'order')).toEqual({ id: 'c2' });
    expect(connectTarget({ ...node('App.User', 'User'), planned: null, plannedMethodCount: 0, missing: false }, 'order'))
      .toEqual({ id: 'App.User' });
  });
  it('refuses other plans, missing types and empty drops with a message', () => {
    expect(connectTarget(planned('invoice'), 'order')).toHaveProperty('error', expect.stringMatching(/another plan/));
    expect(connectTarget({ ...node('Gone', 'Order'), planned: null, plannedMethodCount: 0, missing: true }, 'order'))
      .toHaveProperty('error', expect.stringMatching(/no longer/));
    expect(connectTarget(undefined, 'order')).toHaveProperty('error');
  });
});

describe('connectOptions', () => {
  it('offers other components and classes, not implemented interfaces or existing links', () => {
    const p = plan('Order', {
      components: [comp('c1', 'OrderRepository'), comp('c2', 'Order')],
      connections: [{ id: 'k1', from: 'c1', to: 'App.User', payload: null }],
    });
    const opts = connectOptions(p, 'c1', map);
    expect(opts.map((o) => o.id)).toEqual(['c2', 'App.UserRepository']);
    expect(opts[0]).toMatchObject({ group: 'plan', label: 'Order' });
  });
});

describe('plannedOnExisting', () => {
  it('finds the plans planning on a type, from its interface too', () => {
    const p = plan('Order', { components: [comp('c1', 'App.UserRepository', 'existing')] });
    const q = plan('Invoice');
    expect(plannedOnExisting(map, [p, q], 'App.IUserRepository').map((x) => x.slug)).toEqual(['order']);
    expect(plannedOnExisting(map, [p, q], 'App.User')).toEqual([]);
  });
});

describe('editContextFor', () => {
  it('passes every other plan for name checks', () => {
    const ctx = editContextFor(map, {} as never, [plan('Order'), plan('Invoice')], 'order');
    expect(ctx.otherPlans.map((p) => p.slice)).toEqual(['Invoice']);
  });
});
