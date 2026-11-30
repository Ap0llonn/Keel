import type { FactsDocument, Flow } from '../facts/schema.js';

export interface TypeFlows {
  typeId: string;
  constructorFlow: Flow | null;
  methods: { signature: string; name: string; flow: Flow | null }[];
}

/** The flows of one type's constructor and methods, in facts order; null when the type is not in the facts. */
export function typeFlows(facts: FactsDocument, typeId: string): TypeFlows | null {
  const t = facts.types.find((x) => x.id === typeId);
  if (!t) return null;
  return {
    typeId,
    constructorFlow: t.constructorFlow,
    methods: t.methods.map((m) => ({ signature: m.signature, name: m.name, flow: m.flow })),
  };
}
