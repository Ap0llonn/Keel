import type { Conventions } from '../conventions/schema.js';

const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Manual column overrides keyed by style id; the legacy flat form counts as the layered style's. */
export function overridesByStyle(conventions: Conventions): Record<string, Record<string, string>> {
  const columns: unknown = conventions.columns;
  if (!isPlain(columns)) return {};
  const entries = Object.entries(columns);
  if (entries.length === 0) return {};
  if (entries.every(([, v]) => isPlain(v))) return columns as Record<string, Record<string, string>>;
  const flat = Object.fromEntries(entries.filter(([, v]) => typeof v === 'string')) as Record<string, string>;
  return Object.keys(flat).length ? { layered: flat } : {};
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
