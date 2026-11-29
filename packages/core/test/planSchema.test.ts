import { describe, expect, it } from 'vitest';
import { tsProfile } from './planFixture.js';
import {
  CSHARP_PROFILE, checkPlanIdentifiers, PlanValidationError, isIdentifier, parsePlan, serializePlan, sliceSlug, type Plan,
} from '../src/index.js';

const validPlan = (): Plan => ({
  schemaVersion: 1,
  slice: 'Order',
  createdAt: '2026-11-29T12:00:00Z',
  updatedAt: '2026-11-29T12:00:00Z',
  components: [
    {
      id: 'c1', origin: 'new', kind: 'Supervisor', name: 'OrderSupervisor', stem: 'Order',
      methods: [{
        id: 'm1', name: 'Place', params: [{ name: 'order', type: 'Order' }],
        returnType: 'Task', note: '', status: 'planned',
      }],
      properties: [], status: 'planned',
    },
    {
      id: 'c2', origin: 'existing', kind: 'Repository', name: 'Shop.OrderRepository', stem: null,
      methods: [], properties: [], status: 'planned',
    },
  ],
  connections: [{ id: 'k1', from: 'c1', to: 'c2', payload: null }],
  activity: [],
});

const problemsOf = (doc: unknown): string[] => {
  try {
    parsePlan(doc);
  } catch (e) {
    expect(e).toBeInstanceOf(PlanValidationError);
    return (e as PlanValidationError).problems;
  }
  throw new Error('expected parsePlan to throw');
};

describe('parsePlan', () => {
  it('accepts a valid plan', () => {
    expect(parsePlan(validPlan())).toEqual(validPlan());
  });

  it('defaults a missing activity to an empty list', () => {
    const { activity: _a, ...old } = validPlan();
    expect(parsePlan(old).activity).toEqual([]);
  });

  it('accepts in_progress and rejects an unknown status with its path', () => {
    const plan = validPlan();
    plan.components[0]!.status = 'in_progress';
    expect(parsePlan(plan).components[0]!.status).toBe('in_progress');
    const bad = validPlan();
    (bad.components[0] as { status: string }).status = 'started';
    expect(problemsOf(bad).join('\n')).toContain('components.0.status');
  });

  it('rejects an activity entry from an unknown actor', () => {
    const plan = validPlan();
    plan.activity = [{ at: 'x', by: 'robot' as 'agent', componentId: 'c1', methodId: null, status: 'planned', note: '' }];
    expect(problemsOf(plan).join('\n')).toContain('activity.0.by');
  });

  it('rejects a wrong schemaVersion', () => {
    expect(problemsOf({ ...validPlan(), schemaVersion: 2 }).length).toBeGreaterThanOrEqual(1);
  });

  it('rejects a non-identifier name on a new component', () => {
    const plan = validPlan();
    plan.components[0]!.name = 'Order Supervisor';
    expect(problemsOf(plan).join('\n')).toContain('Order Supervisor');
  });

  it('rejects empty connection endpoints', () => {
    const plan = validPlan();
    plan.connections[0] = { id: 'k1', from: '', to: '', payload: null };
    expect(problemsOf(plan).length).toBeGreaterThanOrEqual(2);
  });

  it('rejects duplicate component ids', () => {
    const plan = validPlan();
    plan.components[1]!.id = 'c1';
    expect(problemsOf(plan).join('\n')).toMatch(/duplicate/i);
  });

  it('rejects duplicate method ids within a component and duplicate connection ids', () => {
    const plan = validPlan();
    const m = plan.components[0]!.methods[0]!;
    plan.components[0]!.methods.push({ ...m, name: 'Other' });
    plan.connections.push({ id: 'k1', from: 'c2', to: 'c1', payload: null });
    const problems = problemsOf(plan);
    expect(problems).toContain('components.0.methods.1.id: duplicate method id "m1"');
    expect(problems).toContain('connections.1.id: duplicate connection id "k1"');
  });

  it('accepts the same method id in two components', () => {
    const plan = validPlan();
    plan.components[1]!.methods.push({ ...plan.components[0]!.methods[0]! });
    expect(parsePlan(plan)).toEqual(plan);
  });

  it('rejects non-identifier slice, method, param and property names', () => {
    const slice = { ...validPlan(), slice: 'Order Item' };
    expect(problemsOf(slice).join('\n')).toContain('slice');
    const method = validPlan();
    method.components[0]!.methods[0]!.name = 'Place Order';
    expect(problemsOf(method).join('\n')).toContain('methods.0.name');
    const param = validPlan();
    param.components[0]!.methods[0]!.params[0]!.name = 'the order';
    expect(problemsOf(param).join('\n')).toContain('params.0.name');
    const prop = validPlan();
    prop.components[0]!.properties = [{ name: '1 st', type: 'int' }];
    expect(problemsOf(prop).join('\n')).toContain('properties.0.name');
  });

  it('rejects empty types and return types', () => {
    const ret = validPlan();
    ret.components[0]!.methods[0]!.returnType = '';
    expect(problemsOf(ret).join('\n')).toContain('returnType');
    const param = validPlan();
    param.components[0]!.methods[0]!.params[0]!.type = '';
    expect(problemsOf(param).join('\n')).toContain('params.0.type');
    const prop = validPlan();
    prop.components[0]!.properties = [{ name: 'Id', type: '' }];
    expect(problemsOf(prop).join('\n')).toContain('properties.0.type');
  });

  it('reports duplicate ids together with field problems', () => {
    const plan = validPlan();
    plan.components[1]!.id = 'c1';
    plan.components[0]!.name = 'Not Valid';
    const joined = problemsOf(plan).join('\n');
    expect(joined).toMatch(/duplicate/i);
    expect(joined).toContain('Not Valid');
  });

  it('rejects a slice with no letter or digit', () => {
    expect(problemsOf({ ...validPlan(), slice: '_' }).join('\n')).toContain('slice');
    expect(problemsOf({ ...validPlan(), slice: '__' }).join('\n')).toContain('slice');
  });

  it('reports duplicate ids together with method-name and slice problems', () => {
    const plan = { ...validPlan(), slice: 'Bad Slice' };
    plan.components[1]!.id = 'c1';
    plan.components[0]!.methods[0]!.name = 'Place Order';
    const joined = problemsOf(plan).join('\n');
    expect(joined).toMatch(/duplicate/i);
    expect(joined).toContain('methods.0.name');
    expect(joined).toContain('slice');
  });

  it('reports every problem', () => {
    const plan = { ...validPlan(), schemaVersion: 3 };
    plan.components[0]!.name = 'Not Valid';
    expect(problemsOf(plan).length).toBeGreaterThanOrEqual(2);
  });
});

describe('sliceSlug / isIdentifier', () => {
  it('kebab-cases slice names', () => {
    expect(sliceSlug('OrderItem')).toBe('order-item');
    expect(sliceSlug('Order')).toBe('order');
    expect(sliceSlug('HTTPLog')).toBe('http-log');
    expect(sliceSlug('Order_Item')).toBe('order-item');
    expect(sliceSlug('_Order__Item_')).toBe('order-item');
  });

  it('checks identifiers', () => {
    expect(isIdentifier('OrderSupervisor')).toBe(true);
    expect(isIdentifier('_x1')).toBe(true);
    expect(isIdentifier('Order Supervisor')).toBe(false);
    expect(isIdentifier('1Order')).toBe(false);
    expect(isIdentifier('')).toBe(false);
  });
});

describe('serializePlan', () => {
  it('ends with a newline and round-trips', () => {
    const text = serializePlan(validPlan());
    expect(text.endsWith('\n')).toBe(true);
    expect(text).toContain('\n  "schemaVersion": 1');
    expect(parsePlan(JSON.parse(text))).toEqual(validPlan());
  });
});

describe('isIdentifier anchoring', () => {
  it('anchors an unanchored profile pattern', () => {
    const p = { ...CSHARP_PROFILE, naming: { ...CSHARP_PROFILE.naming, identifier: '[A-Za-z_]\\w*' } };
    expect(isIdentifier('abc', p)).toBe(true);
    expect(isIdentifier('a b', p)).toBe(false);
  });
});

describe('loose plan schema and checkPlanIdentifiers', () => {
  const named = (name: string): Plan => {
    const plan = validPlan();
    plan.components[0]!.name = name;
    return plan;
  };

  it('loads plans with language-specific names but still rejects empty and spaced ones', () => {
    expect(parsePlan(named('$Order')).components[0]!.name).toBe('$Order');
    expect(problemsOf(named('')).length).toBeGreaterThanOrEqual(1);
    expect(problemsOf(named('Order Supervisor')).join('\n')).toContain('Order Supervisor');
  });

  it('checks every name against the profile', () => {
    expect(checkPlanIdentifiers(named('$Order'), CSHARP_PROFILE)).toEqual(['component name "$Order" is not a valid identifier in C#']);
    expect(checkPlanIdentifiers(named('$Order'), tsProfile)).toEqual([]);
    const plan = validPlan();
    plan.components[0]!.methods[0]!.params[0]!.name = '1st';
    plan.components[0]!.properties = [{ name: 'a-b', type: 'int' }];
    expect(checkPlanIdentifiers(plan, CSHARP_PROFILE)).toEqual([
      'parameter name "1st" is not a valid identifier in C#', 'property name "a-b" is not a valid identifier in C#',
    ]);
  });
});
