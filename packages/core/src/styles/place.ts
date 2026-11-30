import type { TypeFact } from '../facts/schema.js';
import type { ColumnPlacement } from '../map/columns.js';
import type { Matcher, Style, StyleColumn } from './schema.js';

export interface StylePlacement {
  column: string;
  reason: string;
  overridden: boolean;
  /** The `conventions.columns` key that set the column (a type id or a type name), when overridden. */
  overrideKey?: string;
}

const compiled = new Map<string, RegExp>();
function test(pattern: string, value: string): boolean {
  let re = compiled.get(pattern);
  if (!re) compiled.set(pattern, (re = new RegExp(pattern)));
  return re.test(value);
}

/** Every key present must match; an empty matcher matches nothing. */
function matches(m: Matcher, t: TypeFact, layer: ColumnPlacement | undefined): boolean {
  if (m.project === undefined && m.namespace === undefined && m.file === undefined && m.layer === undefined) return false;
  if (m.project !== undefined && !test(m.project, t.project)) return false;
  if (m.namespace !== undefined && !test(m.namespace, t.namespace)) return false;
  if (m.file !== undefined && !test(m.file, t.file)) return false;
  if (m.layer !== undefined && layer?.column !== m.layer) return false;
  return true;
}

function matchReason(c: StyleColumn, m: Matcher, t: TypeFact, layer: ColumnPlacement | undefined): string {
  if (m.project !== undefined) return `${c.label}: project ${t.project}`;
  if (m.namespace !== undefined) return `${c.label}: namespace ${t.namespace}`;
  if (m.file !== undefined) return `${c.label}: file ${t.file}`;
  return layer!.reason;
}

const LAYER_LABEL = { entry: 'Entry', logic: 'Logic', data: 'Data' } as const;

/**
 * The column of a style for each type in `typeIds`: override, then the first column with a
 * matching rule, then the column that takes over the type's layer column, then the first column.
 */
export function placeInStyle(
  style: Style,
  types: TypeFact[],
  layer: Map<string, ColumnPlacement>,
  overrides: Record<string, string>,
  typeIds: ReadonlySet<string>,
): { placements: Map<string, StylePlacement>; warnings: string[] } {
  const warnings: string[] = [];
  const placements = new Map<string, StylePlacement>();
  const scope = types.filter((t) => typeIds.has(t.id));
  const byId = new Map(scope.map((t) => [t.id, t]));
  const columnById = new Map(style.columns.map((c) => [c.id, c]));

  // Overrides: id keys first, then name keys (all types of that name).
  const entries = Object.entries(overrides);
  const isId = ([key]: [string, unknown]) => byId.has(key);
  for (const [key, value] of [...entries.filter(isId), ...entries.filter((e) => !isId(e))]) {
    const col = columnById.get(value);
    if (!col) {
      warnings.push(`conventions.json: columns.${style.id}.${key}: ${value} is not a column of ${style.displayName}`);
      continue;
    }
    const keyIsId = byId.has(key);
    const hit = keyIsId ? [byId.get(key)!] : scope.filter((t) => t.name === key);
    if (hit.length === 0) {
      warnings.push(`conventions.json: columns.${style.id}.${key}: no such type`);
      continue;
    }
    const reason = `${col.label}: set in conventions.json${keyIsId ? '' : ` (${key})`}`;
    for (const t of hit) if (!placements.has(t.id)) placements.set(t.id, { column: col.id, reason, overridden: true, overrideKey: key });
  }

  for (const t of scope) {
    if (placements.has(t.id)) continue;
    const lp = layer.get(t.id);
    let done: StylePlacement | undefined;
    for (const c of style.columns) {
      const m = c.place.find((x) => matches(x, t, lp));
      if (!m) continue;
      done =
        m.layer !== undefined && m.project === undefined && m.namespace === undefined && m.file === undefined && lp?.overridden
          ? { column: c.id, reason: lp.reason, overridden: true, overrideKey: lp.overrideKey }
          : { column: c.id, reason: matchReason(c, m, t, lp), overridden: false };
      break;
    }
    if (!done) {
      const c = style.columns.find((x) => lp && x.fallbackFromLayer === lp.column) ?? style.columns[0]!;
      const from = lp ? LAYER_LABEL[lp.column] : 'default';
      done = { column: c.id, reason: `${c.label}: computed ${from} (no ${style.displayName} rule matched)`, overridden: false };
    }
    placements.set(t.id, done);
  }
  return { placements, warnings };
}
