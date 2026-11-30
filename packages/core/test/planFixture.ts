import {
  CSHARP_PROFILE, buildArchitectureMap, inferConventions, type Conventions, type MethodFact, type Profile, type TypeFact,
} from '../src/index.js';
import { chainFacts } from './fixtures.js';

export const now = new Date('2026-11-29T12:00:00Z');

export const meth = (name: string, returnType: string, params: [string, string][] = []): MethodFact => ({
  name, signature: `${name}(${params.map(([, type]) => type).join(', ')})`, returnType, parameters: params.map(([n, type]) => ({ name: n, type })), isAsync: false,
  accessibility: 'public', attributes: [], bodyKind: 'implemented', flow: null,
});

const controllerMethods = (S: string) => [
  meth('Get', 'Task<IActionResult>', [['id', 'int']]),
  meth('Create', 'Task<IActionResult>', [['dto', `${S}Dto`]]),
];
const supervisorMethods = (S: string) => [
  meth('GetAsync', `Task<${S}Dto?>`, [['id', 'int']]),
  meth('CreateAsync', `Task<${S}Dto>`, [['dto', `${S}Dto`]]),
];
const repositoryMethods = (S: string) => [meth('FindAsync', `Task<${S}?>`, [['id', 'int']])];

/** The chain fixture with realistic CRUD-ish methods on the User slice. */
export function setup(extraTypes: TypeFact[] = []) {
  const methodsFor: Record<string, MethodFact[]> = {
    UsersController: controllerMethods('User'),
    ProductsController: controllerMethods('Product'),
    UserSupervisor: supervisorMethods('User'),
    ProductSupervisor: supervisorMethods('Product'),
    UserRepository: repositoryMethods('User'),
    ProductRepository: repositoryMethods('Product'),
  };
  const base = chainFacts(extraTypes);
  const facts = {
    ...base,
    types: base.types.map((t) => {
      const key = t.name.replace(/^I(?=(User|Product)(Supervisor|Repository)$)/, '');
      return methodsFor[key] ? { ...t, methods: methodsFor[key] } : t;
    }),
  };
  // Planning tests run against the Layered columns (entry / logic / data).
  const conventions: Conventions = { ...inferConventions(facts, now), architecture: { style: 'layered', source: 'user-edited' } };
  return { map: buildArchitectureMap(facts, conventions), conventions };
}

/** A TypeScript-flavoured profile: Promise wrapping with no method suffix, `T[]` lists, `$` identifiers. */
export const tsProfile: Profile = {
  ...CSHARP_PROFILE,
  naming: { ...CSHARP_PROFILE.naming, identifier: '^[A-Za-z_$][A-Za-z0-9_$]*$' },
  templates: {
    ...CSHARP_PROFILE.templates,
    file: '{Name}.ts',
    async: { wrapper: 'Promise<{T}>', voidWrapper: 'Promise<void>', suffix: '' },
    list: '{T}[]',
    optional: '{T} | null',
    idParam: { name: 'id', type: 'string' },
  },
};

export const withProfile = (conventions: Conventions, profile: Profile): Conventions =>
  ({ ...conventions, profile: { value: profile, sources: [], warnings: [] } });
