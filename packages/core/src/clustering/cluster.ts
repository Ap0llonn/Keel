import type { FactsDocument, TypeFact } from '../facts/schema.js';
import { CSHARP_PROFILE, type Profile } from '../profiles/schema.js';
import { normalizeStem, splitSuffix } from '../naming.js';

export interface Cluster {
  kind: string;
  memberIds: string[];
  interfaceIds: string[];
  implementationIds: string[];
}

export const MODEL_KIND = 'Model';

function isModelShape(t: TypeFact): boolean {
  return (t.kind === 'class' || t.kind === 'record') && t.methods.length === 0 && t.properties.length > 0;
}

export function clusterTypes(facts: FactsDocument, profile: Profile = CSHARP_PROFILE): Cluster[] {
  const bySuffix = new Map<string, { type: TypeFact; stem: string }[]>();
  for (const t of facts.types) {
    const split = splitSuffix(t.name, t.kind === 'interface', profile);
    if (!split) continue;
    bySuffix.set(split.suffix, [...(bySuffix.get(split.suffix) ?? []), { type: t, stem: split.stem }]);
  }

  const clusters: Cluster[] = [];
  const assigned = new Set<string>();
  for (const [suffix, entries] of bySuffix) {
    const stems = new Set(entries.map((e) => normalizeStem(e.stem)));
    if (stems.size < 2) continue;
    const members = entries.map((e) => e.type);
    members.forEach((m) => assigned.add(m.id));
    clusters.push(toCluster(suffix, members));
  }

  const models = facts.types.filter((t) => !assigned.has(t.id) && isModelShape(t));
  if (models.length > 0) clusters.push(toCluster(MODEL_KIND, models));

  return clusters.sort((a, b) => a.kind.localeCompare(b.kind));
}

function toCluster(kind: string, members: TypeFact[]): Cluster {
  return {
    kind,
    memberIds: members.map((m) => m.id),
    interfaceIds: members.filter((m) => m.kind === 'interface').map((m) => m.id),
    implementationIds: members.filter((m) => m.kind !== 'interface').map((m) => m.id),
  };
}
