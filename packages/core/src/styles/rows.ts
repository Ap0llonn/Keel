import type { TypeFact } from '../facts/schema.js';
import type { DetectedSlice } from '../slices/detectSlices.js';
import type { Style } from './schema.js';

export const SHARED_ROW = 'Shared';

/**
 * Rows of the map under a style. Types absent from `rowOf` fall into the
 * "Other" row, which buildMap adds.
 */
export function rowsInStyle(style: Style, types: TypeFact[], slices: DetectedSlice[]): { rowOf: Map<string, string>; rows: string[] } {
  const rowOf = new Map<string, string>();
  if (style.rows.source === 'slices') {
    for (const slice of slices) {
      for (const c of slice.components) for (const id of c.typeIds) rowOf.set(id, slice.name);
    }
    return { rowOf, rows: slices.map((s) => s.name) };
  }

  const features = style.rows.featureRoots.map((r) => r.toLowerCase());
  const shared = style.rows.sharedRoots.map((r) => r.toLowerCase());
  const folders = new Set<string>();
  let sharedUsed = false;
  for (const t of types) {
    const parts = t.file.split('/');
    // The last segment is the file name; only folders count.
    const folderParts = parts.slice(0, -1);
    const at = folderParts.findIndex((p) => features.includes(p.toLowerCase()) || shared.includes(p.toLowerCase()));
    if (at < 0) continue;
    const seg = folderParts[at]!.toLowerCase();
    // A feature sub-folder named like a shared root ("Features/Shared") is the Shared row.
    const row = features.includes(seg) ? folderParts[at + 1] : SHARED_ROW;
    if (row === undefined) continue;
    if (row !== SHARED_ROW && !shared.includes(row.toLowerCase())) {
      rowOf.set(t.id, row);
      folders.add(row);
    } else {
      rowOf.set(t.id, SHARED_ROW);
      sharedUsed = true;
    }
  }
  const rows = [...folders].filter((r) => r !== SHARED_ROW).sort((a, b) => a.localeCompare(b));
  if (sharedUsed) rows.push(SHARED_ROW);
  return { rowOf, rows };
}
