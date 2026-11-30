import type { FactsDocument, Lifetime, TypeFact } from '../facts/schema.js';
import { clusterTypes, type Cluster } from '../clustering/cluster.js';
import { MODEL_KIND } from '../clustering/cluster.js';
import { buildTypeGraph } from '../graph/buildGraph.js';
import { orderLayers, type Layer } from '../layers/orderLayers.js';
import { resolveProfile, type ResolvedProfile } from '../profiles/resolve.js';
import { CSHARP_PROFILE, type Profile } from '../profiles/schema.js';
import { isPluralStem, normalizeStem } from '../naming.js';
import { deriveSliceTemplate, detectSlices, stemOf } from '../slices/detectSlices.js';
import { detectStyle } from '../styles/detect.js';
import type { ComponentConvention, Conventions, Placement } from './schema.js';

/** Most common value; ties → alphabetically first (by key). */
function mode<T>(values: T[], key: (v: T) => string = String): T | undefined {
  const counts = new Map<string, { v: T; n: number }>();
  for (const v of values) {
    const k = key(v);
    const e = counts.get(k);
    if (e) e.n++;
    else counts.set(k, { v, n: 1 });
  }
  return [...counts.entries()]
    .sort(([ka, a], [kb, b]) => b.n - a.n || ka.localeCompare(kb))
    .map(([, e]) => e.v)[0];
}

const majority = (flags: boolean[]) => flags.length > 0 && flags.filter(Boolean).length * 2 > flags.length;

function templatize(parts: string[], stem: string): string[] {
  const target = normalizeStem(stem);
  return parts.map((p) => (normalizeStem(p) === target ? (isPluralStem(p) ? '{Names}' : '{Name}') : p));
}

/** Replace `{Key}` placeholders in a profile template. */
function fill(template: string, values: Record<string, string>): string {
  return Object.entries(values).reduce((s, [k, v]) => s.split(`{${k}}`).join(v), template);
}

function dirname(file: string): string {
  const i = file.lastIndexOf('/');
  return i < 0 ? '' : file.slice(0, i);
}

/** typeId → the slice (entity) it belongs to; templating folders on it handles action-named types. */
type EntityOf = Map<string, string>;

function stemsOf(members: TypeFact[], kind: string, profile: Profile, entityOf: EntityOf): string[] {
  return members.map((t) => entityOf.get(t.id) ?? stemOf(t.name, t.kind === 'interface', kind, profile));
}

function folderPatterns(members: TypeFact[], kind: string, profile: Profile, entityOf: EntityOf): string[] {
  const stems = stemsOf(members, kind, profile, entityOf);
  return members.map((t, i) => templatize(dirname(t.file).split('/'), stems[i]!).join('/'));
}

function placementOf(members: TypeFact[], kind: string, profile: Profile, entityOf: EntityOf): Placement {
  const stems = stemsOf(members, kind, profile, entityOf);
  return {
    project: mode(members.map((t) => t.project)) ?? '',
    folderPattern: mode(folderPatterns(members, kind, profile, entityOf)) ?? '',
    namespacePattern: mode(members.map((t, i) => templatize(t.namespace.split('.'), stems[i]!).join('.'))) ?? '',
  };
}

/** Up to three member files to imitate, taken from where the convention places new files when any live there. */
function examplesOf(members: TypeFact[], placement: Placement, kind: string, profile: Profile, entityOf: EntityOf): string[] {
  const folders = folderPatterns(members, kind, profile, entityOf);
  const typical = members.filter((_, i) => folders[i] === placement.folderPattern);
  return (typical.length ? typical : members).map((t) => t.file).sort().slice(0, 3);
}

function conventionFor(
  cluster: Cluster,
  layer: Layer | undefined,
  types: Map<string, TypeFact>,
  facts: FactsDocument,
  profile: Profile,
  entityOf: EntityOf,
): ComponentConvention {
  const ids = cluster.implementationIds.length > 0 ? cluster.implementationIds : cluster.interfaceIds;
  const members = ids.map((id) => types.get(id)!).filter(Boolean);
  const stems = members.map((t) => stemOf(t.name, t.kind === 'interface', cluster.kind, profile));

  const plural = majority(stems.map(isPluralStem));
  const token = plural ? '{Names}' : '{Name}';
  const suffix = cluster.kind === MODEL_KIND ? '' : cluster.kind;
  const classPattern = `${token}${suffix}`;
  const interfacePattern =
    cluster.interfaceIds.length > 0 && profile.templates.interface !== null
      ? fill(profile.templates.interface, { Name: `${token}${suffix}` })
      : null;

  const interfaces = cluster.interfaceIds.map((id) => types.get(id)!).filter(Boolean);
  const placement = placementOf(members, cluster.kind, profile, entityOf);

  const baseType = mode(members.map((t) => t.baseType), (v) => v ?? '') ?? null;
  const attributes = members.length
    ? members[0]!.attributes.filter((a) => members.every((t) => t.attributes.includes(a)))
    : [];
  const memberIds = new Set(ids);
  const regs = facts.registrations.filter((r) => memberIds.has(r.implementation));
  const lifetime = (mode(regs.map((r) => r.lifetime)) as Lifetime | undefined) ?? null;
  const publicMethods = members.flatMap((t) => t.methods.filter((mm) => mm.accessibility === 'public'));

  const regFile = mode(regs.map((r) => r.file));
  // Most members registered: one registered type (a DbContext among the models) is not a convention.
  const registered = majority(members.map((t) => regs.some((r) => r.implementation === t.id)));
  const registration =
    regFile && lifetime && registered
      ? {
          file: regFile,
          callPattern: interfacePattern
            ? fill(profile.templates.registration.withInterface, {
                Lifetime: lifetime,
                Interface: interfacePattern,
                Class: classPattern,
              })
            : fill(profile.templates.registration.classOnly, { Lifetime: lifetime, Class: classPattern }),
        }
      : null;

  return {
    kind: cluster.kind,
    role: layer?.role ?? 'other',
    source: 'detected',
    naming: { classPattern, interfacePattern, filePattern: fill(profile.templates.file, { Name: classPattern }) },
    placement,
    interfacePlacement: interfaces.length > 0 && cluster.implementationIds.length > 0 ? placementOf(interfaces, cluster.kind, profile, entityOf) : null,
    shape: {
      baseType,
      attributes,
      constructorInjection: majority(members.map((t) => t.constructorDependencies.length > 0)),
      lifetime,
      asyncMethods: majority(publicMethods.map((mm) => mm.isAsync)),
    },
    registration,
    examples: examplesOf(members, placement, cluster.kind, profile, entityOf),
  };
}

export function inferConventions(
  facts: FactsDocument,
  now: Date,
  resolved: ResolvedProfile = resolveProfile(facts.language, []),
): Conventions {
  const profile = resolved.value ?? CSHARP_PROFILE;
  const types = new Map(facts.types.map((t) => [t.id, t]));
  const clusters = clusterTypes(facts, profile);
  const layers = orderLayers(facts, buildTypeGraph(facts, profile), clusters, profile);
  const slices = detectSlices(facts, clusters, layers, profile);
  const entityOf: EntityOf = new Map(slices.flatMap((s) => s.components.flatMap((c) => c.typeIds.map((id) => [id, s.name] as const))));
  const template = deriveSliceTemplate(slices, clusters, layers);
  const layerOf = new Map(layers.map((l) => [l.kind, l]));
  const order = new Map(layers.map((l, i) => [l.kind, i]));

  return {
    schemaVersion: 1,
    generatedAt: now.toISOString(),
    solutionPath: facts.solutionPath,
    language: facts.language,
    profile: resolved,
    architecture: { style: detectStyle(facts), source: 'detected' },
    layers,
    components: clusters
      .map((c) => conventionFor(c, layerOf.get(c.kind), types, facts, profile, entityOf))
      .sort((a, b) => (order.get(a.kind) ?? 0) - (order.get(b.kind) ?? 0)),
    sliceTemplate: template ? { ...template, source: 'detected' } : null,
  };
}
