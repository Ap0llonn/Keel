import type { FactsDocument, TypeFact } from '../facts/schema.js';
import type { TypeGraph } from '../graph/buildGraph.js';
import type { Cluster } from '../clustering/cluster.js';
import type { Conventions } from '../conventions/schema.js';
import type { Role } from '../layers/orderLayers.js';
import { DEFAULT_DATA_ACCESS, type Profile } from '../profiles/schema.js';

export type LayerColumn = 'entry' | 'logic' | 'data';
export const LAYER_COLUMNS: readonly LayerColumn[] = ['entry', 'logic', 'data'];
/** @deprecated Use LayerColumn. */
export type Column = LayerColumn;
/** @deprecated Use LAYER_COLUMNS. */
export const COLUMNS = LAYER_COLUMNS;

export interface ColumnPlacement {
  column: LayerColumn;
  reason: string;
  overridden: boolean;
  /** The `conventions.columns` key that set the column (a type id or a type name), when overridden. */
  overrideKey?: string;
}

export function isLayerColumn(v: unknown): v is LayerColumn {
  return typeof v === 'string' && (LAYER_COLUMNS as readonly string[]).includes(v);
}
/** @deprecated Use isLayerColumn. */
export const isColumn = isLayerColumn;

const LABEL: Record<LayerColumn, string> = { entry: 'Entry', logic: 'Logic', data: 'Data' };
const ROLE_COLUMN: Partial<Record<Role, LayerColumn>> = { entry: 'entry', orchestration: 'logic', 'data-access': 'data' };

const at = (column: LayerColumn, why: string): ColumnPlacement => ({ column, reason: `${LABEL[column]}: ${why}`, overridden: false });

const IDENT = /[A-Za-z0-9_]+/g;
const tokenCache = new Map<string, Set<string>>();
/** The whole identifiers in a type text (`Task<ActionResult<OrderDto>>` → Task, ActionResult, OrderDto). */
function tokens(text: string): Set<string> {
  let set = tokenCache.get(text);
  if (!set) {
    set = new Set(text.match(IDENT) ?? []);
    if (tokenCache.size > 50_000) tokenCache.clear();
    tokenCache.set(text, set);
  }
  return set;
}

/** A type name as it appears in type texts: without the generic arity suffix. */
const bareName = (name: string) => name.replace(/`\d+$/, '');

/** True when `text` names `name` as a whole identifier (`Task<ActionResult<OrderDto>>` names `OrderDto`). */
function names(text: string, name: string): boolean {
  const bare = bareName(name);
  if (/^[A-Za-z0-9_]+$/.test(bare)) return tokens(text).has(bare);
  const escaped = bare.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^A-Za-z0-9_])${escaped}([^A-Za-z0-9_]|$)`).test(text);
}

/** Identifier → first value whose texts name it, in the given order (the first by name wins). */
function firstByToken<T>(items: Iterable<[T, string[]]>): Map<string, T> {
  const index = new Map<string, T>();
  for (const [item, texts] of items) {
    for (const text of texts) for (const tok of tokens(text)) if (!index.has(tok)) index.set(tok, item);
  }
  return index;
}

/**
 * The layer column (Entry / Logic / Data) of every type: override, then the kind's role, then data
 * types by usage, leftovers by their users, interfaces and base classes by their implementations.
 */
export function placeColumns(
  facts: FactsDocument,
  graph: TypeGraph,
  clusters: Cluster[],
  conventions: Conventions,
  profile: Profile,
  overrides: Record<string, string>,
): { placements: Map<string, ColumnPlacement>; warnings: string[] } {
  const types = facts.types;
  const byName = (a: TypeFact, b: TypeFact) => a.name.localeCompare(b.name);
  const fixed = new Map<string, ColumnPlacement>();
  const warnings: string[] = [];

  // 1. Overrides: id keys first, then name keys (all types of that name), whatever the key order.
  const entries = Object.entries(overrides);
  const isId = ([key]: [string, unknown]) => graph.types.has(key);
  for (const [key, value] of [...entries.filter(isId), ...entries.filter((e) => !isId(e))]) {
    if (!isLayerColumn(value)) {
      warnings.push(`conventions.json: columns.${key}: must be entry, logic or data`);
      continue;
    }
    const byId = graph.types.has(key);
    const matches = byId ? [graph.types.get(key)!] : types.filter((t) => t.name === key);
    if (matches.length === 0) {
      warnings.push(`conventions.json: columns.${key}: no such type`);
      continue;
    }
    const reason = `${LABEL[value]}: set in conventions.json${byId ? '' : ` (${key})`}`;
    for (const t of matches) {
      if (!fixed.has(t.id)) fixed.set(t.id, { column: value, reason, overridden: true, overrideKey: key });
    }
  }

  // 2. Role-placed classes (interfaces follow their implementation, unless they have none).
  const kindOf = new Map<string, string>();
  for (const c of clusters) for (const id of c.memberIds) kindOf.set(id, c.kind);
  const roleOf = (kind: string): Role | undefined =>
    conventions.components.find((c) => c.kind === kind)?.role ?? conventions.layers.find((l) => l.kind === kind)?.role;
  for (const t of types) {
    if (fixed.has(t.id)) continue;
    const kind = kindOf.get(t.id);
    const column = kind === undefined ? undefined : ROLE_COLUMN[roleOf(kind) ?? 'other'];
    if (!kind || !column) continue;
    if (t.kind === 'interface' && (graph.implementations.get(t.id)?.length ?? 0) > 0) continue;
    fixed.set(t.id, at(column, kind));
  }

  // Users: `uses` reversed, plus implementing and deriving types.
  const users = new Map<string, Set<string>>(types.map((t) => [t.id, new Set<string>()]));
  for (const [from, deps] of graph.uses) for (const to of deps) users.get(to)?.add(from);
  for (const [iface, impls] of graph.implementations) for (const impl of impls) users.get(iface)?.add(impl);
  for (const t of types) if (t.baseType && t.baseType !== t.id) users.get(t.baseType)?.add(t.id);
  const relation = (user: TypeFact, of: TypeFact) =>
    user.baseType === of.id ? 'base of' : user.interfaces.includes(of.id) ? 'implemented by' : 'used by';

  const isDataType = (t: TypeFact) => {
    if (t.kind === 'interface') return false;
    const kind = kindOf.get(t.id);
    return kind === undefined ? t.methods.length === 0 : roleOf(kind) === 'model';
  };

  // DbSet<X> on a type deriving from a data-access base type → X in Data. Does not depend on placement.
  const { baseTypes } = profile.detection.dataAccess ?? DEFAULT_DATA_ACCESS;
  const dataBases = types
    .filter((t) => !!t.baseType && baseTypes.some((b) => t.baseType!.includes(b)))
    .sort(byName);
  const holderByToken = firstByToken(dataBases.map((d): [TypeFact, string[]] => [d, d.properties.map((p) => p.type)]));
  const simple = (t: TypeFact) => /^[A-Za-z0-9_]+$/.test(bareName(t.name));
  const dbSetHolder = (t: TypeFact) =>
    simple(t)
      ? holderByToken.get(bareName(t.name))
      : dataBases.find((d) => d.properties.some((p) => names(p.type, t.name)));
  const holds = (u: TypeFact, t: TypeFact) => u.properties.some((p) => names(p.type, t.name));

  /** Per pass: the Entry types by name, those that send messages, and identifier → first (Entry type, public method) naming it. */
  interface Pass {
    entries: TypeFact[];
    /** Entry types that dispatch messages, by name. */
    senders: TypeFact[];
    inEntry: Map<string, { e: TypeFact; method: string }>;
  }
  const passOf = (prev: Map<string, ColumnPlacement>): Pass => {
    const entries = types.filter((e) => prev.get(e.id)?.column === 'entry').sort(byName);
    const inEntry = firstByToken(
      entries.flatMap((e) =>
        e.methods
          .filter((mt) => mt.accessibility === 'public')
          .map((mt): [{ e: TypeFact; method: string }, string[]] => [{ e, method: mt.name }, [mt.returnType, ...mt.parameters.map((p) => p.type)]]),
      ),
    );
    const senders = entries.filter((e) => (graph.dispatches.get(e.id)?.size ?? 0) > 0);
    return { entries, senders, inEntry };
  };
  const entryMethod = (t: TypeFact, pass: Pass): { e: TypeFact; method: string } | undefined => {
    if (simple(t)) return pass.inEntry.get(bareName(t.name));
    for (const e of pass.entries) {
      const method = e.methods.find(
        (mt) => mt.accessibility === 'public' && (names(mt.returnType, t.name) || mt.parameters.some((p) => names(p.type, t.name))),
      );
      if (method) return { e, method: method.name };
    }
    return undefined;
  };

  const decide = (t: TypeFact, prev: Map<string, ColumnPlacement>, pass: Pass): ColumnPlacement | undefined => {
    const placedUsers = [...users.get(t.id)!]
      .filter((u) => prev.has(u))
      .map((u) => graph.types.get(u)!)
      .sort(byName);
    const pendingUsers = users.get(t.id)!.size - placedUsers.length;
    const single = () => {
      const cols = new Set(placedUsers.map((u) => prev.get(u.id)!.column));
      return cols.size === 1 ? [...cols][0]! : undefined;
    };

    if (t.kind === 'interface' && (graph.implementations.get(t.id)?.length ?? 0) > 0) {
      const first = graph.implementations.get(t.id)!.map((id) => graph.types.get(id)!).sort(byName)[0]!;
      const p = prev.get(first.id);
      return p ? at(p.column, `implemented by ${first.name}`) : undefined;
    }

    const derivers = placedUsers.filter((u) => u.baseType === t.id);
    const deriverColumns = new Set(derivers.map((u) => prev.get(u.id)!.column));
    if (deriverColumns.size === 1) return at([...deriverColumns][0]!, `base of ${derivers[0]!.name}`);

    if (isDataType(t)) {
      const found = entryMethod(t, pass);
      if (found) return at('entry', `in ${found.e.name}.${found.method}`);
      for (const e of pass.senders) {
        if (!graph.uses.get(e.id)?.has(t.id)) continue;
        for (const h of graph.dispatches.get(e.id)!) if (graph.uses.get(h)?.has(t.id)) return at('entry', `sent by ${e.name}`);
      }
      const holder = dbSetHolder(t);
      if (holder) return at('data', `DbSet on ${holder.name}`);
      const column = single();
      const containers = placedUsers.filter((u) => isDataType(u) && holds(u, t));
      if (column && containers.length === placedUsers.length && containers.length > 0) {
        return at(column, `inside ${containers[0]!.name}`);
      }
      if (column === 'data') return at('data', `used by ${placedUsers[0]!.name}`);
      if (placedUsers.length === 0 && pendingUsers > 0) return undefined;
      return at('logic', 'domain type');
    }

    const column = single();
    if (column) return at(column, `${relation(placedUsers[0]!, t)} ${placedUsers[0]!.name}`);
    if (placedUsers.length === 0 && pendingUsers > 0) return undefined;
    return at('logic', 'no single column among users');
  };

  // 3–5. Repeat from the previous pass until stable; a user still unplaced does not count yet.
  const open = types.filter((t) => !fixed.has(t.id));
  let current = new Map(fixed);
  for (let pass = 0; pass <= types.length; pass++) {
    const next = new Map(fixed);
    const ctx = passOf(current);
    for (const t of open) {
      const p = decide(t, current, ctx);
      if (p) next.set(t.id, p);
    }
    const same =
      next.size === current.size &&
      [...next].every(([id, p]) => current.get(id)?.column === p.column && current.get(id)?.reason === p.reason);
    current = next;
    if (same) break;
  }
  for (const t of open) if (!current.has(t.id)) current.set(t.id, at('logic', 'no single column among users'));

  return { placements: new Map(types.map((t) => [t.id, current.get(t.id)!])), warnings };
}
