import type { Conventions } from '../conventions/schema.js';
import { PlanEditError } from './errors.js';
import {
  ACTIVITY_LIMIT, PLAN_STATUSES, type ActivityEntry, type Plan, type PlanComponent, type PlanStatus,
} from './schema.js';
import { deriveTargets } from './targets.js';

export interface SetStatusInput {
  componentId: string;
  methodId?: string | null;
  status: PlanStatus;
  note?: string;
  by: 'agent' | 'user';
  at: Date;
}

const AGENT_STATUSES: readonly PlanStatus[] = ['planned', 'in_progress', 'implemented'];

export function setStatus(plan: Plan, a: SetStatusInput): Plan {
  const component = plan.components.find((c) => c.id === a.componentId);
  if (!component) throw new PlanEditError(`There is no component "${a.componentId}" in this plan.`);
  const methodId = a.methodId ?? null;
  const method = methodId === null ? null : component.methods.find((m) => m.id === methodId);
  if (methodId !== null && !method) throw new PlanEditError(`There is no method "${methodId}" on ${component.name}.`);
  const current = (method ?? component).status;
  if (a.by === 'agent') {
    if (!AGENT_STATUSES.includes(a.status)) {
      throw new PlanEditError('The agent cannot mark an item done; the user marks items done after review.');
    }
    if (current === 'done') {
      throw new PlanEditError('This item is done; ask them to reopen it before changing it.');
    }
  }
  const at = a.at.toISOString();
  const entry: ActivityEntry = { at, by: a.by, componentId: component.id, methodId, status: a.status, note: a.note ?? '' };
  const components = plan.components.map((c): PlanComponent => {
    if (c.id !== component.id) return c;
    return methodId === null
      ? { ...c, status: a.status }
      : { ...c, methods: c.methods.map((m) => (m.id === methodId ? { ...m, status: a.status } : m)) };
  });
  return { ...plan, components, activity: [...plan.activity, entry].slice(-ACTIVITY_LIMIT), updatedAt: at };
}

const shortName = (id: string) => id.slice(id.lastIndexOf('.') + 1);

/** Resolve what an agent names (ids first, then names) to plan ids; an ambiguous or unknown name is an error. */
export function resolveStatusTarget(
  plan: Plan, conventions: Conventions, component: string, method?: string,
): { componentId: string; methodId: string | null } {
  let target = plan.components.find((c) => c.id === component);
  if (!target) {
    const matches = plan.components.filter((c) => {
      if (c.origin === 'existing') return c.name === component || shortName(c.name) === component;
      const t = deriveTargets(c, conventions);
      return c.name === component || t?.className === component || t?.interfaceName === component;
    });
    if (matches.length > 1) {
      throw new PlanEditError(
        `"${component}" matches several components (${matches.map((c) => c.id).join(', ')}); use a component id.`,
      );
    }
    target = matches[0];
  }
  if (!target) {
    const known = plan.components.map((c) => `${c.id} ${shortName(c.name)}`).join(', ');
    throw new PlanEditError(`No component "${component}" in this plan. Known components: ${known || 'none'}.`);
  }
  if (method === undefined || method === '') return { componentId: target.id, methodId: null };
  const byId = target.methods.find((m) => m.id === method);
  if (byId) return { componentId: target.id, methodId: byId.id };
  const byName = target.methods.filter((m) => m.name === method);
  if (byName.length > 1) {
    throw new PlanEditError(
      `"${method}" matches several methods on ${target.name} (${byName.map((m) => m.id).join(', ')}); use a method id.`,
    );
  }
  if (byName.length === 0) {
    const known = target.methods.map((m) => `${m.id} ${m.name}`).join(', ');
    throw new PlanEditError(`No method "${method}" on ${target.name}. Known methods: ${known || 'none'}.`);
  }
  return { componentId: target.id, methodId: byName[0]!.id };
}

export function statusCounts(plan: Plan): Record<PlanStatus, number> {
  const counts = Object.fromEntries(PLAN_STATUSES.map((s) => [s, 0])) as Record<PlanStatus, number>;
  for (const c of plan.components) {
    counts[c.status]++;
    for (const m of c.methods) counts[m.status]++;
  }
  return counts;
}
