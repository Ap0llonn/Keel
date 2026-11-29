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
      throw new PlanEditError('This item was marked done by the user; ask them to reopen it before changing it.');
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

function stripStatus(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripStatus);
  if (value === null || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (k === 'status' || k === 'activity' || k === 'updatedAt') continue;
    out[k] = stripStatus(v);
  }
  return out;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => k in b && deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Pick the merged status of one item: theirs when only they changed it; mine wins on a conflict that involves `done`. */
function pickStatus(mine: PlanStatus, base: PlanStatus | undefined, theirs: PlanStatus | undefined): PlanStatus {
  if (base === undefined || theirs === undefined || theirs === base) return mine;
  if (mine === base) return theirs;
  return mine === 'done' || base === 'done' ? mine : theirs;
}

const activityKey = (e: ActivityEntry) =>
  JSON.stringify([e.at, e.by, e.componentId, e.methodId, e.status, e.note]);

/**
 * Three-way merge of a plan edited by the user (`mine`) with the copy on disk (`theirs`), both derived from `base`.
 * Returns null when `theirs` changed anything other than statuses and activity, so the caller can report a conflict.
 */
export function mergeStatusChanges(mine: Plan, base: Plan, theirs: Plan): Plan | null {
  if (!deepEqual(stripStatus(base), stripStatus(theirs))) return null;
  const baseById = new Map(base.components.map((c) => [c.id, c]));
  const theirsById = new Map(theirs.components.map((c) => [c.id, c]));
  const components = mine.components.map((c): PlanComponent => {
    const b = baseById.get(c.id);
    const t = theirsById.get(c.id);
    return {
      ...c,
      status: pickStatus(c.status, b?.status, t?.status),
      methods: c.methods.map((m) => ({
        ...m,
        status: pickStatus(
          m.status,
          b?.methods.find((x) => x.id === m.id)?.status,
          t?.methods.find((x) => x.id === m.id)?.status,
        ),
      })),
    };
  });
  const seen = new Set<string>();
  const activity = [...mine.activity, ...theirs.activity]
    .filter((e) => {
      const key = activityKey(e);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
    .slice(-ACTIVITY_LIMIT);
  return { ...mine, components, activity, updatedAt: mine.updatedAt >= theirs.updatedAt ? mine.updatedAt : theirs.updatedAt };
}
