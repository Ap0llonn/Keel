import {
  canonicalTypeId, sliceSlug,
  type ActivityEntry, type ArchitectureMap, type Conventions, type PlanStatus, type EditContext, type Plan, type PlanningNode,
} from '@slice-planner/core';
import { displayName } from './names';
import type { PlanEntry } from './planSession';

/** Context for core edit ops on `slug`: every other plan counts for name clashes. */
export function editContextFor(
  map: ArchitectureMap, conventions: Conventions, plans: Plan[], slug: string, now = new Date(),
): EditContext {
  return { map, conventions, otherPlans: plans.filter((p) => sliceSlug(p.slice) !== slug), now };
}

export type SaveIndicator = 'Saving…' | 'Saved' | 'Save failed' | 'Conflict' | null;

/** One header label for all plans: failures first, then pending work. */
export function saveIndicator(entries: Record<string, PlanEntry>): SaveIndicator {
  const list = Object.values(entries);
  if (list.length === 0) return null;
  if (list.some((e) => e.status === 'error')) return 'Save failed';
  if (list.some((e) => e.status === 'conflict')) return 'Conflict';
  if (list.some((e) => e.status === 'dirty' || e.status === 'saving')) return 'Saving…';
  return 'Saved';
}

/**
 * The id `connect` expects for a drop target, seen from plan `slug`: a component id for the plan's own
 * planned nodes, the map node id for existing types; an error message otherwise.
 */
export function connectTarget(node: PlanningNode | undefined, slug: string): { id: string } | { error: string } {
  if (!node) return { error: 'Drop the connection on a component.' };
  if (node.planned) {
    if (node.planned.slug !== slug) return { error: `${node.name} belongs to another plan; connect it from that plan.` };
    return { id: node.planned.componentId };
  }
  if (node.missing) return { error: `${displayName(node.id)} is no longer in the map.` };
  return { id: node.id };
}

export interface ConnectOption { id: string; label: string; group: 'plan' | 'existing' }

/** What component `fromId` of `plan` can still be connected to (not itself, not already connected). */
export function connectOptions(plan: Plan, fromId: string, map: ArchitectureMap): ConnectOption[] {
  const taken = new Set(plan.connections.filter((k) => k.from === fromId).map((k) => k.to));
  const own: ConnectOption[] = plan.components
    .filter((c) => c.origin === 'new' && c.id !== fromId && !taken.has(c.id))
    .map((c) => ({ id: c.id, label: c.name, group: 'plan' }));
  // An implemented interface resolves to its class, so only the class is offered.
  const existing: ConnectOption[] = map.nodes
    .filter((n) => canonicalTypeId(map, n.id) === n.id && !taken.has(n.id))
    .map((n) => ({ id: n.id, label: `${displayName(n.name)} (${n.row})`, group: 'existing' as const }))
    .sort((a, b) => a.label.localeCompare(b.label));
  return [...own, ...existing];
}

/** Label for a connection endpoint: a component name, or the existing type's short name. */
export function endpointLabel(plan: Plan, id: string): string {
  return plan.components.find((c) => c.id === id && c.origin === 'new')?.name ?? displayName(id);
}

export const isModelKind = (conventions: Conventions, kind: string): boolean =>
  conventions.layers.find((l) => l.kind === kind)?.role === 'model'
  || conventions.components.find((c) => c.kind === kind)?.role === 'model';

/** Plans that plan methods on existing type `nodeId` (interface or class), with that component. */
export function plannedOnExisting(map: ArchitectureMap, plans: Plan[], nodeId: string) {
  const canonical = canonicalTypeId(map, nodeId);
  return plans.flatMap((plan) => {
    const component = plan.components.find((c) => c.origin === 'existing' && c.name === canonical);
    return component ? [{ plan, slug: sliceSlug(plan.slice), component }] : [];
  });
}

const STATUS_LABELS: Record<PlanStatus, 'Planned' | 'In progress' | 'Implemented' | 'Done'> = {
  planned: 'Planned', in_progress: 'In progress', implemented: 'Implemented', done: 'Done',
};
export const statusLabel = (s: PlanStatus) => STATUS_LABELS[s];

/** Activity on a component and its methods, newest first. */
export function activityFor(plan: Plan, componentId: string): ActivityEntry[] {
  return plan.activity.filter((a) => a.componentId === componentId)
    .map((a, i) => ({ a, i }))
    .sort((x, y) => (x.a.at < y.a.at ? 1 : x.a.at > y.a.at ? -1 : y.i - x.i))
    .map((x) => x.a);
}

/** The plan component a node opens in the plan inspector: its own, or the one folded onto it. */
export function inspectedPlanComponent(node: PlanningNode): { slug: string; componentId: string } | null {
  const src = node.planned ?? node.folded;
  return src ? { slug: src.slug, componentId: src.componentId } : null;
}
