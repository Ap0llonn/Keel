import { describe, expect, it } from 'vitest';
import {
  ACTIVITY_LIMIT, PlanEditError, createSlicePlan, resolveStatusTarget, setStatus, statusCounts,
  type ActivityEntry, type Plan,
} from '../src/index.js';
import { now, setup } from './planFixture.js';

const later = new Date('2026-11-30T08:00:00Z');

function fixture() {
  const { map, conventions } = setup();
  const plan = createSlicePlan({ slice: 'Order', ops: ['get', 'create'], now }, map, conventions, []);
  return { map, conventions, plan };
}
const sup = (p: Plan) => p.components.find((c) => c.name === 'OrderSupervisor')!;
const agent = (componentId: string, methodId: string | null, status: 'implemented' | 'done' | 'planned' | 'in_progress' | 'implemented') =>
  ({ componentId, methodId, status, by: 'agent' as const, at: later });

describe('setStatus', () => {
  it('sets a method status, appends an entry and touches updatedAt', () => {
    const { plan } = fixture();
    const c = sup(plan);
    const m = c.methods[0]!;
    const next = setStatus(plan, { ...agent(c.id, m.id, 'implemented'), note: 'builds' });
    expect(sup(next).methods[0]!.status).toBe('implemented');
    expect(sup(next).status).toBe('planned');
    expect(next.activity).toEqual([{
      at: later.toISOString(), by: 'agent', componentId: c.id, methodId: m.id, status: 'implemented', note: 'builds',
    }]);
    expect(next.updatedAt).toBe(later.toISOString());
  });

  it('sets a component status when no method is given', () => {
    const { plan } = fixture();
    const c = sup(plan);
    const next = setStatus(plan, agent(c.id, null, 'in_progress'));
    expect(sup(next).status).toBe('in_progress');
    expect(next.activity[0]!.methodId).toBeNull();
  });

  it('appends an entry even when the status is unchanged', () => {
    const { plan } = fixture();
    const c = sup(plan);
    const twice = setStatus(setStatus(plan, agent(c.id, null, 'implemented')), agent(c.id, null, 'implemented'));
    expect(twice.activity).toHaveLength(2);
  });

  it('keeps the newest 200 entries', () => {
    const { plan } = fixture();
    const c = sup(plan);
    const filler: ActivityEntry[] = Array.from({ length: ACTIVITY_LIMIT }, (_, i) => (
      { at: `t${i}`, by: 'user', componentId: c.id, methodId: null, status: 'planned', note: `n${i}` }
    ));
    const next = setStatus({ ...plan, activity: filler }, { ...agent(c.id, null, 'implemented'), note: 'new' });
    expect(next.activity).toHaveLength(200);
    expect(next.activity[0]!.note).toBe('n1');
    expect(next.activity[199]!.note).toBe('new');
  });

  it('stops the agent marking done, or touching a done item; the user may reopen', () => {
    const { plan } = fixture();
    const c = sup(plan);
    expect(() => setStatus(plan, agent(c.id, null, 'done'))).toThrow(/marks items done after review/);
    const done = setStatus(plan, { componentId: c.id, status: 'done', by: 'user', at: later });
    expect(() => setStatus(done, agent(c.id, null, 'in_progress'))).toThrow(/marked done by the user; ask them to reopen it/);
    const reopened = setStatus(done, { componentId: c.id, status: 'in_progress', by: 'user', at: later });
    expect(sup(reopened).status).toBe('in_progress');
  });

  it('rejects unknown component and method ids', () => {
    const { plan } = fixture();
    const c = sup(plan);
    expect(() => setStatus(plan, agent('zz', null, 'implemented'))).toThrow(PlanEditError);
    expect(() => setStatus(plan, agent(c.id, 'zz', 'implemented'))).toThrow(PlanEditError);
  });
});

describe('resolveStatusTarget', () => {
  it('resolves ids, class names and interface names', () => {
    const { plan, conventions } = fixture();
    const c = sup(plan);
    expect(resolveStatusTarget(plan, conventions, c.id)).toEqual({ componentId: c.id, methodId: null });
    expect(resolveStatusTarget(plan, conventions, 'OrderSupervisor').componentId).toBe(c.id);
    expect(resolveStatusTarget(plan, conventions, 'IOrderSupervisor').componentId).toBe(c.id);
  });

  it('resolves an existing component by node id or short name', () => {
    const { plan, conventions } = fixture();
    const existing: Plan = {
      ...plan,
      components: [...plan.components, {
        id: 'c9', origin: 'existing', kind: 'Repository', name: 'Shop.Data.UserRepository', stem: null,
        methods: [], properties: [], status: 'planned',
      }],
    };
    expect(resolveStatusTarget(existing, conventions, 'Shop.Data.UserRepository').componentId).toBe('c9');
    expect(resolveStatusTarget(existing, conventions, 'UserRepository').componentId).toBe('c9');
  });

  it('resolves methods by id or name; an ambiguous or unknown name throws', () => {
    const { plan, conventions } = fixture();
    const c = sup(plan);
    const m = c.methods[0]!;
    expect(resolveStatusTarget(plan, conventions, c.id, m.id).methodId).toBe(m.id);
    expect(resolveStatusTarget(plan, conventions, c.id, m.name).methodId).toBe(m.id);
    const dup: Plan = {
      ...plan,
      components: plan.components.map((x) => (x.id === c.id
        ? { ...x, methods: [...x.methods, { ...x.methods[0]!, id: 'm99' }] } : x)),
    };
    expect(() => resolveStatusTarget(dup, conventions, c.id, m.name)).toThrow(new RegExp(`${m.id}.*m99`));
    expect(() => resolveStatusTarget(plan, conventions, c.id, 'Nope')).toThrow(PlanEditError);
    expect(() => resolveStatusTarget(plan, conventions, 'Nope')).toThrow(PlanEditError);
  });

  it('throws when a name matches two components', () => {
    const { plan, conventions } = fixture();
    const c = sup(plan);
    const dup: Plan = { ...plan, components: [...plan.components, { ...c, id: 'c99' }] };
    expect(() => resolveStatusTarget(dup, conventions, 'OrderSupervisor')).toThrow(/c99/);
  });
});

describe('statusCounts', () => {
  it('counts components and methods together', () => {
    const { plan } = fixture();
    const total = plan.components.length + plan.components.reduce((n, c) => n + c.methods.length, 0);
    expect(statusCounts(plan)).toEqual({ planned: total, in_progress: 0, implemented: 0, done: 0 });
  });
});
