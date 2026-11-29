import { describe, expect, it } from 'vitest';
import type { Plan, StoredPlan } from '@slice-planner/core';
import {
  createPollGuard, deleteTargets, hasUnsavedWork, isForced, pendingFlushes, planReducer, renameClash, type PlanEntry,
} from '../lib/planSession';

function plan(slice: string, extra: Partial<Plan> = {}): Plan {
  return {
    schemaVersion: 1, slice, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
    components: [], connections: [], ...extra,
  };
}
const stored = (slice: string, hash: string, extra: Partial<Plan> = {}): StoredPlan => ({ plan: plan(slice, extra), hash });
type State = Record<string, PlanEntry>;
const loadedState = (): State => planReducer({}, { type: 'loaded', stored: [stored('OrderItem', 'h1')] });

describe('planReducer', () => {
  it('adds plans from the first poll as saved entries', () => {
    const s = loadedState();
    expect(s['order-item']).toMatchObject({ hash: 'h1', savedSlug: 'order-item', status: 'saved', conflict: null });
  });

  it('refreshes a clean plan when the file changed', () => {
    const s = planReducer(loadedState(), { type: 'loaded', stored: [stored('OrderItem', 'h2', { updatedAt: 'later' })] });
    expect(s['order-item']!.hash).toBe('h2');
    expect(s['order-item']!.plan.updatedAt).toBe('later');
  });

  it('keeps the same state object when nothing changed', () => {
    const s = loadedState();
    expect(planReducer(s, { type: 'loaded', stored: [stored('OrderItem', 'h1')] })).toBe(s);
  });

  it('ignores the poll for dirty, saving and conflict entries', () => {
    for (const status of ['dirty', 'saving', 'conflict'] as const) {
      const base = loadedState();
      const s: State = { 'order-item': { ...base['order-item']!, status } };
      const next = planReducer(s, { type: 'loaded', stored: [stored('OrderItem', 'h2')] });
      expect(next['order-item']).toBe(s['order-item']);
    }
  });

  it('drops saved entries whose file disappeared but keeps unsaved ones', () => {
    let s = planReducer(loadedState(), { type: 'created', plan: plan('Fresh') });
    s = planReducer(s, { type: 'loaded', stored: [] });
    expect(Object.keys(s)).toEqual(['fresh']);
  });

  it('edit marks the entry dirty', () => {
    const s = planReducer(loadedState(), { type: 'edited', slug: 'order-item', plan: plan('OrderItem', { updatedAt: 'x' }) });
    expect(s['order-item']).toMatchObject({ status: 'dirty', hash: 'h1', savedSlug: 'order-item' });
    expect(s['order-item']!.plan.updatedAt).toBe('x');
  });

  it('rename keeps the entry under the new key with savedSlug = old slug', () => {
    const s = planReducer(loadedState(), { type: 'edited', slug: 'order-item', plan: plan('Basket') });
    expect(s['order-item']).toBeUndefined();
    expect(s['basket']).toMatchObject({ status: 'dirty', hash: 'h1', savedSlug: 'order-item' });
  });

  it('a poll still listing the old file does not resurrect a renamed plan', () => {
    let s = planReducer(loadedState(), { type: 'edited', slug: 'order-item', plan: plan('Basket') });
    s = planReducer(s, { type: 'loaded', stored: [stored('OrderItem', 'h1')] });
    expect(Object.keys(s)).toEqual(['basket']);
  });

  it('created adds a dirty entry with no hash', () => {
    const s = planReducer({}, { type: 'created', plan: plan('Basket') });
    expect(s['basket']).toMatchObject({ hash: null, savedSlug: null, status: 'dirty' });
  });

  it('saveStarted then saved stores the new hash and slug', () => {
    let s = planReducer(loadedState(), { type: 'edited', slug: 'order-item', plan: plan('Basket') });
    s = planReducer(s, { type: 'saveStarted', slug: 'basket' });
    expect(s['basket']!.status).toBe('saving');
    s = planReducer(s, { type: 'saved', slug: 'basket', stored: stored('Basket', 'h9') });
    expect(s['basket']).toMatchObject({ status: 'saved', hash: 'h9', savedSlug: 'basket', conflict: null });
  });

  it('an edit during a save stays dirty and keeps the edited plan', () => {
    let s = planReducer(loadedState(), { type: 'edited', slug: 'order-item', plan: plan('OrderItem', { updatedAt: 'a' }) });
    s = planReducer(s, { type: 'saveStarted', slug: 'order-item' });
    s = planReducer(s, { type: 'edited', slug: 'order-item', plan: plan('OrderItem', { updatedAt: 'b' }) });
    s = planReducer(s, { type: 'saved', slug: 'order-item', stored: stored('OrderItem', 'h2', { updatedAt: 'a' }) });
    expect(s['order-item']).toMatchObject({ status: 'dirty', hash: 'h2' });
    expect(s['order-item']!.plan.updatedAt).toBe('b');
  });

  it('saveFailed moves a saving entry to error; a later edit makes it dirty again', () => {
    let s = planReducer(loadedState(), { type: 'edited', slug: 'order-item', plan: plan('OrderItem', { updatedAt: 'a' }) });
    s = planReducer(s, { type: 'saveStarted', slug: 'order-item' });
    s = planReducer(s, { type: 'saveFailed', slug: 'order-item' });
    expect(s['order-item']!.status).toBe('error');
    s = planReducer(s, { type: 'edited', slug: 'order-item', plan: plan('OrderItem', { updatedAt: 'c' }) });
    expect(s['order-item']!.status).toBe('dirty');
  });

  function conflicted(current: StoredPlan | null) {
    let s = planReducer(loadedState(), { type: 'edited', slug: 'order-item', plan: plan('OrderItem', { updatedAt: 'mine' }) });
    s = planReducer(s, { type: 'saveStarted', slug: 'order-item' });
    return planReducer(s, { type: 'conflict', slug: 'order-item', current, reason: current ? 'changed' : 'invalid' });
  }

  it('conflict records the server version', () => {
    const cur = stored('OrderItem', 'h2', { updatedAt: 'theirs' });
    const s = conflicted(cur);
    expect(s['order-item']).toMatchObject({ status: 'conflict', conflict: cur, conflictReason: 'changed' });
    expect(s['order-item']!.plan.updatedAt).toBe('mine');
  });

  it('resolve theirs replaces the plan with the server version and marks it saved', () => {
    const cur = stored('OrderItem', 'h2', { updatedAt: 'theirs' });
    const s = planReducer(conflicted(cur), { type: 'resolve', slug: 'order-item', choice: 'theirs' });
    expect(s['order-item']).toMatchObject({ status: 'saved', hash: 'h2', savedSlug: 'order-item', conflict: null });
    expect(s['order-item']!.plan.updatedAt).toBe('theirs');
  });

  it('an unreadable server file is an invalid conflict that theirs never drops', () => {
    const c = conflicted(null);
    expect(c['order-item']).toMatchObject({ status: 'conflict', conflict: null, conflictReason: 'invalid' });
    expect(planReducer(c, { type: 'resolve', slug: 'order-item', choice: 'theirs' })).toBe(c);
  });

  it('resolve mine on an unreadable file forces the next save', () => {
    const s = planReducer(conflicted(null), { type: 'resolve', slug: 'order-item', choice: 'mine' });
    expect(s['order-item']).toMatchObject({ status: 'dirty', hash: null });
    expect(isForced(s['order-item']!)).toBe(true);
    expect(s['order-item']!.plan.updatedAt).toBe('mine');
  });

  it('resolve later keeps the edits unsaved, not forced', () => {
    let s = planReducer(conflicted(null), { type: 'resolve', slug: 'order-item', choice: 'later' });
    expect(s['order-item']).toMatchObject({ status: 'error', conflict: null, conflictReason: null });
    expect(isForced(s['order-item']!)).toBe(false);
    expect(s['order-item']!.plan.updatedAt).toBe('mine');
    s = planReducer(s, { type: 'edited', slug: 'order-item', plan: plan('OrderItem', { updatedAt: 'again' }) });
    expect(s['order-item']!.status).toBe('dirty');
  });

  it('resolve mine becomes dirty on top of the server hash and keeps the conflict as a force marker', () => {
    const cur = stored('OrderItem', 'h2', { updatedAt: 'theirs' });
    const s = planReducer(conflicted(cur), { type: 'resolve', slug: 'order-item', choice: 'mine' });
    expect(s['order-item']).toMatchObject({ status: 'dirty', hash: 'h2', conflict: cur });
    expect(isForced(s['order-item']!)).toBe(true);
    expect(s['order-item']!.plan.updatedAt).toBe('mine');
  });

  it('a forced save that still conflicts (rename onto another plan) is an error, not a second conflict', () => {
    const cur = stored('OrderItem', 'h2');
    let s = planReducer(conflicted(cur), { type: 'resolve', slug: 'order-item', choice: 'mine' });
    s = planReducer(s, { type: 'saveStarted', slug: 'order-item' });
    s = planReducer(s, { type: 'conflict', slug: 'order-item', current: cur, reason: 'changed' });
    expect(s['order-item']).toMatchObject({ status: 'error', conflict: cur });
    s = planReducer(s, { type: 'edited', slug: 'order-item', plan: plan('OrderItem', { updatedAt: 'again' }) });
    expect(s['order-item']!.status).toBe('dirty');
  });

  it('a successful forced save clears the conflict marker', () => {
    const cur = stored('OrderItem', 'h2');
    let s = planReducer(conflicted(cur), { type: 'resolve', slug: 'order-item', choice: 'mine' });
    s = planReducer(s, { type: 'saveStarted', slug: 'order-item' });
    s = planReducer(s, { type: 'saved', slug: 'order-item', stored: stored('OrderItem', 'h3') });
    expect(s['order-item']).toMatchObject({ status: 'saved', conflict: null, conflictReason: null, hash: 'h3' });
    expect(isForced(s['order-item']!)).toBe(false);
  });

  it('a rename during a save lands the new hash on the renamed entry', () => {
    let s = planReducer(loadedState(), { type: 'edited', slug: 'order-item', plan: plan('Basket') });
    s = planReducer(s, { type: 'saveStarted', slug: 'basket' });
    s = planReducer(s, { type: 'edited', slug: 'basket', plan: plan('Cart') });
    s = planReducer(s, { type: 'saved', slug: 'basket', previousSlug: 'order-item', stored: stored('Basket', 'h5') });
    expect(s['cart']).toMatchObject({ status: 'dirty', hash: 'h5', savedSlug: 'basket' });
  });

  it('deleted removes the entry', () => {
    expect(planReducer(loadedState(), { type: 'deleted', slug: 'order-item' })).toEqual({});
  });
});

describe('renameClash', () => {
  it('names the plan that blocks a rename and allows free names', () => {
    const s: State = planReducer(loadedState(), { type: 'created', plan: plan('Basket') });
    expect(renameClash(s, 'order-item', plan('Basket'))).toBe('A plan named "Basket" already exists.');
    expect(renameClash(s, 'order-item', plan('Cart'))).toBeNull();
    expect(renameClash(s, 'order-item', plan('OrderItem'))).toBeNull();
  });
});

describe('createPollGuard', () => {
  it('accepts a poll when no save ran meanwhile', () => {
    const g = createPollGuard();
    const t = g.begin();
    expect(t).not.toBeNull();
    expect(g.accept(t)).toBe(true);
  });

  it('does not start a poll while a save is busy', () => {
    const g = createPollGuard();
    g.saveStarted();
    expect(g.begin()).toBeNull();
    g.saveSettled();
    expect(g.begin()).not.toBeNull();
  });

  it('drops a poll that started before a save settled (content revert)', () => {
    const g = createPollGuard();
    let s = planReducer({}, { type: 'loaded', stored: [stored('OrderItem', 'h1')] });
    const t = g.begin(); // GET starts, reads the h1 file
    s = planReducer(s, { type: 'edited', slug: 'order-item', plan: plan('OrderItem', { updatedAt: 'new' }) });
    g.saveStarted(); s = planReducer(s, { type: 'saveStarted', slug: 'order-item' });
    s = planReducer(s, { type: 'saved', slug: 'order-item', stored: stored('OrderItem', 'h2', { updatedAt: 'new' }) });
    g.saveSettled();
    const stale = [stored('OrderItem', 'h1')];
    // The reducer alone would accept it and revert the content...
    expect(planReducer(s, { type: 'loaded', stored: stale })['order-item']!.plan.updatedAt).not.toBe('new');
    // ...so the guard must reject it.
    expect(g.accept(t)).toBe(false);
  });

  it('drops a poll that started before a rename save settled (ghost of the old slug)', () => {
    const g = createPollGuard();
    let s = planReducer({}, { type: 'loaded', stored: [stored('OrderItem', 'h1')] });
    const t = g.begin();
    s = planReducer(s, { type: 'edited', slug: 'order-item', plan: plan('Basket') });
    g.saveStarted(); s = planReducer(s, { type: 'saveStarted', slug: 'basket' });
    s = planReducer(s, { type: 'saved', slug: 'basket', previousSlug: 'order-item', stored: stored('Basket', 'h2') });
    g.saveSettled();
    expect(Object.keys(planReducer(s, { type: 'loaded', stored: [stored('OrderItem', 'h1')] })).sort()).toContain('order-item');
    expect(g.accept(t)).toBe(false);
  });

  it('drops a poll still in flight when a save starts', () => {
    const g = createPollGuard();
    const t = g.begin();
    g.saveStarted();
    expect(g.accept(t)).toBe(false);
  });
});

describe('hasUnsavedWork', () => {
  it('is true while any plan is not saved', () => {
    const s = loadedState();
    expect(hasUnsavedWork({})).toBe(false);
    expect(hasUnsavedWork(s)).toBe(false);
    for (const status of ['dirty', 'saving', 'error', 'conflict'] as const) {
      expect(hasUnsavedWork({ ...s, x: { ...s['order-item']!, status } })).toBe(true);
    }
  });
});

describe('pendingFlushes', () => {
  it('lists the saves a closing page must still send', () => {
    let s = planReducer(loadedState(), { type: 'loaded', stored: [stored('OrderItem', 'h1'), stored('Cart', 'hc')] });
    s = planReducer(s, { type: 'edited', slug: 'order-item', plan: plan('Basket', { updatedAt: 'x' }) });
    s = planReducer(s, { type: 'created', plan: plan('Fresh') });
    expect(pendingFlushes(s)).toEqual([
      { slug: 'basket', body: { plan: plan('Basket', { updatedAt: 'x' }), baseHash: 'h1', previousSlug: 'order-item' }, force: false },
      { slug: 'fresh', body: { plan: plan('Fresh'), baseHash: null }, force: false },
    ]);
  });

  it('skips entries that are saving, failed or in conflict', () => {
    let s = planReducer(loadedState(), { type: 'edited', slug: 'order-item', plan: plan('OrderItem', { updatedAt: 'x' }) });
    s = planReducer(s, { type: 'saveStarted', slug: 'order-item' });
    expect(pendingFlushes(s)).toEqual([]);
  });
});

describe('deleteTargets', () => {
  it('deletes the slug the plan was last saved under', () => {
    expect(deleteTargets('order-item', 'order-item', 'order-item', null)).toEqual(['order-item']);
    expect(deleteTargets('fresh', null, null, null)).toEqual([]);
  });

  it('also deletes the slug an in-flight save of this plan just wrote', () => {
    // Renamed Basket -> Cart while the Basket save (from order-item) was in flight, then deleted.
    expect(deleteTargets('cart', 'order-item', 'basket', { slug: 'basket', from: 'order-item', ok: true }))
      .toEqual(['basket']);
    expect(deleteTargets('cart', 'order-item', 'order-item', { slug: 'basket', from: 'order-item', ok: true }))
      .toEqual(['order-item', 'basket']);
    // A first save that landed for a never-saved plan.
    expect(deleteTargets('fresh', null, null, { slug: 'fresh', from: null, ok: true })).toEqual(['fresh']);
  });

  it('never deletes what a failed save or another plan\'s save targeted', () => {
    expect(deleteTargets('cart', 'order-item', 'order-item', { slug: 'basket', from: 'order-item', ok: false }))
      .toEqual(['order-item']);
    expect(deleteTargets('cart', 'cart', 'cart', { slug: 'other', from: 'other', ok: true })).toEqual(['cart']);
  });
});
