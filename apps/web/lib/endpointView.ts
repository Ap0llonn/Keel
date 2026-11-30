import type { MapEndpoint, TypeFlows } from '@keel/core';
import type { FlowCache } from './flow';
import { displayName } from './names';

/** The header list's groups: one per controller (by display name), routes in map order (route, then HTTP method). */
export function groupEndpoints(endpoints: MapEndpoint[]): { typeId: string; name: string; endpoints: MapEndpoint[] }[] {
  const groups = new Map<string, MapEndpoint[]>();
  for (const e of endpoints) groups.set(e.typeId, [...(groups.get(e.typeId) ?? []), e]);
  return [...groups.entries()]
    .map(([typeId, list]) => ({ typeId, name: displayName(typeId), endpoints: list }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.typeId.localeCompare(b.typeId));
}

/** A controller's routes (inspector "Routes" section). */
export const routesOf = (endpoints: MapEndpoint[], typeId: string): MapEndpoint[] => endpoints.filter((e) => e.typeId === typeId);

/** What Esc does: the drill-in sits on top of the endpoint view, which sits on top of the map. */
export function escapeAction(drillDepth: number, endpointOpen: boolean): 'back' | 'close-endpoint' | null {
  if (drillDepth > 0) return 'back';
  return endpointOpen ? 'close-endpoint' : null;
}

/**
 * The cache as `expandEndpoint` reads it: an entry for an older analysis is not fetched yet (undefined),
 * a failed fetch is null.
 */
export function cachedFlows(cache: FlowCache, gen: string): (typeId: string) => TypeFlows | null | undefined {
  return (typeId) => {
    const entry = cache[typeId];
    if (!entry || entry.gen !== gen) return undefined;
    return 'error' in entry.data ? null : entry.data;
  };
}

/** Left offset of a row: call depth, then the branch nesting inside its method. */
export const rowIndent = (depth: number, contextLength: number): number => depth * 24 + contextLength * 12;
