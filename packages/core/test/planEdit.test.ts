import { describe, expect, it } from 'vitest';
import {
  PlanEditError, addComponent, addMethod, canonicalTypeId, connect, createSlicePlan, disconnect, parsePlan,
  planMethodOnExisting, removeComponent, removeMethod, renameComponent, renameSlice, setConnectionPayload, setProperties, updateMethod,
  type EditContext, type Plan,
} from '../src/index.js';
import { now, setup, tsProfile, withProfile } from './planFixture.js';

const later = new Date('2026-11-30T08:00:00Z');

function fixture() {
  const { map, conventions } = setup();
  const ctx: EditContext = { map, conventions, otherPlans: [], now: later };
  const plan = createSlicePlan({ slice: 'Order', ops: ['get', 'create'], now }, map, conventions, []);
  return { map, conventions, ctx, plan };
}
const byName = (p: Plan, n: string) => p.components.find((c) => c.name === n)!;

describe('plan edits', () => {
  it('maps an interface to its implementing class', () => {
    const { map } = fixture();
    expect(canonicalTypeId(map, 'CleanApi.Application.Abstractions.IUserRepository'))
      .toBe('CleanApi.Infrastructure.Repositories.UserRepository');
    expect(canonicalTypeId(map, 'CleanApi.Domain.Entities.User')).toBe('CleanApi.Domain.Entities.User');
  });

  it('renames the slice, its derived components and type references', () => {
    const { ctx, plan } = fixture();
    const sup = byName(plan, 'OrderSupervisor');
    const withCustom = renameComponent(plan, sup.id, 'OrderService', ctx);
    const out = renameSlice(withCustom, 'Invoice', ctx);
    expect(parsePlan(out)).toEqual(out);
    expect(out.slice).toBe('Invoice');
    expect(out.updatedAt).toBe(later.toISOString());
    expect(out.components.map((c) => c.name)).toEqual([
      'InvoicesController', 'OrderService', 'InvoiceRepository', 'InvoiceDto', 'Invoice',
    ]);
    expect(byName(out, 'InvoiceRepository').stem).toBe('Invoice');
    expect(byName(out, 'OrderService').stem).toBe('Order');
    expect(byName(out, 'OrderService').methods[0]!.returnType).toBe('Task<InvoiceDto?>');
    expect(byName(out, 'InvoiceRepository').methods[0]!.returnType).toBe('Task<Invoice?>');
    expect(plan.slice).toBe('Order');
  });

  it('refuses a slice name that is invalid or taken', () => {
    const { ctx, plan } = fixture();
    expect(() => renameSlice(plan, 'User', ctx)).toThrow(PlanEditError);
    expect(() => renameSlice(plan, '9x', ctx)).toThrow(PlanEditError);
    expect(() => renameSlice(plan, 'invoice', { ...ctx, otherPlans: [{ ...plan, slice: 'Invoice' }] }))
      .toThrow(PlanEditError);
  });

  it('words identifier errors with the language and rejects slice names with unsafe file names', () => {
    const { ctx, plan } = fixture();
    expect(() => renameSlice(plan, '9x', ctx)).toThrow('"9x" is not a valid slice name in C#.');
    const ts = { ...ctx, conventions: withProfile(ctx.conventions, tsProfile) };
    expect(() => renameSlice(plan, '$Order', ts)).toThrow(/can't be used as a slice name.*"\$order\.json"/);
  });

  it('refuses a slice name whose file name would clash with a plan or a map row', () => {
    const { ctx, plan } = fixture();
    expect(() => renameSlice(plan, 'In_voice', { ...ctx, otherPlans: [{ ...plan, slice: 'InVoice' }] }))
      .toThrow(/in-voice/);
    expect(() => renameSlice(plan, 'User_', ctx)).toThrow(PlanEditError);
    expect(() => createSlicePlan({ slice: 'Order_', ops: [], now }, ctx.map, ctx.conventions, [plan]))
      .toThrow(PlanEditError);
  });

  it('rewrites connection payloads when renaming the slice', () => {
    const { ctx, plan } = fixture();
    const k = plan.connections[0]!;
    const withPayload = setConnectionPayload(plan, k.id, 'List<OrderDto>', ctx);
    const out = renameSlice(withPayload, 'Invoice', ctx);
    expect(out.connections.find((x) => x.id === k.id)!.payload).toBe('List<InvoiceDto>');
    expect(out.connections.map((x) => x.id)).toEqual(withPayload.connections.map((x) => x.id));
  });

  it('refuses a slice rename that would duplicate a component name', () => {
    const { ctx, plan } = fixture();
    const renamed = renameComponent(plan, byName(plan, 'OrderRepository').id, 'InvoiceSupervisor', ctx);
    expect(() => renameSlice(renamed, 'Invoice', ctx)).toThrow(/InvoiceSupervisor/);
    expect(() => renameSlice(renamed, 'Invoice', ctx)).toThrow(PlanEditError);
  });

  it('adds components with a free name and removes them with their connections', () => {
    const { ctx, plan } = fixture();
    const added = addComponent(plan, 'Supervisor', ctx);
    expect(parsePlan(added)).toEqual(added);
    expect(added.components.at(-1)).toMatchObject({ name: 'OrderSupervisor2', stem: 'Order', origin: 'new' });
    expect(addComponent(added, 'Supervisor', ctx).components.at(-1)!.name).toBe('OrderSupervisor3');
    expect(() => addComponent(plan, 'Nope', ctx)).toThrow(PlanEditError);
    const sup = byName(plan, 'OrderSupervisor');
    const removed = removeComponent(plan, sup.id, ctx);
    expect(removed.components.some((c) => c.id === sup.id)).toBe(false);
    expect(removed.connections.some((k) => k.from === sup.id || k.to === sup.id)).toBe(false);
    expect(removed.connections.length).toBeGreaterThan(0);
    expect(() => removeComponent(plan, 'zzz', ctx)).toThrow(PlanEditError);
  });

  it('renames a component and rejects bad or duplicate names', () => {
    const { ctx, plan } = fixture();
    const sup = byName(plan, 'OrderSupervisor');
    expect(byName(renameComponent(plan, sup.id, 'Billing', ctx), 'Billing').id).toBe(sup.id);
    expect(() => renameComponent(plan, sup.id, 'bad name', ctx)).toThrow(PlanEditError);
    expect(() => renameComponent(plan, sup.id, 'OrderDto', ctx)).toThrow(PlanEditError);
  });

  it('adds, updates and removes methods', () => {
    const { ctx, plan } = fixture();
    const sup = byName(plan, 'OrderSupervisor');
    const once = addMethod(plan, sup.id, ctx);
    const twice = addMethod(once, sup.id, ctx);
    expect(parsePlan(twice)).toEqual(twice);
    const added = byName(twice, 'OrderSupervisor').methods.slice(-2);
    expect(added.map((m) => m.name)).toEqual(['NewMethod', 'NewMethod2']);
    expect(new Set(twice.components.flatMap((c) => c.methods.map((m) => m.id))).size)
      .toBe(twice.components.flatMap((c) => c.methods).length);
    const updated = updateMethod(twice, sup.id, added[0]!.id, {
      name: 'Cancel', params: [{ name: 'id', type: 'int' }], returnType: 'Task', note: 'n',
    }, ctx);
    expect(byName(updated, 'OrderSupervisor').methods.find((m) => m.id === added[0]!.id))
      .toMatchObject({ name: 'Cancel', returnType: 'Task', note: 'n', status: 'planned' });
    expect(() => updateMethod(twice, sup.id, added[0]!.id, { name: '1x' }, ctx)).toThrow(PlanEditError);
    expect(() => updateMethod(twice, sup.id, 'nope', { name: 'X' }, ctx)).toThrow(PlanEditError);
    const removed = removeMethod(twice, sup.id, added[0]!.id, ctx);
    expect(byName(removed, 'OrderSupervisor').methods.some((m) => m.id === added[0]!.id)).toBe(false);
    expect(() => removeMethod(twice, sup.id, 'nope', ctx)).toThrow(PlanEditError);
  });

  it('sets properties and rejects duplicates', () => {
    const { ctx, plan } = fixture();
    const dto = byName(plan, 'OrderDto');
    const out = setProperties(plan, dto.id, [{ name: 'Id', type: 'int' }, { name: 'Total', type: 'decimal' }], ctx);
    expect(parsePlan(out)).toEqual(out);
    expect(byName(out, 'OrderDto').properties).toHaveLength(2);
    expect(() => setProperties(plan, dto.id, [{ name: 'A', type: 'int' }, { name: 'A', type: 'int' }], ctx))
      .toThrow(PlanEditError);
  });

  it('connects components and existing types, canonicalizing interfaces', () => {
    const { ctx, plan } = fixture();
    const dto = byName(plan, 'OrderDto');
    const repo = byName(plan, 'OrderRepository');
    const iface = 'CleanApi.Application.Abstractions.IUserRepository';
    const out = connect(plan, dto.id, iface, 'reads', ctx);
    expect(parsePlan(out)).toEqual(out);
    expect(out.connections.at(-1)).toMatchObject({
      from: dto.id, to: 'CleanApi.Infrastructure.Repositories.UserRepository', payload: 'reads',
    });
    expect(new Set(out.connections.map((k) => k.id)).size).toBe(out.connections.length);
    expect(() => connect(plan, dto.id, dto.id, null, ctx)).toThrow(PlanEditError);
    expect(() => connect(plan, dto.id, 'ghost', null, ctx)).toThrow(PlanEditError);
    expect(() => connect(out, dto.id, iface, null, ctx)).toThrow(PlanEditError);
    expect(() => connect(plan, byName(plan, 'OrderSupervisor').id, repo.id, null, ctx)).toThrow(PlanEditError);
  });

  it('disconnects by id', () => {
    const { ctx, plan } = fixture();
    const k = plan.connections[0]!;
    expect(disconnect(plan, k.id, ctx).connections.some((x) => x.id === k.id)).toBe(false);
    expect(() => disconnect(plan, 'nope', ctx)).toThrow(PlanEditError);
  });

  it('sets and clears a connection payload', () => {
    const { ctx, plan } = fixture();
    const k = plan.connections[0]!;
    const set = setConnectionPayload(plan, k.id, ' OrderDto ', ctx);
    expect(set.connections.find((x) => x.id === k.id)!.payload).toBe('OrderDto');
    expect(set.updatedAt).toBe(later.toISOString());
    expect(setConnectionPayload(set, k.id, '  ', ctx).connections.find((x) => x.id === k.id)!.payload).toBeNull();
    expect(() => setConnectionPayload(plan, 'nope', 'X', ctx)).toThrow(PlanEditError);
  });

  it('plans methods on an existing type, reusing its component', () => {
    const { ctx, plan } = fixture();
    const iface = 'CleanApi.Application.Abstractions.IUserRepository';
    const impl = 'CleanApi.Infrastructure.Repositories.UserRepository';
    const once = planMethodOnExisting(plan, iface, ctx);
    const twice = planMethodOnExisting(once, impl, ctx);
    expect(parsePlan(twice)).toEqual(twice);
    const existing = twice.components.filter((c) => c.origin === 'existing');
    expect(existing).toHaveLength(1);
    expect(existing[0]).toMatchObject({ name: impl, stem: null, kind: 'Repository' });
    expect(existing[0]!.methods.map((m) => m.name)).toEqual(['NewMethod', 'NewMethod2']);
    expect(() => planMethodOnExisting(plan, 'ghost', ctx)).toThrow(PlanEditError);
  });

  it('never mutates the input plan', () => {
    const { ctx, plan } = fixture();
    const copy = structuredClone(plan);
    renameSlice(plan, 'Invoice', ctx);
    addComponent(plan, 'Supervisor', ctx);
    addMethod(plan, plan.components[1]!.id, ctx);
    expect(plan).toEqual(copy);
  });
});

describe('plan edits with a language profile', () => {
  it('checks identifiers against the profile', () => {
    const { map, conventions, plan } = fixture();
    const sup = byName(plan, 'OrderSupervisor');
    const ts = { map, conventions: withProfile(conventions, tsProfile), otherPlans: [], now: later };
    expect(byName(renameComponent(plan, sup.id, '$Order', ts), '$Order').id).toBe(sup.id);
    const cs = { map, conventions, otherPlans: [], now: later };
    expect(() => renameComponent(plan, sup.id, '$Order', cs)).toThrow(PlanEditError);
  });
});
