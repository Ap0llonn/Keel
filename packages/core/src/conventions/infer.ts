import type { FactsDocument, Lifetime, TypeFact } from '../facts/schema.js';
import { clusterTypes, type Cluster } from '../clustering/cluster.js';
import { MODEL_KIND } from '../clustering/cluster.js';
import { buildTypeGraph } from '../graph/buildGraph.js';
import { orderLayers, type Layer } from '../layers/orderLayers.js';
import { isPluralStem, normalizeStem } from '../naming.js';
import { deriveSliceTemplate, detectSlices, stemOf } from '../slices/detectSlices.js';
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

function dirname(file: string): string {
  const i = file.lastIndexOf('/');
  return i < 0 ? '' : file.slice(0, i);
}

function placementOf(members: TypeFact[], kind: string): Placement {
  const stems = members.map((t) => stemOf(t.name, t.kind === 'interface', kind));
  return {
    project: mode(members.map((t) => t.project)) ?? '',
    folderPattern: mode(members.map((t, i) => templatize(dirname(t.file).split('/'), stems[i]!).join('/'))) ?? '',
    namespacePattern: mode(members.map((t, i) => templatize(t.namespace.split('.'), stems[i]!).join('.'))) ?? '',
  };
}

function conventionFor(
  cluster: Cluster,
  layer: Layer | undefined,
  types: Map<string, TypeFact>,
  facts: FactsDocument,
): ComponentConvention {
  const ids = cluster.implementationIds.length > 0 ? cluster.implementationIds : cluster.interfaceIds;
  const members = ids.map((id) => types.get(id)!).filter(Boolean);
  const stems = members.map((t) => stemOf(t.name, t.kind === 'interface', cluster.kind));

  const plural = majority(stems.map(isPluralStem));
  const token = plural ? '{Names}' : '{Name}';
  const suffix = cluster.kind === MODEL_KIND ? '' : cluster.kind;
  const classPattern = `${token}${suffix}`;
  const interfacePattern = cluster.interfaceIds.length > 0 ? `I${token}${suffix}` : null;

  const interfaces = cluster.interfaceIds.map((id) => types.get(id)!).filter(Boolean);
  const placement = placementOf(members, cluster.kind);

  const baseType = mode(members.map((t) => t.baseType), (v) => v ?? '') ?? null;
  const attributes = members.length
    ? members[0]!.attributes.filter((a) => members.every((t) => t.attributes.includes(a)))
    : [];
  const memberIds = new Set(ids);
  const regs = facts.registrations.filter((r) => memberIds.has(r.implementation));
  const lifetime = (mode(regs.map((r) => r.lifetime)) as Lifetime | undefined) ?? null;
  const publicMethods = members.flatMap((t) => t.methods.filter((mm) => mm.accessibility === 'public'));

  const regFile = mode(regs.map((r) => r.file));
  const registration =
    regFile && lifetime
      ? {
          file: regFile,
          callPattern: interfacePattern
            ? `Add${lifetime}<${interfacePattern}, ${classPattern}>()`
            : `Add${lifetime}<${classPattern}>()`,
        }
      : null;

  return {
    kind: cluster.kind,
    role: layer?.role ?? 'other',
    source: 'detected',
    naming: { classPattern, interfacePattern, filePattern: `${classPattern}.cs` },
    placement,
    interfacePlacement: interfaces.length > 0 && cluster.implementationIds.length > 0 ? placementOf(interfaces, cluster.kind) : null,
    shape: {
      baseType,
      attributes,
      constructorInjection: majority(members.map((t) => t.constructorDependencies.length > 0)),
      lifetime,
      asyncMethods: majority(publicMethods.map((mm) => mm.isAsync)),
    },
    registration,
    examples: members.map((t) => t.file).sort().slice(0, 3),
  };
}

export function inferConventions(facts: FactsDocument, now: Date): Conventions {
  const types = new Map(facts.types.map((t) => [t.id, t]));
  const clusters = clusterTypes(facts);
  const layers = orderLayers(facts, buildTypeGraph(facts), clusters);
  const slices = detectSlices(facts, clusters, layers);
  const template = deriveSliceTemplate(slices, clusters, layers);
  const layerOf = new Map(layers.map((l) => [l.kind, l]));
  const order = new Map(layers.map((l, i) => [l.kind, i]));

  return {
    schemaVersion: 1,
    generatedAt: now.toISOString(),
    solutionPath: facts.solutionPath,
    layers,
    components: clusters
      .map((c) => conventionFor(c, layerOf.get(c.kind), types, facts))
      .sort((a, b) => (order.get(a.kind) ?? 0) - (order.get(b.kind) ?? 0)),
    sliceTemplate: template ? { ...template, source: 'detected' } : null,
  };
}
