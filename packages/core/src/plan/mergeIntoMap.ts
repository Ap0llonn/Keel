import type { Conventions } from '../conventions/schema.js';
import { normalizeStem } from '../naming.js';
import { DEFAULT_STYLE_ID, styleById } from '../styles/schema.js';
import { OTHER_ROW, type ArchitectureMap, type MapEdge, type MapNode } from '../map/buildMap.js';
import { sliceSlug, type Plan, type PlannedMethod, type PlanStatus } from './schema.js';
import { deriveTargets } from './targets.js';

export interface PlanningNode extends MapNode {
  planned: { slug: string; componentId: string; interfaceName: string | null; status: PlanStatus } | null;
  /** On a real node: the planned component whose class it now is. `null` everywhere else. */
  folded: { slug: string; componentId: string; status: PlanStatus } | null;
  /**
   * Planned methods on this node. On a planned node, all of them; on an existing one, those not `done` whose
   * name is not already among the node's methods.
   */
  plannedMethodCount: number;
  /** An existing reference that is not in the map. */
  missing: boolean;
  /** Slugs of the plans that plan methods on this existing node. */
  methodsFrom?: string[];
}
export interface PlanningEdge {
  from: string;
  to: string;
  kind: MapEdge['kind'] | 'planned';
  payload?: string | null;
  /** On a planned edge, the plan that draws it. */
  slug?: string;
}
export interface PlanningMap extends Omit<ArchitectureMap, 'nodes' | 'edges'> {
  nodes: PlanningNode[];
  edges: PlanningEdge[];
  /** The rows holding a plan, by row name, including plans with no component yet. */
  plannedRows: { name: string; slug: string }[];
}

/** The map style's tie column: its orchestration column, else the middle one. An unknown style is treated as layered. */
export function tieColumn(map: ArchitectureMap): string {
  const cols = (styleById(map.style.id) ?? styleById(DEFAULT_STYLE_ID)!).columns;
  return (cols.find((c) => c.planRoles.includes('orchestration')) ?? cols[Math.floor(cols.length / 2)]!).id;
}

/**
 * The column a planned node of `kind` takes: the one most existing nodes of that kind sit in, else the first
 * column of the map's style that takes the kind's role, else the style's tie column (the orchestration column,
 * or the middle one). Ties go to the tie column too. An unknown style is treated as layered.
 */
export function plannedColumn(map: ArchitectureMap, kind: string, conventions: Conventions): string {
  const style = styleById(map.style.id) ?? styleById(DEFAULT_STYLE_ID)!;
  const cols = style.columns;
  const tie = tieColumn(map);
  const counts = new Map<string, number>();
  for (const n of map.nodes) if (n.kind === kind && n.typeKind !== 'interface') counts.set(n.column, (counts.get(n.column) ?? 0) + 1);
  if (counts.size > 0) {
    const top = Math.max(...counts.values());
    const winners = [...counts].filter(([, c]) => c === top).map(([col]) => col);
    return winners.length === 1 ? winners[0]! : tie;
  }
  const role = (conventions.layers.find((l) => l.kind === kind) ?? map.lanes.find((l) => l.kind === kind))?.role;
  return (role && cols.find((c) => c.planRoles.includes(role))?.id) || tie;
}

/** The map row a plan slice belongs to: the one with the same singular stem ("Order" is "Orders"), else the slice name. */
export function planRow(map: ArchitectureMap, sliceName: string): string {
  const stem = normalizeStem(sliceName);
  return map.rows.find((r) => normalizeStem(r.name) === stem)?.name ?? sliceName;
}

export const plannedNodeId = (slug: string, componentId: string): string => `plan:${slug}:${componentId}`;

const lastSegment = (id: string) => id.split('.').pop() ?? id;

/**
 * Per map node, the PlanningNode last built for it and what its plan fields were, so that a merge after a plan
 * edit hands back the same object for every existing node the edit did not touch (keeping memoized views cheap).
 */
const existingNodeCache = new WeakMap<MapNode, { key: string; node: PlanningNode }>();

type Folded = PlanningNode['folded'];

/** The planned methods "+N planned" counts: not done, and not already a method of the node. */
const pendingCount = (methods: PlannedMethod[], n: MapNode | undefined): number => {
  const names = new Set(n?.methods.map((m) => m.name) ?? []);
  return methods.filter((m) => m.status !== 'done' && !names.has(m.name)).length;
};

function existingNode(n: MapNode, count: number, from: string[] | undefined, folded: Folded): PlanningNode {
  const key = `${count}|${from?.join(',') ?? ''}|${folded ? `${folded.slug}:${folded.componentId}:${folded.status}` : ''}`;
  const hit = existingNodeCache.get(n);
  if (hit && hit.key === key) return hit.node;
  const node: PlanningNode = { ...n, planned: null, folded, plannedMethodCount: count, missing: false };
  if (from) node.methodsFrom = from;
  existingNodeCache.set(n, { key, node });
  return node;
}

export function mergePlansIntoMap(map: ArchitectureMap, plans: Plan[], conventions: Conventions): PlanningMap {
  const sorted = [...plans].sort((a, b) => a.slice.localeCompare(b.slice));
  const mapNodes = new Map<string, MapNode>(map.nodes.map((n) => [n.id, n]));
  /** Every node in order; existing and missing ones hold `null` until their plan fields are known. */
  const nodes = new Map<string, PlanningNode | null>(map.nodes.map((n) => [n.id, null]));
  /** Plan fields of existing references, and the row a reference outside the map is shown in. */
  const onExisting = new Map<string, { methods: PlannedMethod[]; from?: string[]; folded?: Folded; row: string }>();
  const edges: PlanningEdge[] = [...map.edges];
  const planRows: { name: string }[] = [];
  const plannedRows: { name: string; slug: string }[] = [];
  const rowNames = new Set(map.rows.map((r) => r.name));
  /** Real class nodes by name, which a `new` component folds onto once its class exists; first in map order wins. */
  const byName = new Map<string, MapNode>();
  for (const n of map.nodes) if (n.typeKind !== 'interface' && !byName.has(n.name)) byName.set(n.name, n);
  /** Unordered pairs already joined by a real edge, so a planned edge between them is not drawn twice. */
  const pair = (a: string, b: string) => (a < b ? `${a}\n${b}` : `${b}\n${a}`);
  const joinedPairs = new Set(map.edges.map((e) => pair(e.from, e.to)));
  /** The interfaces each class implements: a real edge to the interface already joins its class. */
  const interfacesOf = new Map<string, string[]>();
  for (const e of map.edges) if (e.kind === 'implements') interfacesOf.set(e.from, [...(interfacesOf.get(e.from) ?? []), e.to]);
  const joined = (a: string, b: string) => {
    const as = [a, ...(interfacesOf.get(a) ?? [])];
    const bs = [b, ...(interfacesOf.get(b) ?? [])];
    return as.some((x) => bs.some((y) => joinedPairs.has(pair(x, y))));
  };

  const ensureExisting = (id: string, row: string) => {
    let acc = onExisting.get(id);
    if (!acc) {
      onExisting.set(id, (acc = { methods: [], row }));
      if (!nodes.has(id)) nodes.set(id, null);
    }
    return acc;
  };

  for (const plan of sorted) {
    const slug = sliceSlug(plan.slice);
    const row = planRow(map, plan.slice);
    const endpoint = new Map<string, string>();
    let folded = 0;
    let unfolded = 0;
    const planMethods = (id: string, methods: PlannedMethod[]) => {
      const acc = ensureExisting(id, row);
      acc.methods.push(...methods);
      if (methods.length > 0) acc.from = [...(acc.from ?? []), slug];
      return acc;
    };
    for (const c of plan.components) {
      if (c.origin === 'new') {
        const targets = deriveTargets(c, conventions);
        const name = targets?.className ?? c.name;
        const real = byName.get(name);
        if (real && !onExisting.get(real.id)?.folded) {
          endpoint.set(c.id, real.id);
          planMethods(real.id, c.methods).folded = { slug, componentId: c.id, status: c.status };
          folded++;
          continue;
        }
        unfolded++;
        const id = plannedNodeId(slug, c.id);
        endpoint.set(c.id, id);
        nodes.set(id, {
          id, name, kind: c.kind, lane: c.kind, row, typeKind: 'class',
          column: plannedColumn(map, c.kind, conventions), columnReason: `Planned ${c.kind}`, columnOverridden: false,
          file: targets?.file ?? '', methods: [], hasConstructorFlow: false, properties: c.properties, dependencies: [],
          planned: { slug, componentId: c.id, interfaceName: targets?.interfaceName ?? null, status: c.status },
          folded: null, plannedMethodCount: c.methods.length, missing: false,
        });
      } else {
        endpoint.set(c.id, c.name);
        planMethods(c.name, c.methods);
      }
    }
    // A plan keeps its row unless it folded at least one `new` component and has none left unfolded.
    const fullyFolded = folded > 0 && unfolded === 0;
    if (!fullyFolded) plannedRows.push({ name: row, slug });
    if (!rowNames.has(row)) {
      rowNames.add(row);
      planRows.push({ name: row });
    }
    for (const k of plan.connections) {
      const from = endpoint.get(k.from) ?? (ensureExisting(k.from, row), k.from);
      const to = endpoint.get(k.to) ?? (ensureExisting(k.to, row), k.to);
      if (from === to || joined(from, to)) continue;
      edges.push({ from, to, kind: 'planned', payload: k.payload, slug });
    }
  }

  const out: PlanningNode[] = [];
  for (const [id, node] of nodes) {
    if (node) {
      out.push(node);
      continue;
    }
    const acc = onExisting.get(id);
    const n = mapNodes.get(id);
    if (n) {
      out.push(existingNode(n, acc ? pendingCount(acc.methods, n) : 0, acc?.from, acc?.folded ?? null));
    } else {
      out.push({
        id, name: lastSegment(id), kind: null, lane: null, row: acc!.row, column: tieColumn(map), columnReason: 'Not in the map', columnOverridden: false,
        typeKind: 'class', file: '', methods: [], hasConstructorFlow: false,
        properties: [], dependencies: [], planned: null, folded: null,
        plannedMethodCount: pendingCount(acc!.methods, undefined), missing: true,
        ...(acc!.from ? { methodsFrom: acc!.from } : {}),
      });
    }
  }
  // A fully folded plan has no row, unless a missing reference of it is shown there.
  const shown = new Set([...plannedRows.map((r) => r.name), ...out.map((n) => n.row)]);
  const rows = [...map.rows];
  const otherAt = rows.findIndex((r) => r.name === OTHER_ROW);
  rows.splice(otherAt === -1 ? rows.length : otherAt, 0, ...planRows.filter((r) => shown.has(r.name)));
  return { ...map, rows, nodes: out, edges, plannedRows };
}

/** Only one plan: its row, the existing nodes it connects to or plans methods on, and the edges between them. */
export function focusMap(pm: PlanningMap, slug: string): PlanningMap {
  const ownRow = new Set([
    ...pm.plannedRows.filter((r) => r.slug === slug).map((r) => r.name),
    ...pm.nodes.filter((n) => n.planned?.slug === slug).map((n) => n.row),
  ]);
  const keep = new Set<string>();
  for (const n of pm.nodes) {
    if (n.folded?.slug === slug) keep.add(n.id);
    if (ownRow.has(n.row) && (n.planned === null ? n.missing : n.planned.slug === slug)) keep.add(n.id);
    if (n.planned === null && (n.methodsFrom ? n.methodsFrom.includes(slug) : n.plannedMethodCount > 0)) keep.add(n.id);
  }
  for (const e of pm.edges) {
    if (e.kind !== 'planned') continue;
    if (e.slug === slug || (keep.has(e.from) && keep.has(e.to))) {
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
