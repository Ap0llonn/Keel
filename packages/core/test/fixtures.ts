import type { FactsDocument, MethodFact, TypeFact } from '../src/index.js';
import { makeFacts, makeType } from './helpers.js';

export const m = (name: string, isAsync = false): MethodFact => ({
  name, signature: `${name}()`, returnType: isAsync ? 'Task<int>' : 'int', parameters: [], isAsync,
  accessibility: 'public', attributes: [], bodyKind: 'implemented', flow: null,
});

const prop = [{ name: 'Id', type: 'int' }];

/** Two slices (User, Product) laid out like a Clean Architecture solution. */
export function chainTypes(): TypeFact[] {
  const types: TypeFact[] = [];
  for (const [S, plural] of [['User', 'Users'], ['Product', 'Products']] as const) {
    types.push(
      makeType({
        name: `${plural}Controller`, id: `CleanApi.Api.Controllers.${plural}Controller`,
        namespace: 'CleanApi.Api.Controllers', project: 'CleanApi.Api',
        file: `src/CleanApi.Api/Controllers/${plural}Controller.cs`,
        baseType: 'Microsoft.AspNetCore.Mvc.ControllerBase', attributes: ['ApiController', 'Route'],
        constructorDependencies: [`CleanApi.Application.Supervisors.I${S}Supervisor`], methods: [m('Get', true)],
      }),
      makeType({
        name: `I${S}Supervisor`, id: `CleanApi.Application.Supervisors.I${S}Supervisor`, kind: 'interface',
        namespace: 'CleanApi.Application.Supervisors', project: 'CleanApi.Application',
        file: `src/CleanApi.Application/Supervisors/I${S}Supervisor.cs`, methods: [m('Get', true)],
      }),
      makeType({
        name: `${S}Supervisor`, id: `CleanApi.Application.Supervisors.${S}Supervisor`,
        namespace: 'CleanApi.Application.Supervisors', project: 'CleanApi.Application',
        file: `src/CleanApi.Application/Supervisors/${S}Supervisor.cs`,
        interfaces: [`CleanApi.Application.Supervisors.I${S}Supervisor`],
        constructorDependencies: [`CleanApi.Application.Abstractions.I${S}Repository`],
        references: [`CleanApi.Application.Dtos.${S}Dto`], methods: [m('Get', true)],
      }),
      makeType({
        name: `I${S}Repository`, id: `CleanApi.Application.Abstractions.I${S}Repository`, kind: 'interface',
        namespace: 'CleanApi.Application.Abstractions', project: 'CleanApi.Application',
        file: `src/CleanApi.Application/Abstractions/I${S}Repository.cs`, methods: [m('Find', true)],
      }),
      makeType({
        name: `${S}Repository`, id: `CleanApi.Infrastructure.Repositories.${S}Repository`,
        namespace: 'CleanApi.Infrastructure.Repositories', project: 'CleanApi.Infrastructure',
        file: `src/CleanApi.Infrastructure/Repositories/${S}Repository.cs`,
        baseType: 'CleanApi.Infrastructure.Repositories.Repository`1',
        interfaces: [`CleanApi.Application.Abstractions.I${S}Repository`],
        references: [`CleanApi.Domain.Entities.${S}`], methods: [m('Find', true)],
      }),
      makeType({
        name: `${S}Dto`, id: `CleanApi.Application.Dtos.${S}Dto`, kind: 'record',
        namespace: 'CleanApi.Application.Dtos', project: 'CleanApi.Application',
        file: `src/CleanApi.Application/Dtos/${S}Dto.cs`, properties: prop,
      }),
      makeType({
        name: S, id: `CleanApi.Domain.Entities.${S}`,
        namespace: 'CleanApi.Domain.Entities', project: 'CleanApi.Domain',
        file: `src/CleanApi.Domain/Entities/${S}.cs`, properties: prop,
      }),
    );
  }
  return types;
}

export function chainFacts(extra: TypeFact[] = []): FactsDocument {
  const reg = (svc: string, impl: string, line: number) => ({
    service: svc, implementation: impl, lifetime: 'Scoped' as const, file: 'src/CleanApi.Api/Program.cs', line,
  });
  return makeFacts({
    solutionPath: 'CleanApi.sln',
    types: [...chainTypes(), ...extra],
    registrations: ['User', 'Product'].flatMap((S, i) => [
      reg(`CleanApi.Application.Supervisors.I${S}Supervisor`, `CleanApi.Application.Supervisors.${S}Supervisor`, 10 + i),
      reg(`CleanApi.Application.Abstractions.I${S}Repository`, `CleanApi.Infrastructure.Repositories.${S}Repository`, 20 + i),
    ]),
    endpoints: ['Users', 'Products'].map((P) => ({
      kind: 'controller' as const, typeId: `CleanApi.Api.Controllers.${P}Controller`, method: 'Get',
      httpMethod: 'GET', route: `api/${P.toLowerCase()}`, file: `src/CleanApi.Api/Controllers/${P}Controller.cs`, line: 12,
    })),
  });
}
