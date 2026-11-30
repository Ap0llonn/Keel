import type { FactsDocument, MethodFact } from '../facts/schema.js';

/** An HTTP endpoint the map lists: the route and the controller method that serves it. */
export interface MapEndpoint {
  id: string;
  httpMethod: string;
  route: string;
  typeId: string;
  method: string;
  signature: string;
}

const ordinal = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The overload serving an endpoint declared at `line`: the one whose body starts first at or after it. */
function pickSignature(methods: MethodFact[], line: number): string {
  const after = methods
    .map((m) => ({ m, start: m.flow?.spans[0]?.startLine }))
    .filter((x): x is { m: MethodFact; start: number } => x.start !== undefined && x.start >= line)
    .sort((a, b) => a.start - b.start);
  if (after[0]) return after[0].m.signature;
  if (methods.length === 1) return methods[0]!.signature;
  return methods.map((m) => m.signature).sort(ordinal)[0]!;
}

/** The endpoints whose controller is a map node, sorted by route, HTTP method, type id, then signature, with unique ids. */
export function mapEndpoints(facts: FactsDocument, nodeIds: Set<string>): MapEndpoint[] {
  const types = new Map(facts.types.map((t) => [t.id, t]));
  const found: Omit<MapEndpoint, 'id'>[] = [];
  for (const e of facts.endpoints) {
    if (e.typeId === null || e.method === null || !nodeIds.has(e.typeId)) continue;
    const candidates = types.get(e.typeId)?.methods.filter((m) => m.name === e.method) ?? [];
    if (candidates.length === 0) continue;
    found.push({
      httpMethod: e.httpMethod, route: e.route, typeId: e.typeId, method: e.method,
      signature: pickSignature(candidates, e.line),
    });
  }
  found.sort((a, b) => ordinal(a.route, b.route) || ordinal(a.httpMethod, b.httpMethod)
    || ordinal(a.typeId, b.typeId) || ordinal(a.signature, b.signature));
  const count = new Map<string, number>();
  return found.map((e) => {
    const base = `${e.httpMethod} ${e.route}`;
    const n = (count.get(base) ?? 0) + 1;
    count.set(base, n);
    return { id: n === 1 ? base : `${base} (${n})`, ...e };
  });
}
