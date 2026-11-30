import { displayTypeName } from '../plan/brief.js';
import { SHARED_ROW } from './rows.js';
import type { Style } from './schema.js';

export interface Violation {
  from: string;
  to: string;
  edgeKind: 'uses' | 'implements' | 'inherits' | 'dispatches';
  rule: 'column' | 'rows';
  message: string;
}

// Literal rather than importing OTHER_ROW from map/buildMap, which will depend on styles.
const OTHER = 'Other';

const VERB: Record<Violation['edgeKind'], string> = {
  uses: 'uses',
  implements: 'implements',
  inherits: 'inherits from',
  dispatches: 'dispatches to',
};

/** Checks map edges against a style's dependency rules. */
export function checkRules(
  style: Style,
  nodes: { id: string; name: string; row: string; column: string }[],
  edges: { from: string; to: string; kind: Violation['edgeKind'] }[],
): Violation[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const label = (id: string) => style.columns.find((c) => c.id === id)?.label ?? id;
  const out: Violation[] = [];
  for (const e of edges) {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (!a || !b) continue;
    const phrase = `${displayTypeName(a.name)} ${VERB[e.kind]} ${displayTypeName(b.name)}`;
    const allowed = style.rules.columns?.[a.column];
    if (allowed && a.column !== b.column && !allowed.includes(b.column)) {
      out.push({
        from: e.from, to: e.to, edgeKind: e.kind, rule: 'column',
        message: `${label(a.column)} must not depend on ${label(b.column)}: ${phrase}`,
      });
    }
    const free = (r: string) => r === SHARED_ROW || r === OTHER;
    if (style.rules.rowsIndependent && !free(a.row) && !free(b.row) && a.row !== b.row) {
      out.push({
        from: e.from, to: e.to, edgeKind: e.kind, rule: 'rows',
        message: `Slices must not depend on each other: ${phrase} (${b.row})`,
      });
    }
  }
  return out;
}
