import type { Conventions } from '../conventions/schema.js';
import { OTHER_ROW, type ArchitectureMap, type MapEdge, type MapNode } from '../map/buildMap.js';
import { sliceSlug, type Plan } from './schema.js';
import { deriveTargets } from './targets.js';

export interface PlanningNode extends MapNode {
  planned: { slug: string; componentId: string; interfaceName: string | null } | null;
  /** Planned methods on this node (new or existing). */
  plannedMethodCount: number;
  /** An existing reference that is not in the map. */
  missing: boolean;
  /** Slugs of the plans that plan methods on this existing node. */
  methodsFrom?: string[];
}
export interface PlanningEdge { from: string; to: string; kind: MapEdge['kind'] | 'planned'; payload?: string | null }
export interface PlanningMap extends Omit<ArchitectureMap, 'nodes' | 'edges'> {
  nodes: PlanningNode[];
  edges: PlanningEdge[];
  /** The rows holding a plan, by row name, including plans with no component yet. */
  plannedRows: { name: string; slug: string }[];
}

export const plannedNodeId = (slug: string, componentId: string): string => `plan:${slug}:${componentId}`;

const lastSegment = (id: string) => id.split('.').pop() ?? id;

export function mergePlansIntoMap(map: ArchitectureMap, plans: Plan[], conventions: Conventions): PlanningMap {
  const sorted = [...plans].sort((a, b) => a.slice.localeCompare(b.slice));
  const nodes = new Map<string, PlanningNode>();
  for (const n of map.nodes) nodes.set(n.id, { ...n, planned: null, plannedMethodCount: 0, missing: false });
  const edges: PlanningEdge[] = [...map.edges];
  const planRows: { name: string }[] = [];
  const plannedRows: { name: string; slug: string }[] = [];

  const ensureExisting = (id: string, row: string): PlanningNode => {
    let node = nodes.get(id);
    if (!node) {
      node = {
        id, name: lastSegment(id), kind: null, lane: null, row, typeKind: 'class', file: '', methods: [],
        properties: [], dependencies: [], planned: null, plannedMethodCount: 0, missing: true,
      };
      nodes.set(id, node);
    }
    return node;
  };

  for (const plan of sorted) {
    const slug = sliceSlug(plan.slice);
    if (!map.rows.some((r) => r.name === plan.slice) && !planRows.some((r) => r.name === plan.slice)) {
      planRows.push({ name: plan.slice });
    }
    plannedRows.push({ name: plan.slice, slug });
    const endpoint = new Map<string, string>();
    for (const c of plan.components) {
      if (c.origin === 'new') {
        const id = plannedNodeId(slug, c.id);
        const targets = deriveTargets(c, conventions);
        endpoint.set(c.id, id);
        nodes.set(id, {
          id, name: targets?.className ?? c.name, kind: c.kind, lane: c.kind, row: plan.slice, typeKind: 'class',
          file: targets?.file ?? '', methods: [], properties: c.properties, dependencies: [],
          planned: { slug, componentId: c.id, interfaceName: targets?.interfaceName ?? null },
          plannedMethodCount: c.methods.length, missing: false,
        });
      } else {
        endpoint.set(c.id, c.name);
        const node = ensureExisting(c.name, plan.slice);
        node.plannedMethodCount += c.methods.length;
        if (c.methods.length > 0) node.methodsFrom = [...(node.methodsFrom ?? []), slug];
      }
    }
    for (const k of plan.connections) {
      const from = endpoint.get(k.from) ?? ensureExisting(k.from, plan.slice).id;
      const to = endpoint.get(k.to) ?? ensureExisting(k.to, plan.slice).id;
      edges.push({ from, to, kind: 'planned', payload: k.payload });
    }
  }

  const rows = [...map.rows];
  const otherAt = rows.findIndex((r) => r.name === OTHER_ROW);
  rows.splice(otherAt === -1 ? rows.length : otherAt, 0, ...planRows);
  return { ...map, rows, nodes: [...nodes.values()], edges, plannedRows };
}

/** Only one plan: its row, the existing nodes it connects to or plans methods on, and the edges between them. */
export function focusMap(pm: PlanningMap, slug: string): PlanningMap {
  const ownRow = new Set([
    ...pm.plannedRows.filter((r) => r.slug === slug).map((r) => r.name),
    ...pm.nodes.filter((n) => n.planned?.slug === slug).map((n) => n.row),
  ]);
  const ownIds = new Set(pm.nodes.filter((n) => n.planned?.slug === slug).map((n) => n.id));
  const keep = new Set<string>();
  for (const n of pm.nodes) {
    if (ownRow.has(n.row) && (n.planned === null ? n.missing : n.planned.slug === slug)) keep.add(n.id);
    if (n.planned === null && (n.methodsFrom ? n.methodsFrom.includes(slug) : n.plannedMethodCount > 0)) keep.add(n.id);
  }
  for (const e of pm.edges) {
    if (e.kind !== 'planned') continue;
    if (ownIds.has(e.from) || ownIds.has(e.to) || (keep.has(e.from) && keep.has(e.to))) {
      keep.add(e.from);
      keep.add(e.to);
    }
  }
  const nodes = pm.nodes.filter((n) => keep.has(n.id));
  // The plan's own row stays even when empty, so its "+" slots remain reachable.
  const used = new Set([...nodes.map((n) => n.row), ...ownRow]);
  return {
    ...pm,
    nodes,
    plannedRows: pm.plannedRows.filter((r) => r.slug === slug),
    rows: pm.rows.filter((r) => used.has(r.name)),
    edges: pm.edges.filter((e) => keep.has(e.from) && keep.has(e.to)),
  };
}
