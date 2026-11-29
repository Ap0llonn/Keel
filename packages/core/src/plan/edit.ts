import type { Conventions } from '../conventions/schema.js';
import type { ArchitectureMap } from '../map/buildMap.js';
import { PlanEditError } from './errors.js';
import { assertSliceNameAvailable } from './sliceName.js';
import { profileOf } from '../profiles/profileOf.js';
import { isIdentifier, type NamedType, type Plan, type PlanComponent, type PlanConnection, type PlannedMethod } from './schema.js';
import { applyPattern, substituteStem } from './words.js';

export interface EditContext { map: ArchitectureMap; conventions: Conventions; otherPlans: Plan[]; now: Date }

const classPatternOf = (conventions: Conventions, kind: string) =>
  conventions.components.find((c) => c.kind === kind)?.naming.classPattern ?? `{Name}${kind}`;

const touch = (plan: Plan, ctx: EditContext, changes: Partial<Plan>): Plan =>
  ({ ...plan, ...changes, updatedAt: ctx.now.toISOString() });

/** Next id with the given prefix, above every numeric suffix already used. */
function nextId(prefix: string, ids: string[]): string {
  let max = 0;
  for (const id of ids) {
    const m = new RegExp(`^${prefix}(\\d+)$`).exec(id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}${max + 1}`;
}

function requireComponent(plan: Plan, id: string): PlanComponent {
  const c = plan.components.find((x) => x.id === id);
  if (!c) throw new PlanEditError(`There is no component "${id}" in this plan.`);
  return c;
}

function requireIdentifier(name: string, what: string, ctx: EditContext): void {
  if (!isIdentifier(name, profileOf(ctx.conventions))) throw new PlanEditError(`"${name}" is not a valid ${what}; use letters, digits and underscores, not starting with a digit.`);
}

function mapComponent(plan: Plan, id: string, f: (c: PlanComponent) => PlanComponent): PlanComponent[] {
  return plan.components.map((c) => (c.id === id ? f(c) : c));
}

function checkNamedTypes(items: NamedType[], what: string, ctx: EditContext): void {
  const seen = new Set<string>();
  for (const it of items) {
    requireIdentifier(it.name, `${what} name`, ctx);
    if (!it.type.trim()) throw new PlanEditError(`The ${what} "${it.name}" needs a type.`);
    if (seen.has(it.name)) throw new PlanEditError(`There are two ${what}s named "${it.name}".`);
    seen.add(it.name);
  }
}

/** An interface resolves to the class implementing it, so plans refer to one node per type. */
export function canonicalTypeId(map: ArchitectureMap, nodeId: string): string {
  const impls = map.edges.filter((e) => e.kind === 'implements' && e.to === nodeId).map((e) => e.from).sort();
  return impls[0] ?? nodeId;
}

export function renameSlice(plan: Plan, slice: string, ctx: EditContext): Plan {
  assertSliceNameAvailable(slice, ctx.map, ctx.otherPlans, profileOf(ctx.conventions));
  const old = plan.slice;
  const rewrite = (n: NamedType): NamedType => ({ ...n, type: substituteStem(n.type, old, slice) });
  const components = plan.components.map((c): PlanComponent => {
    const renamed = c.origin === 'new' && c.name === applyPattern(classPatternOf(ctx.conventions, c.kind), old);
    return {
      ...c,
      name: renamed ? applyPattern(classPatternOf(ctx.conventions, c.kind), slice) : c.name,
      stem: renamed ? slice : c.stem,
      methods: c.methods.map((m) => ({
        ...m, params: m.params.map(rewrite), returnType: substituteStem(m.returnType, old, slice),
      })),
      properties: c.properties.map(rewrite),
    };
  });
  const connections = plan.connections.map((k): PlanConnection => (
    k.payload === null ? k : { ...k, payload: substituteStem(k.payload, old, slice) }
  ));
  const seen = new Set<string>();
  for (const c of components) {
    if (seen.has(c.name)) {
      throw new PlanEditError(`Renaming the slice would give two components the name "${c.name}"; rename one of them first.`);
    }
    seen.add(c.name);
  }
  return touch(plan, ctx, { slice, components, connections });
}

export function addComponent(plan: Plan, kind: string, ctx: EditContext): Plan {
  const convention = ctx.conventions.components.find((c) => c.kind === kind);
  if (!convention) throw new PlanEditError(`"${kind}" is not a component kind in this repo's conventions.`);
  const base = applyPattern(convention.naming.classPattern, plan.slice);
  const taken = new Set(plan.components.map((c) => c.name));
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base}${n}`;
  const component: PlanComponent = {
    id: nextId('c', plan.components.map((c) => c.id)), origin: 'new', kind, name, stem: plan.slice,
    methods: [], properties: [], status: 'planned',
  };
  return touch(plan, ctx, { components: [...plan.components, component] });
}

export function removeComponent(plan: Plan, componentId: string, ctx: EditContext): Plan {
  requireComponent(plan, componentId);
  return touch(plan, ctx, {
    components: plan.components.filter((c) => c.id !== componentId),
    connections: plan.connections.filter((k) => k.from !== componentId && k.to !== componentId),
  });
}

export function renameComponent(plan: Plan, componentId: string, name: string, ctx: EditContext): Plan {
  const target = requireComponent(plan, componentId);
  if (target.origin !== 'new') throw new PlanEditError('An existing component cannot be renamed.');
  requireIdentifier(name, 'component name', ctx);
  if (plan.components.some((c) => c.id !== componentId && c.name === name)) {
    throw new PlanEditError(`A component named "${name}" already exists in this plan.`);
  }
  return touch(plan, ctx, { components: mapComponent(plan, componentId, (c) => ({ ...c, name })) });
}

export function addMethod(plan: Plan, componentId: string, ctx: EditContext): Plan {
  const target = requireComponent(plan, componentId);
  const taken = new Set(target.methods.map((m) => m.name));
  let name = 'NewMethod';
  for (let n = 2; taken.has(name); n++) name = `NewMethod${n}`;
  const method: PlannedMethod = {
    id: nextId('m', plan.components.flatMap((c) => c.methods.map((m) => m.id))),
    name, params: [], returnType: 'void', note: '', status: 'planned',
  };
  return touch(plan, ctx, {
    components: mapComponent(plan, componentId, (c) => ({ ...c, methods: [...c.methods, method] })),
  });
}

function requireMethod(c: PlanComponent, methodId: string): PlannedMethod {
  const m = c.methods.find((x) => x.id === methodId);
  if (!m) throw new PlanEditError(`There is no method "${methodId}" on ${c.name}.`);
  return m;
}

export function updateMethod(
  plan: Plan, componentId: string, methodId: string,
  patch: Partial<Omit<PlannedMethod, 'id' | 'status'>>, ctx: EditContext,
): Plan {
  requireMethod(requireComponent(plan, componentId), methodId);
  if (patch.name !== undefined) requireIdentifier(patch.name, 'method name', ctx);
  if (patch.params !== undefined) checkNamedTypes(patch.params, 'parameter', ctx);
  if (patch.returnType !== undefined && !patch.returnType.trim()) {
    throw new PlanEditError('A method needs a return type; use "void" for none.');
  }
  return touch(plan, ctx, {
    components: mapComponent(plan, componentId, (c) => ({
      ...c, methods: c.methods.map((m) => (m.id === methodId ? { ...m, ...patch } : m)),
    })),
  });
}

export function removeMethod(plan: Plan, componentId: string, methodId: string, ctx: EditContext): Plan {
  requireMethod(requireComponent(plan, componentId), methodId);
  return touch(plan, ctx, {
    components: mapComponent(plan, componentId, (c) => ({ ...c, methods: c.methods.filter((m) => m.id !== methodId) })),
  });
}

export function setProperties(plan: Plan, componentId: string, properties: NamedType[], ctx: EditContext): Plan {
  requireComponent(plan, componentId);
  checkNamedTypes(properties, 'property', ctx);
  return touch(plan, ctx, { components: mapComponent(plan, componentId, (c) => ({ ...c, properties })) });
}

/** A plan component id stays as is; a map node id resolves to its canonical type. */
function resolveEndpoint(plan: Plan, id: string, ctx: EditContext): string {
  if (plan.components.some((c) => c.id === id)) return id;
  if (ctx.map.nodes.some((n) => n.id === id)) return canonicalTypeId(ctx.map, id);
  throw new PlanEditError(`"${id}" is neither a component of this plan nor a type in the map.`);
}

export function connect(plan: Plan, from: string, to: string, payload: string | null, ctx: EditContext): Plan {
  const a = resolveEndpoint(plan, from, ctx);
  const b = resolveEndpoint(plan, to, ctx);
  if (a === b) throw new PlanEditError('A component cannot be connected to itself.');
  if (plan.connections.some((k) => k.from === a && k.to === b)) {
    throw new PlanEditError('These two components are already connected.');
  }
  const id = nextId('k', plan.connections.map((k) => k.id));
  return touch(plan, ctx, { connections: [...plan.connections, { id, from: a, to: b, payload }] });
}

export function setConnectionPayload(plan: Plan, connectionId: string, payload: string | null, ctx: EditContext): Plan {
  if (!plan.connections.some((k) => k.id === connectionId)) {
    throw new PlanEditError(`There is no connection "${connectionId}" in this plan.`);
  }
  const value = payload === null || payload.trim() === '' ? null : payload.trim();
  return touch(plan, ctx, {
    connections: plan.connections.map((k) => (k.id === connectionId ? { ...k, payload: value } : k)),
  });
}

export function disconnect(plan: Plan, connectionId: string, ctx: EditContext): Plan {
  if (!plan.connections.some((k) => k.id === connectionId)) {
    throw new PlanEditError(`There is no connection "${connectionId}" in this plan.`);
  }
  return touch(plan, ctx, { connections: plan.connections.filter((k) => k.id !== connectionId) });
}

export function planMethodOnExisting(plan: Plan, nodeId: string, ctx: EditContext): Plan {
  const node = ctx.map.nodes.find((n) => n.id === nodeId);
  if (!node) throw new PlanEditError(`"${nodeId}" is not a type in the map.`);
  const canonical = canonicalTypeId(ctx.map, nodeId);
  let withComponent = plan;
  let existing = plan.components.find((c) => c.origin === 'existing' && c.name === canonical);
  if (!existing) {
    const kind = ctx.map.nodes.find((n) => n.id === canonical)?.kind ?? node.kind ?? '';
    existing = {
      id: nextId('c', plan.components.map((c) => c.id)), origin: 'existing', kind, name: canonical, stem: null,
      methods: [], properties: [], status: 'planned',
    };
    withComponent = { ...plan, components: [...plan.components, existing] };
  }
  return addMethod(withComponent, existing.id, ctx);
}
