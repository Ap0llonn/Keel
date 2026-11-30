import type { FactsDocument } from '../facts/schema.js';
import type { Cluster } from '../clustering/cluster.js';
import { MODEL_KIND } from '../clustering/cluster.js';
import type { Layer } from '../layers/orderLayers.js';
import { CSHARP_PROFILE, type Profile } from '../profiles/schema.js';
import { isPluralStem, normalizeStem, splitSuffix, splitWords } from '../naming.js';

export interface DetectedSlice {
  /** PascalCase singular stem, e.g. "User". */
  name: string;
  /** `actionNamed`: types named after an action on the entity (`CancelOrderHandler`), not the entity itself. */
  components: { kind: string; typeIds: string[]; actionNamed?: true }[];
}

export interface SliceTemplateStep {
  kind: string;
  paired: boolean;
}

export interface SliceTemplate {
  steps: SliceTemplateStep[];
}

/** Stem of a clustered type: suffix-split stem, or whole name for Model members. */
export function stemOf(name: string, isInterface: boolean, kind: string, profile: Profile = CSHARP_PROFILE): string {
  if (kind === MODEL_KIND) return name;
  return splitSuffix(name, isInterface, profile)?.stem ?? name;
}

export function detectSlices(
  facts: FactsDocument,
  clusters: Cluster[],
  layers: Layer[],
  profile: Profile = CSHARP_PROFILE,
): DetectedSlice[] {
  const types = new Map(facts.types.map((t) => [t.id, t]));
  const roleOf = new Map(layers.map((l) => [l.kind, l.role]));

  const groups = new Map<string, { stems: string[]; byKind: Map<string, string[]> }>();
  for (const c of clusters) {
    for (const id of c.memberIds) {
      const t = types.get(id);
      if (!t) continue;
      const stem = stemOf(t.name, t.kind === 'interface', c.kind, profile);
      const key = normalizeStem(stem);
      const g = groups.get(key) ?? { stems: [] as string[], byKind: new Map<string, string[]>() };
      g.stems.push(stem);
      g.byKind.set(c.kind, [...(g.byKind.get(c.kind) ?? []), id]);
      groups.set(key, g);
    }
  }

  const slices = new Map<string, DetectedSlice>();
  const rest: [string, { stems: string[]; byKind: Map<string, string[]> }][] = [];
  for (const [key, g] of groups) {
    const nonModelKinds = [...g.byKind.keys()].filter((k) => roleOf.get(k) !== 'model');
    if (nonModelKinds.length < 2) {
      rest.push([key, g]);
      continue;
    }
    const singular = g.stems.find((s) => !isPluralStem(s));
    const name = singular ?? key.charAt(0).toUpperCase() + key.slice(1);
    slices.set(key, {
      name,
      components: [...g.byKind].map(([kind, typeIds]) => ({ kind, typeIds: [...typeIds].sort() })),
    });
  }

  // Types named after an action on an entity (`CancelOrder` + Handler) join that entity's slice.
  for (const [, g] of rest) {
    const slice = slices.get(entityKey(g.stems[0]!, slices, profile) ?? '');
    if (!slice) continue;
    for (const [kind, typeIds] of g.byKind) {
      const existing = slice.components.find((c) => c.kind === kind && c.actionNamed);
      if (existing) existing.typeIds = [...existing.typeIds, ...typeIds].sort();
      else slice.components.push({ kind, typeIds: [...typeIds].sort(), actionNamed: true });
    }
  }
  return [...slices.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The slice key an action stem refers to: its longest trailing word run that is a slice
 * (`CancelOrder` → `order`), else its longest leading run (`OrderCancel` → `order`).
 */
function entityKey(stem: string, slices: Map<string, unknown>, profile: Profile): string | null {
  const words = splitWords(stem, profile);
  const join = (ws: string[]) => normalizeStem(ws.join(profile.naming.wordStyle === 'snake' ? '_' : ''));
  for (let i = 1; i < words.length; i++) {
    const key = join(words.slice(i));
    if (slices.has(key)) return key;
  }
  for (let i = words.length - 1; i >= 1; i--) {
    const key = join(words.slice(0, i));
    if (slices.has(key)) return key;
  }
  return null;
}

export function deriveSliceTemplate(
  slices: DetectedSlice[],
  clusters: Cluster[],
  layers: Layer[],
): SliceTemplate | null {
  if (slices.length === 0) return null;
  const interfaces = new Set(clusters.flatMap((c) => c.interfaceIds));
  const steps: SliceTemplateStep[] = [];
  for (const layer of layers) {
    const comps = slices
      .map((s) => s.components.find((c) => c.kind === layer.kind && !c.actionNamed))
      .filter((c): c is NonNullable<typeof c> => c !== undefined);
    if (comps.length * 2 < slices.length) continue;
    const pairedCount = comps.filter(
      (c) => c.typeIds.some((id) => interfaces.has(id)) && c.typeIds.some((id) => !interfaces.has(id)),
    ).length;
    steps.push({ kind: layer.kind, paired: pairedCount * 2 > slices.length });
  }
  return { steps };
}
