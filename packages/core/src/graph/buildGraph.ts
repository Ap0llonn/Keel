import type { FactsDocument, TypeFact } from '../facts/schema.js';

export interface TypeGraph {
  types: Map<string, TypeFact>;
  /** a → types a depends on (constructor deps ∪ references), known ids only. */
  uses: Map<string, Set<string>>;
  /** interface id → implementing class ids. */
  implementations: Map<string, string[]>;
}

export function buildTypeGraph(facts: FactsDocument): TypeGraph {
  const types = new Map(facts.types.map((t) => [t.id, t]));
  const uses = new Map<string, Set<string>>();
  const implementations = new Map<string, string[]>();
  for (const t of facts.types) {
    const deps = new Set<string>();
    for (const id of [...t.constructorDependencies, ...t.references]) {
      if (id !== t.id && types.has(id)) deps.add(id);
    }
    uses.set(t.id, deps);
    for (const i of t.interfaces) {
      if (!types.has(i)) continue;
      implementations.set(i, [...(implementations.get(i) ?? []), t.id]);
    }
  }
  return { types, uses, implementations };
}
