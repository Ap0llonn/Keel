import type { Conventions } from '../conventions/schema.js';
import type { ArchitectureMap } from '../map/buildMap.js';
import { formatSignature } from '../profiles/schema.js';
import { profileOf } from '../profiles/profileOf.js';
import { sliceSlug, type NamedType, type Plan, type PlanComponent, type PlanStatus, type PlannedMethod } from './schema.js';
import { DEFAULT_STYLE_ID } from '../styles/schema.js';
import type { Violation } from '../styles/rules.js';
import { planRow } from './mergeIntoMap.js';
import { statusCounts } from './status.js';
import { deriveTargets, type Targets } from './targets.js';

export interface ComponentDetails {
  id: string;
  origin: 'new' | 'existing';
  kind: string;
  name: string;
  status: PlanStatus;
  targets: (Targets & { project: string; interfaceProject: string | null; exists: boolean; interfaceExists: boolean }) | null;
  convention: {
    role: string; baseType: string | null; attributes: string[]; constructorInjection: boolean;
    lifetime: string | null; asyncMethods: boolean; examples: string[];
  } | null;
  registration: { file: string; line: string } | null;
  existing: { nodeId: string; name: string; file: string | null; missing: boolean } | null;
  placeable: boolean;
  methods: (PlannedMethod & { signature: string })[];
  properties: NamedType[];
}

export interface PlanDetails {
  slug: string;
  slice: string;
  language: string;
  solutionPath: string;
  updatedAt: string;
  counts: Record<PlanStatus, number>;
  components: ComponentDetails[];
  connections: { from: string; to: string; payload: string | null }[];
  warnings: string[];
  /** Id of the architecture style the plan is made in. */
  style: string;
  /** Map violations touching the plan's row. */
  violations: Violation[];
}

const lastSegment = (id: string) => id.slice(id.lastIndexOf('.') + 1);

/** Every file a plan would create (classes and interfaces), for an adapter to check against the disk. */
export function targetFiles(plan: Plan, conventions: Conventions): string[] {
  const files: string[] = [];
  for (const c of plan.components) {
    const t = deriveTargets(c, conventions);
    if (!t) continue;
    files.push(t.file);
    if (t.interfaceFile) files.push(t.interfaceFile);
  }
  return files;
}

/** The structured plan view an agent reads: targets, conventions, registration lines and status. */
export function planDetails(
  plan: Plan, conventions: Conventions, map: ArchitectureMap | null, existingFiles: ReadonlySet<string>,
): PlanDetails {
  const profile = profileOf(conventions);
  const warnings: string[] = [];
  const nodes = new Map((map?.nodes ?? []).map((n) => [n.id, n]));
  if (map === null && plan.components.some((c) => c.origin === 'existing')) {
    warnings.push('No architecture map is available, so existing components cannot be checked; run `keel analyze` first.');
  }
  const names = new Map<string, string>();

  const components = plan.components.map((c: PlanComponent): ComponentDetails => {
    const conv = conventions.components.find((k) => k.kind === c.kind) ?? null;
    const convention = conv && {
      role: conv.role,
      baseType: conv.shape.baseType,
      attributes: conv.shape.attributes,
      constructorInjection: conv.shape.constructorInjection,
      lifetime: conv.shape.lifetime,
      asyncMethods: conv.shape.asyncMethods,
      examples: conv.examples,
    };
    const base = {
      id: c.id, origin: c.origin, kind: c.kind, name: c.name, status: c.status, convention,
      methods: c.methods.map((m) => ({ ...m, signature: formatSignature(m, profile) })),
      properties: c.properties,
    };

    if (c.origin === 'existing') {
      const node = nodes.get(c.name);
      const name = node?.name ?? lastSegment(c.name);
      names.set(c.id, name);
      const missing = map !== null && !node;
      if (missing) warnings.push(`${name} (${c.name}) is no longer in the architecture map; it may have been renamed or removed.`);
      return {
        ...base, targets: null, registration: null,
        existing: { nodeId: c.name, name, file: node?.file ?? null, missing },
        placeable: !missing,
      };
    }

    names.set(c.id, c.name);
    const t = deriveTargets(c, conventions);
    if (!t || !conv) {
      warnings.push(`${c.name}: no convention for kind "${c.kind}", so its location is unknown.`);
      return { ...base, targets: null, registration: null, existing: null, placeable: false };
    }
    let registration: ComponentDetails['registration'] = null;
    if (conv.registration && conv.shape.lifetime) {
      const template = t.interfaceName
        ? profile.templates.registration.withInterface
        : profile.templates.registration.classOnly;
      const line = template
        .split('{Lifetime}').join(conv.shape.lifetime)
        .split('{Interface}').join(t.interfaceName ?? '')
        .split('{Class}').join(t.className);
      registration = { file: conv.registration.file, line };
    }
    return {
      ...base,
      targets: {
        ...t, project: conv.placement.project,
        interfaceProject: t.interfaceName ? (conv.interfacePlacement ?? conv.placement).project : null,
        exists: existingFiles.has(t.file),
        interfaceExists: t.interfaceFile !== null && existingFiles.has(t.interfaceFile),
      },
      registration, existing: null, placeable: true,
    };
  });

  return {
    slug: sliceSlug(plan.slice),
    slice: plan.slice,
    language: conventions.language ?? profile.language,
    solutionPath: conventions.solutionPath,
    updatedAt: plan.updatedAt,
    counts: statusCounts(plan),
    components,
    connections: plan.connections.map((k) => ({
      from: names.get(k.from) ?? k.from, to: names.get(k.to) ?? k.to, payload: k.payload,
    })),
    warnings,
    style: map?.style.id ?? DEFAULT_STYLE_ID,
    violations: violationsOf(plan, map),
  };
}

function violationsOf(plan: Plan, map: ArchitectureMap | null): Violation[] {
  if (!map) return [];
  const row = planRow(map, plan.slice);
  const inRow = new Set(map.nodes.filter((n) => n.row === row).map((n) => n.id));
  return map.violations.filter((v) => inRow.has(v.from) || inRow.has(v.to));
}
