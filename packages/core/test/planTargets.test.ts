import { describe, expect, it } from 'vitest';
import { createSlicePlan, deriveTargets, planMethodOnExisting, renameComponent } from '../src/index.js';
import { now, setup } from './planFixture.js';

describe('deriveTargets', () => {
  const { map, conventions } = setup();
  const plan = createSlicePlan({ slice: 'Order', ops: ['get'], now }, map, conventions, []);
  const get = (n: string) => plan.components.find((c) => c.name === n)!;

  it('derives class, interface, file and namespace', () => {
    expect(deriveTargets(get('OrderSupervisor'), conventions)).toEqual({
      className: 'OrderSupervisor', interfaceName: 'IOrderSupervisor',
      file: 'src/CleanApi.Application/Supervisors/OrderSupervisor.cs',
      interfaceFile: 'src/CleanApi.Application/Supervisors/IOrderSupervisor.cs',
      namespace: 'CleanApi.Application.Supervisors',
    });
  });

  it('falls back to I + name when the name no longer matches the pattern', () => {
    const ctx = { map, conventions, otherPlans: [], now };
    const renamed = renameComponent(plan, get('OrderSupervisor').id, 'OrderService', ctx);
    const t = deriveTargets(renamed.components.find((c) => c.name === 'OrderService')!, conventions)!;
    expect(t.interfaceName).toBe('IOrderService');
    expect(t.interfaceFile).toBe('src/CleanApi.Application/Supervisors/IOrderService.cs');
  });

  it('derives the interface from the renamed class, not the old stem', () => {
    const ctx = { map, conventions, otherPlans: [], now };
    const renamed = renameComponent(plan, get('OrderSupervisor').id, 'InvoiceSupervisor', ctx);
    const t = deriveTargets(renamed.components.find((c) => c.name === 'InvoiceSupervisor')!, conventions)!;
    expect(t.interfaceName).toBe('IInvoiceSupervisor');
    expect(t.interfaceFile).toBe('src/CleanApi.Application/Supervisors/IInvoiceSupervisor.cs');
  });

  it('has no interface for kinds without an interface pattern', () => {
    const t = deriveTargets(get('OrdersController'), conventions)!;
    expect(t.interfaceName).toBeNull();
    expect(t.interfaceFile).toBeNull();
    expect(t.file).toBe('src/CleanApi.Api/Controllers/OrdersController.cs');
  });

  it('returns null for existing components', () => {
    const ctx = { map, conventions, otherPlans: [], now };
    const withExisting = planMethodOnExisting(plan, 'CleanApi.Domain.Entities.User', ctx);
    expect(deriveTargets(withExisting.components.find((c) => c.origin === 'existing')!, conventions)).toBeNull();
  });
});

describe('deriveTargets with plural patterns', () => {
  const { map, conventions } = setup();
  const withInterface = (interfacePattern: string) => ({
    ...conventions,
    components: conventions.components.map((c) => c.kind === 'Supervisor'
      ? { ...c, naming: { ...c.naming, classPattern: '{Names}Service', interfacePattern } } : c),
  });
  const component = (conv: ReturnType<typeof withInterface>) => {
    const plan = createSlicePlan({ slice: 'Order', ops: [], now }, map, conv, []);
    return plan.components.find((c) => c.kind === 'Supervisor')!;
  };

  it('fills {Names} in the interface with the recovered plural', () => {
    const conv = withInterface('I{Names}Service');
    const c = component(conv);
    expect(c.name).toBe('OrdersService');
    expect(deriveTargets(c, conv)!.interfaceName).toBe('IOrdersService');
  });

  it('fills {Name} in the interface with the stem', () => {
    const conv = withInterface('I{Name}Service');
    expect(deriveTargets(component(conv), conv)!.interfaceName).toBe('IOrderService');
  });
});
