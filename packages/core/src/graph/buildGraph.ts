import type { FactsDocument, TypeFact } from '../facts/schema.js';
import { CSHARP_PROFILE, type Profile } from '../profiles/schema.js';

export interface TypeGraph {
  types: Map<string, TypeFact>;
  /** a → types a depends on (constructor deps ∪ references), known ids only. */
  uses: Map<string, Set<string>>;
  /** interface id → implementing class ids. */
  implementations: Map<string, string[]>;
  /**
   * sender → handlers it reaches through a message bus (e.g. MediatR): the sender uses a message
   * type, and the handler implements one of the profile's handler interfaces for that message.
   * Kept apart from `uses`: no type references the handler.
   */
  dispatches: Map<string, Set<string>>;
}

export function buildTypeGraph(facts: FactsDocument, profile: Profile = CSHARP_PROFILE): TypeGraph {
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
  return { types, uses, implementations, dispatches: dispatchesOf(facts, uses, profile) };
}

function dispatchesOf(facts: FactsDocument, uses: Map<string, Set<string>>, profile: Profile): Map<string, Set<string>> {
  const dispatches = new Map<string, Set<string>>();
  const d = profile.detection.dispatch;
  if (!d || d.handlerInterfaces.length === 0) return dispatches;
  const handlerIfaces = new Set(d.handlerInterfaces);
  const messageIfaces = new Set(d.messageInterfaces);
  const isMessage = new Set(facts.types.filter((t) => t.interfaces.some((i) => messageIfaces.has(i))).map((t) => t.id));

  // message → handlers
  const handlersOf = new Map<string, string[]>();
  for (const t of facts.types) {
    if (!t.interfaces.some((i) => handlerIfaces.has(i))) continue;
    for (const msg of uses.get(t.id) ?? []) {
      if (isMessage.has(msg)) handlersOf.set(msg, [...(handlersOf.get(msg) ?? []), t.id]);
    }
  }
  for (const [sender, deps] of uses) {
    for (const msg of deps) {
      for (const handler of handlersOf.get(msg) ?? []) {
        if (handler === sender || (handlersOf.get(msg) ?? []).includes(sender)) continue;
        dispatches.set(sender, new Set([...(dispatches.get(sender) ?? []), handler]));
      }
    }
  }
  return dispatches;
}
