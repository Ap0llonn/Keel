import type { ArchitectureMap, Violation } from '@keel/core';

/** The key of an edge (and of its violations): real type ids and the edge kind. */
export const violationKey = (from: string, to: string, kind: string) => `${from}>${to}>${kind}`;

/** Violations by the key of the edge that breaks the rule. */
export function violationIndex(map: Pick<ArchitectureMap, 'violations'>): Map<string, Violation[]> {
  const index = new Map<string, Violation[]>();
  for (const v of map.violations) {
    const key = violationKey(v.from, v.to, v.edgeKind);
    index.set(key, [...(index.get(key) ?? []), v]);
  }
  return index;
}

/** The violations a type takes part in, as the source or the target. */
export function violationsOf(map: Pick<ArchitectureMap, 'violations'>, typeId: string): Violation[] {
  return map.violations.filter((v) => v.from === typeId || v.to === typeId);
}

export const RULE_LABEL: Record<Violation['rule'], string> = { column: 'Column rules', rows: 'Slice independence' };
const RULE_ORDER: Violation['rule'][] = ['column', 'rows'];

/** Violations grouped by rule, column rules first; empty groups are left out. */
export function groupByRule(violations: Violation[]): { rule: Violation['rule']; violations: Violation[] }[] {
  return RULE_ORDER
    .map((rule) => ({ rule, violations: violations.filter((v) => v.rule === rule) }))
    .filter((g) => g.violations.length > 0);
}
