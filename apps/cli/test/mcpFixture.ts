import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildArchitectureMap, createSlicePlan, inferConventions, serializePlan,
  type FactsDocument, type MethodFact, type TypeFact,
} from '@keel/core';

const now = new Date('2026-11-29T12:00:00Z');

const meth = (name: string, returnType: string, params: [string, string][] = []): MethodFact => ({
  name, signature: `${name}(${params.map(([, type]) => type).join(', ')})`, returnType, parameters: params.map(([n, type]) => ({ name: n, type })), isAsync: false,
  accessibility: 'public', attributes: [], bodyKind: 'implemented', flow: null,
});

const type = (p: Partial<TypeFact> & { name: string; id: string; namespace: string; project: string; file: string }): TypeFact => ({
  kind: 'class', baseType: null, interfaces: [], attributes: [], constructorDependencies: [], constructorFlow: null, methods: [],
  properties: [], references: [], isAbstract: false, isStatic: false, ...p,
});

/** Two Clean Architecture slices (User, Product), like core's chain fixture with CRUD-ish methods. */
function facts(): FactsDocument {
  const types: TypeFact[] = [];
  const prop = [{ name: 'Id', type: 'int' }];
  for (const [S, P] of [['User', 'Users'], ['Product', 'Products']] as const) {
    const app = 'CleanApi.Application';
    const sup = [meth('GetAsync', `Task<${S}Dto?>`, [['id', 'int']]), meth('CreateAsync', `Task<${S}Dto>`, [['dto', `${S}Dto`]])];
    const repo = [meth('FindAsync', `Task<${S}?>`, [['id', 'int']])];
    types.push(
      type({
        name: `${P}Controller`, id: `CleanApi.Api.Controllers.${P}Controller`, namespace: 'CleanApi.Api.Controllers',
        project: 'CleanApi.Api', file: `src/CleanApi.Api/Controllers/${P}Controller.cs`,
        baseType: 'Microsoft.AspNetCore.Mvc.ControllerBase', attributes: ['ApiController', 'Route'],
        constructorDependencies: [`${app}.Supervisors.I${S}Supervisor`],
        methods: [meth('Get', 'Task<IActionResult>', [['id', 'int']]), meth('Create', 'Task<IActionResult>', [['dto', `${S}Dto`]])],
      }),
      type({
        name: `I${S}Supervisor`, id: `${app}.Supervisors.I${S}Supervisor`, kind: 'interface',
        namespace: `${app}.Supervisors`, project: app, file: `src/${app}/Supervisors/I${S}Supervisor.cs`, methods: sup,
      }),
      type({
        name: `${S}Supervisor`, id: `${app}.Supervisors.${S}Supervisor`, namespace: `${app}.Supervisors`, project: app,
        file: `src/${app}/Supervisors/${S}Supervisor.cs`, interfaces: [`${app}.Supervisors.I${S}Supervisor`],
        constructorDependencies: [`${app}.Abstractions.I${S}Repository`], references: [`${app}.Dtos.${S}Dto`], methods: sup,
      }),
      type({
        name: `I${S}Repository`, id: `${app}.Abstractions.I${S}Repository`, kind: 'interface',
        namespace: `${app}.Abstractions`, project: app, file: `src/${app}/Abstractions/I${S}Repository.cs`, methods: repo,
      }),
      type({
        name: `${S}Repository`, id: `CleanApi.Infrastructure.Repositories.${S}Repository`,
        namespace: 'CleanApi.Infrastructure.Repositories', project: 'CleanApi.Infrastructure',
        file: `src/CleanApi.Infrastructure/Repositories/${S}Repository.cs`,
        baseType: 'CleanApi.Infrastructure.Repositories.Repository`1', interfaces: [`${app}.Abstractions.I${S}Repository`],
        references: [`CleanApi.Domain.Entities.${S}`], methods: repo,
      }),
      type({
        name: `${S}Dto`, id: `${app}.Dtos.${S}Dto`, kind: 'record', namespace: `${app}.Dtos`, project: app,
        file: `src/${app}/Dtos/${S}Dto.cs`, properties: prop,
      }),
      type({
        name: S, id: `CleanApi.Domain.Entities.${S}`, namespace: 'CleanApi.Domain.Entities', project: 'CleanApi.Domain',
        file: `src/CleanApi.Domain/Entities/${S}.cs`, properties: prop,
      }),
    );
  }
  const reg = (svc: string, impl: string, line: number) => ({
    service: svc, implementation: impl, lifetime: 'Scoped' as const, file: 'src/CleanApi.Api/Program.cs', line,
  });
  return {
    schemaVersion: 2, language: 'csharp', solutionPath: 'CleanApi.sln', projects: [], types, diagnostics: [],
    registrations: ['User', 'Product'].flatMap((S, i) => [
      reg(`CleanApi.Application.Supervisors.I${S}Supervisor`, `CleanApi.Application.Supervisors.${S}Supervisor`, 10 + i),
      reg(`CleanApi.Application.Abstractions.I${S}Repository`, `CleanApi.Infrastructure.Repositories.${S}Repository`, 20 + i),
    ]),
    endpoints: ['Users', 'Products'].map((P) => ({
      kind: 'controller' as const, typeId: `CleanApi.Api.Controllers.${P}Controller`, method: 'Get',
      httpMethod: 'GET', route: `api/${P.toLowerCase()}`, file: `src/CleanApi.Api/Controllers/${P}Controller.cs`, line: 12,
    })),
  };
}

/** A temp repo with `.keel/conventions.json`, `.keel/map.json` and the Order preset plan saved. */
export async function makeRepo(o: { conventions?: boolean; map?: boolean } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'sp-mcp-'));
  const f = facts();
  const conventions = inferConventions(f, now);
  const map = buildArchitectureMap(f, conventions);
  const plan = createSlicePlan({ slice: 'Order', ops: ['get', 'create'], now }, map, conventions, []);
  await mkdir(join(root, '.keel', 'plans'), { recursive: true });
  if (o.conventions !== false) await writeFile(join(root, '.keel', 'conventions.json'), JSON.stringify(conventions, null, 2));
  if (o.map !== false) await writeFile(join(root, '.keel', 'map.json'), JSON.stringify(map, null, 2));
  await writeFile(join(root, '.keel', 'plans', 'order.json'), serializePlan(plan));
  return { root, plan };
}
