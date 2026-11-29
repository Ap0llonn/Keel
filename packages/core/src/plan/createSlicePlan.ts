import type { Conventions } from '../conventions/schema.js';
import type { ArchitectureMap } from '../map/buildMap.js';
import { PlanEditError } from './errors.js';
import { inferOperationNaming, type CrudOp, type OperationSignature } from './operations.js';
import { isIdentifier, PLAN_SCHEMA_VERSION, type NamedType, type Plan, type PlanComponent } from './schema.js';
import { pluralize, substituteStem } from './words.js';

const OP_VERB: Record<CrudOp, string> = {
  get: 'Get', list: 'List', create: 'Create', update: 'Update', delete: 'Delete',
};

const tokens = (text: string): string[] => text.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? [];

function className(pattern: string, slice: string): string {
  return pattern.replace('{Names}', pluralize(slice)).replace('{Name}', slice);
}

export function createSlicePlan(
  input: { slice: string; ops: CrudOp[]; now: Date },
  map: ArchitectureMap,
  conventions: Conventions,
  existingPlans: Plan[],
): Plan {
  const { slice, ops } = input;
  if (!isIdentifier(slice) || !/[A-Za-z0-9]/.test(slice)) {
    throw new PlanEditError(`"${slice}" is not a valid slice name; use letters, digits and underscores, not starting with a digit.`);
  }
  const lower = slice.toLowerCase();
  if (map.rows.some((r) => r.name.toLowerCase() === lower)) {
    throw new PlanEditError(`A slice named "${slice}" already exists in the map.`);
  }
  if (existingPlans.some((p) => p.slice.toLowerCase() === lower)) {
    throw new PlanEditError(`A plan for "${slice}" already exists.`);
  }

  const iso = input.now.toISOString();
  const plan: Plan = {
    schemaVersion: PLAN_SCHEMA_VERSION, slice, createdAt: iso, updatedAt: iso, components: [], connections: [],
  };
  const steps = conventions.sliceTemplate?.steps ?? [];
  if (steps.length === 0) return plan;

  const naming = inferOperationNaming(map, conventions);
  const roleOf = (kind: string) => conventions.layers.find((l) => l.kind === kind)?.role;
  const conventionOf = (kind: string) => conventions.components.find((c) => c.kind === kind);
  const patternOf = (kind: string) => conventionOf(kind)?.naming.classPattern ?? `{Name}${kind}`;
  const isModel = (kind: string) => roleOf(kind) === 'model';

  const modelKinds = steps.map((s) => s.kind).filter(isModel);
  const dataModelKind = modelKinds.find((k) => patternOf(k) === '{Name}');
  const otherModelKind = modelKinds.find((k) => patternOf(k) !== '{Name}');
  const modelNameToKind = new Map<string, string>();
  for (const n of map.nodes) if (n.kind && isModel(n.kind)) modelNameToKind.set(n.name, n.kind);

  /** The model kind a non-model kind's methods work with, and whether the kind has no methods at all. */
  function modelKindFor(kind: string, methodReturnTypes: string[]): string | undefined {
    const counts = new Map<string, number>();
    for (const rt of methodReturnTypes) {
      for (const t of tokens(rt)) {
        const k = modelNameToKind.get(t);
        if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
      }
    }
    const best = [...counts.entries()].sort(
      (a, b) => b[1] - a[1] || modelKinds.indexOf(a[0]) - modelKinds.indexOf(b[0]),
    )[0];
    if (best) return best[0];
    return roleOf(kind) === 'data-access' ? dataModelKind ?? otherModelKind : otherModelKind ?? dataModelKind;
  }

  function fallback(kind: string, op: CrudOp): OperationSignature {
    const existing = map.nodes.filter((n) => n.kind === kind).flatMap((n) => n.methods);
    const isAsync = existing.length > 0
      ? existing.filter((x) => x.name.endsWith('Async')).length * 2 > existing.length
      : conventionOf(kind)?.shape.asyncMethods ?? false;
    const name = `${OP_VERB[op]}${isAsync ? 'Async' : ''}`;

    const returnTypes = existing.map((x) => x.returnType);
    const sameReturn = returnTypes.length > 0 && returnTypes.every((r) => r === returnTypes[0])
      && !tokens(returnTypes[0]!).some((t) => modelNameToKind.has(t));

    const modelKind = modelKindFor(kind, returnTypes);
    const model = modelKind ? className(patternOf(modelKind), slice) : slice;
    const idParam: NamedType = { name: 'id', type: 'int' };
    const bodyParam: NamedType = { name: patternOf(modelKind ?? '') === '{Name}' ? 'entity' : 'dto', type: model };
    const spec: Record<CrudOp, { params: NamedType[]; ret: string }> = {
      get: { params: [idParam], ret: `${model}?` },
      list: { params: [], ret: `IReadOnlyList<${model}>` },
      create: { params: [bodyParam], ret: model },
      update: { params: [idParam, bodyParam], ret: 'void' },
      delete: { params: [idParam], ret: 'void' },
    };
    const { params, ret } = spec[op];
    const wrapped = isAsync ? (ret === 'void' ? 'Task' : `Task<${ret}>`) : ret;
    return { name, params, returnType: sameReturn ? returnTypes[0]! : wrapped };
  }

  const seq = { c: 0, m: 0, k: 0 };
  const newComponents: PlanComponent[] = steps.map((step) => {
    const methods = isModel(step.kind) ? [] : ops.map((op) => {
      const example = naming[step.kind]?.[op];
      const s: OperationSignature = example
        ? {
          name: substituteStem(example.name, example.sourceStem, slice),
          params: example.params.map((p) => ({ name: p.name, type: substituteStem(p.type, example.sourceStem, slice) })),
          returnType: substituteStem(example.returnType, example.sourceStem, slice),
        }
        : fallback(step.kind, op);
      return { id: `m${++seq.m}`, ...s, note: '', status: 'planned' as const };
    });
    let properties: NamedType[] = [];
    if (isModel(step.kind)) {
      const source = map.nodes.filter((n) => n.kind === step.kind).sort((a, b) => a.name.localeCompare(b.name))[0];
      properties = source
        ? source.properties.map((p) => ({ name: p.name, type: substituteStem(p.type, source.row, slice) }))
        : [{ name: 'Id', type: 'int' }, { name: 'Name', type: 'string' }];
    }
    return {
      id: `c${++seq.c}`, origin: 'new', kind: step.kind, name: className(patternOf(step.kind), slice),
      stem: slice, methods, properties, status: 'planned',
    };
  });
  plan.components = newComponents;

  const connect = (from: string, to: string) =>
    plan.connections.push({ id: `k${++seq.k}`, from, to, payload: null });
  const chain = newComponents.filter((c) => !isModel(c.kind));
  for (let i = 0; i + 1 < chain.length; i++) connect(chain[i]!.id, chain[i + 1]!.id);
  for (const model of newComponents.filter((c) => isModel(c.kind))) {
    for (const c of chain) {
      const mentioned = c.methods.some((x) =>
        [...x.params.map((p) => p.type), x.returnType].some((t) => tokens(t).includes(model.name)));
      if (mentioned) connect(c.id, model.id);
    }
  }
  return plan;
}
