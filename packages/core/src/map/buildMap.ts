import type { FactsDocument, MethodFact, TypeFact } from '../facts/schema.js';
import { clusterTypes } from '../clustering/cluster.js';
import { detectStyle } from '../styles/detect.js';
import { overridesByStyle } from '../styles/overrides.js';
import { placeInStyle } from '../styles/place.js';
import { rowsInStyle } from '../styles/rows.js';
import { checkRules, type Violation } from '../styles/rules.js';
import { DEFAULT_STYLE_ID, STYLES, styleById, type Style, type StyleColumn } from '../styles/schema.js';
import { isLayerColumn, placeColumns } from './columns.js';
import type { Conventions } from '../conventions/schema.js';
import { buildTypeGraph } from '../graph/buildGraph.js';
import type { Layer } from '../layers/orderLayers.js';
import { profileOf } from '../profiles/profileOf.js';
import { detectSlices } from '../slices/detectSlices.js';

export const OTHER_ROW = 'Other';

/** Bump whenever map semantics change, so cached maps from older builds are re-analyzed. */
export const MAP_SCHEMA_VERSION = 6;

/** A method as the map shows it: no flow, only whether one exists (flows come from the facts). */
export type MapMethod = Omit<MethodFact, 'flow'> & { hasFlow: boolean };

export interface MapNode {
  id: string;
  name: string;
  /** Cluster kind, null when the type belongs to no detected kind. */
  kind: string | null;
  /** Lane = kind; null → the "Unassigned" column. */
  lane: string | null;
  row: string;
  /** The id of the map column (one of `map.columns`) the node sits in. */
  column: string;
  /** Why the node is in that column, one line for the details panel. */
  columnReason: string;
  /** True when `conventions.json` set the column. */
  columnOverridden: boolean;
  /** The `conventions.columns` key that set the column: the type id (set from the inspector) or a type name. */
  columnOverrideKey?: string;
  typeKind: TypeFact['kind'];
  file: string;
  methods: MapMethod[];
  /** True when the constructor does more than assign fields from parameters. */
  hasConstructorFlow: boolean;
  properties: { name: string; type: string }[];
  dependencies: string[];
}

export interface MapEdge {
  from: string;
  to: string;
  /** `dispatches`: the source sends a message (e.g. a MediatR command) that the target handles. */
  kind: 'uses' | 'implements' | 'inherits' | 'dispatches';
}

/** A column of the map's architecture style. */
export interface MapColumn {
  id: string;
  label: string;
  subtitle: string | null;
  role: StyleColumn['role'];
}

export interface ArchitectureMap {
  schemaVersion: typeof MAP_SCHEMA_VERSION;
  generatedAt: string;
  solutionPath: string;
  diagnostics: string[];
  lanes: Layer[];
  /** The style the map is built in. */
  style: { id: string; displayName: string; source: 'detected' | 'user-edited' };
  /** Every built-in style, for choosing another. */
  styles: { id: string; displayName: string }[];
  columns: MapColumn[];
  rows: { name: string }[];
  nodes: MapNode[];
  edges: MapEdge[];
  /** Edges that break the style's dependency rules. */
  violations: Violation[];
}

/**
 * The style the conventions choose. An absent one (conventions written before styles existed) is
 * detected from the facts; an unknown one is Layered with a warning.
 */
export function resolveStyle(conventions: Conventions, facts: FactsDocument): { style: Style; warning: string | null } {
  const id = conventions.architecture?.style;
  const fallback = styleById(DEFAULT_STYLE_ID)!;
  if (id === undefined) return { style: styleById(detectStyle(facts)) ?? fallback, warning: null };
  const style = styleById(id);
  if (style) return { style, warning: null };
  return { style: fallback, warning: `conventions.json: architecture.style: no style "${id}"; showing ${fallback.displayName}` };
}

export function buildArchitectureMap(facts: FactsDocument, conventions: Conventions): ArchitectureMap {
  const profile = profileOf(conventions);
  const graph = buildTypeGraph(facts, profile);
  const clusters = clusterTypes(facts, profile);
  const { style, warning: styleWarning } = resolveStyle(conventions, facts);
  const byStyle = overridesByStyle(conventions);
  const own = byStyle[style.id] ?? {};
  // Styles whose columns are the layer columns take their overrides in the layer placement.
  const layerStyle = style.columns.every((c) => isLayerColumn(c.id));
  const { placements: layerPlacements, warnings: columnWarnings } = placeColumns(
    facts, graph, clusters, conventions, profile, layerStyle ? own : {}, style.id,
  );
  const slices = detectSlices(facts, clusters, conventions.layers, profile);

  const kindOf = new Map<string, string>();
  for (const c of clusters) for (const id of c.memberIds) kindOf.set(id, c.kind);

  // Every relation, type level.
  const relations: MapEdge[] = [];
  for (const [from, deps] of graph.uses) for (const to of deps) relations.push({ from, to, kind: 'uses' });
  for (const [from, handlers] of graph.dispatches) for (const to of handlers) relations.push({ from, to, kind: 'dispatches' });
  for (const [iface, impls] of graph.implementations) {
    for (const impl of impls) relations.push({ from: impl, to: iface, kind: 'implements' });
  }
  for (const t of facts.types) {
    if (t.baseType && graph.types.has(t.baseType)) relations.push({ from: t.id, to: t.baseType, kind: 'inherits' });
  }

  // Nodes: clustered types, plus unclustered types touching one.
  const included = new Set(kindOf.keys());
  for (const r of relations) {
    if (kindOf.has(r.from) && !kindOf.has(r.to)) included.add(r.to);
    if (kindOf.has(r.to) && !kindOf.has(r.from)) included.add(r.from);
  }

  const seen = new Set<string>();
  const edges = relations.filter((r) => {
    const key = `${r.from}>${r.to}>${r.kind}`;
    if (!included.has(r.from) || !included.has(r.to) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  // Overrides naming a real type that is not on the map are not "no such type".
  const known = new Set(facts.types.flatMap((t) => [t.id, t.name]));
  const onMap = new Set([...included].flatMap((id) => [id, graph.types.get(id)!.name]));
  const styleOverrides = layerStyle ? {} : Object.fromEntries(Object.entries(own).filter(([k]) => onMap.has(k) || !known.has(k)));
  const includedTypes = facts.types.filter((t) => included.has(t.id));
  const { placements, warnings: styleWarnings } = placeInStyle(style, includedTypes, layerPlacements, styleOverrides, included);
  const { rowOf, rows: styleRows } = rowsInStyle(style, includedTypes, slices);

  const nodes: MapNode[] = [...included].sort().map((id) => {
    const t = graph.types.get(id)!;
    const kind = kindOf.get(id) ?? null;
    const placed = placements.get(id)!;
    return {
      id,
      name: t.name,
      kind,
      lane: kind,
      row: rowOf.get(id) ?? OTHER_ROW,
      column: placed.column,
      columnReason: placed.reason,
      columnOverridden: placed.overridden,
      ...(placed.overrideKey !== undefined ? { columnOverrideKey: placed.overrideKey } : {}),
      typeKind: t.kind,
      file: t.file,
      methods: t.methods.map(({ flow, ...rest }) => ({ ...rest, hasFlow: flow !== null })),
      hasConstructorFlow: t.constructorFlow !== null,
      properties: t.properties,
      dependencies: [...(graph.uses.get(id) ?? [])].filter((d) => included.has(d)).sort(),
    };
  });

  const rows = styleRows.map((name) => ({ name }));
  if (nodes.some((n) => n.row === OTHER_ROW)) rows.push({ name: OTHER_ROW });

  const otherOverrides = Object.keys(own).length
    ? []
    : Object.entries(byStyle)
        .filter(([id, entries]) => id !== style.id && Object.keys(entries).length > 0)
        .map(([id]) => `Column overrides saved for ${styleById(id)?.displayName ?? id} do not apply to ${style.displayName}`);

  return {
    schemaVersion: MAP_SCHEMA_VERSION,
    generatedAt: conventions.generatedAt,
    solutionPath: conventions.solutionPath,
    diagnostics: [
      ...facts.diagnostics,
      ...(conventions.profile?.warnings ?? []).map((w) => `Profile: ${w}`),
      ...columnWarnings,
      ...(styleWarning ? [styleWarning] : []),
      ...styleWarnings,
      ...otherOverrides,
    ],
    lanes: conventions.layers,
    style: { id: style.id, displayName: style.displayName, source: conventions.architecture?.source ?? 'detected' },
    styles: STYLES.map((s) => ({ id: s.id, displayName: s.displayName })),
    columns: style.columns.map((c) => ({ id: c.id, label: c.label, subtitle: c.subtitle, role: c.role })),
    rows,
    nodes,
    edges,
    violations: checkRules(style, nodes, edges),
  };
}
