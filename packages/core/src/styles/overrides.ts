import type { Conventions } from '../conventions/schema.js';

const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Manual column overrides keyed by style id. Legacy flat (string) entries count as the layered style's, merged
 * with any nested `layered` object; other values are ignored.
 */
export function overridesByStyle(conventions: Conventions): Record<string, Record<string, string>> {
  const columns: unknown = conventions.columns;
  if (!isPlain(columns)) return {};
  const out: Record<string, Record<string, string>> = {};
  const flat: Record<string, string> = {};
  for (const [k, v] of Object.entries(columns)) {
    if (typeof v === 'string') flat[k] = v;
    else if (isPlain(v)) out[k] = v as Record<string, string>;
  }
  if (Object.keys(flat).length) out.layered = { ...flat, ...(out.layered ?? {}) };
  return out;
}

/** Sets (or, with `null`, removes) one override, writing the nested form. */
export function withOverride(conventions: Conventions, styleId: string, key: string, column: string | null): Conventions {
  const all = overridesByStyle(conventions);
  const mine = { ...(all[styleId] ?? {}) };
  if (column === null) delete mine[key];
  else mine[key] = column;
  const next = { ...all, [styleId]: mine };
  if (Object.keys(mine).length === 0) delete next[styleId];
  const { columns: _drop, ...rest } = conventions;
  return Object.keys(next).length ? { ...rest, columns: next } : rest;
}
