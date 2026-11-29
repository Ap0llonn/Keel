import { describe, expect, it } from 'vitest';
import { ACTIVITY_LIMIT, createSlicePlan, mergeStatusChanges, setStatus, type Plan } from '../src/index.js';
import { now, setup } from './planFixture.js';

const t1 = new Date('2026-11-30T08:00:00Z');
const t2 = new Date('2026-11-30T09:00:00Z');

function fixture() {
  const { map, conventions } = setup();
  const base = createSlicePlan({ slice: 'Order', ops: ['get', 'create'], now }, map, conventions, []);
  return base;
}
const sup = (p: Plan) => p.components.find((c) => c.name === 'OrderSupervisor')!;
const agentSet = (p: Plan, componentId: string, methodId: string | null, status: 'in_progress' | 'implemented', at = t1) =>
  setStatus(p, { componentId, methodId, status, by: 'agent', at });
const rename = (p: Plan, methodId: string, name: string): Plan => ({
  ...p,
  components: p.components.map((c) => ({ ...c, methods: c.methods.map((m) => (m.id === methodId ? { ...m, name } : m)) })),
});

describe('mergeStatusChanges', () => {
  it('keeps my structural edit and takes the agent status change and activity', () => {
    const base = fixture();
    const c = sup(base);
    const [m1, m2] = c.methods;
    const theirs = agentSet(base, c.id, m1!.id, 'implemented');
    const mine = rename(base, m2!.id, 'RenamedByMe');
    const out = mergeStatusChanges(mine, base, theirs)!;
    expect(out).not.toBeNull();
    expect(sup(out).methods[1]!.name).toBe('RenamedByMe');
    expect(sup(out).methods[0]!.status).toBe('implemented');
    expect(out.activity).toEqual(theirs.activity);
    expect(out.updatedAt).toBe(t1.toISOString());
  });

  it('returns null when theirs renames a component or adds one', () => {
    const base = fixture();
    const renamed = { ...base, components: base.components.map((c, i) => (i === 0 ? { ...c, name: 'Other' } : c)) };
    expect(mergeStatusChanges(base, base, renamed)).toBeNull();
    const added = { ...base, components: [...base.components, { ...base.components[0]!, id: 'new1' }] };
    expect(mergeStatusChanges(base, base, added)).toBeNull();
  });

  it('returns null when theirs changes a connection payload', () => {
    const base = fixture();
    expect(base.connections.length).toBeGreaterThan(0);
    const changed = { ...base, connections: base.connections.map((k, i) => (i === 0 ? { ...k, label: 'changed' } : k)) };
    expect(mergeStatusChanges(base, base, changed)).toBeNull();
  });

  it('keeps done when I set it, while the agent changed the same item', () => {
    const base = fixture();
    const c = sup(base);
    const m = c.methods[0]!;
    const theirs = agentSet(base, c.id, m.id, 'implemented', t1);
    const mine = setStatus(base, { componentId: c.id, methodId: m.id, status: 'done', by: 'user', at: t2 });
    const out = mergeStatusChanges(mine, base, theirs)!;
    expect(sup(out).methods[0]!.status).toBe('done');
    expect(out.activity.map((a) => a.by)).toEqual(['agent', 'user']);
    expect(out.updatedAt).toBe(t2.toISOString());
  });

  it('keeps my reopen from done when the agent changed the same item', () => {
    const base0 = fixture();
    const c = sup(base0);
    const m = c.methods[0]!;
    const base = setStatus(base0, { componentId: c.id, methodId: m.id, status: 'done', by: 'user', at: t1 });
    const mine = setStatus(base, { componentId: c.id, methodId: m.id, status: 'planned', by: 'user', at: t2 });
    const theirs = { ...base, components: base.components.map((x) => ({ ...x, methods: x.methods.map((y) => (y.id === m.id ? { ...y, status: 'implemented' as const } : y)) })) };
    expect(sup(mergeStatusChanges(mine, base, theirs)!).methods[0]!.status).toBe('planned');
  });

  it('takes theirs when both changed the item and done is not involved', () => {
    const base = fixture();
    const c = sup(base);
    const m = c.methods[0]!;
    const theirs = agentSet(base, c.id, m.id, 'implemented', t1);
    const mine = setStatus(base, { componentId: c.id, methodId: m.id, status: 'in_progress', by: 'user', at: t2 });
    expect(sup(mergeStatusChanges(mine, base, theirs)!).methods[0]!.status).toBe('implemented');
  });

  it('keeps my own status change when theirs did not touch the item', () => {
    const base = fixture();
    const c = sup(base);
    const mine = setStatus(base, { componentId: c.id, methodId: null, status: 'in_progress', by: 'user', at: t2 });
    const theirs = agentSet(base, c.id, c.methods[0]!.id, 'implemented');
    const out = mergeStatusChanges(mine, base, theirs)!;
    expect(sup(out).status).toBe('in_progress');
    expect(sup(out).methods[0]!.status).toBe('implemented');
  });

  it('does not throw when I removed a component theirs changed the status of', () => {
    const base = fixture();
    const c = sup(base);
    const theirs = agentSet(base, c.id, null, 'in_progress');
    const mine = { ...base, components: base.components.filter((x) => x.id !== c.id) };
    const out = mergeStatusChanges(mine, base, theirs)!;
    expect(out.components.map((x) => x.id)).not.toContain(c.id);
  });

  it('orders activity by time, drops exact duplicates and keeps the newest 200', () => {
    const base = fixture();
    const c = sup(base);
    const m = c.methods[0]!.id;
    const shared = agentSet(base, c.id, m, 'in_progress', t1);
    const theirs = agentSet(shared, c.id, m, 'implemented', new Date('2026-11-30T10:00:00Z'));
    const mine = setStatus(shared, { componentId: c.id, methodId: null, status: 'in_progress', by: 'user', at: t2 });
    const out = mergeStatusChanges(mine, shared, theirs)!;
    expect(out.activity.map((a) => a.at)).toEqual([t1, t2, new Date('2026-11-30T10:00:00Z')].map((d) => d.toISOString()));

    const many = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({
      at: new Date(Date.UTC(2026, 10, 30, 0, 0, from + i)).toISOString(), by: 'agent' as const,
      componentId: c.id, methodId: null, status: 'in_progress' as const, note: '',
    }));
    const capped = mergeStatusChanges({ ...base, activity: many(0, 150) }, base, { ...base, activity: many(100, 150) })!;
    expect(capped.activity).toHaveLength(ACTIVITY_LIMIT);
    expect(capped.activity.at(-1)!.at).toBe(many(249, 1)[0]!.at);
  });
});
