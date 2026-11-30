import type { FactsDocument, TypeFact } from '../src/index.js';
import { m } from './fixtures.js';
import { makeFacts, makeType } from './helpers.js';

/**
 * One project, feature folders, MediatR: the shape of `fixtures/dotnet/FolderApi`.
 * Controllers reach handlers only through `IMediator.Send(new CancelOrderCommand(..))`.
 */
export function folderAppFacts(): FactsDocument {
  const t = (name: string, folder: string, p: Partial<TypeFact> = {}) =>
    makeType({ name, id: `App.${name}`, namespace: `App.${folder.replace(/\//g, '.')}`, project: 'App', file: `${folder}/${name}.cs`, ...p });
  const feature = (S: string, verb: string) => {
    const dir = `Features/${S}s`;
    return [
      t(`${S}sController`, dir, {
        attributes: ['ApiController'],
        methods: [{ ...m('Get'), returnType: `Task<ActionResult<${S}Dto>>`, parameters: [{ name: 'id', type: 'int' }] }],
        constructorDependencies: [`App.I${S}Service`, 'MediatR.IMediator'],
        references: [`App.${verb}${S}Command`, `App.${S}Dto`],
      }),
      t(`I${S}Service`, dir, { kind: 'interface', methods: [m('GetAsync')] }),
      t(`${S}Service`, dir, { interfaces: [`App.I${S}Service`], methods: [m('GetAsync')], constructorDependencies: [`App.I${S}Repository`] }),
      t(`I${S}Repository`, dir, { kind: 'interface', methods: [m('GetAsync')] }),
      t(`${S}Repository`, dir, {
        interfaces: [`App.I${S}Repository`],
        methods: [m('GetAsync')],
        constructorDependencies: S === 'Order' ? ['App.AppDb', 'App.AppDbContext'] : ['App.AppDb'],
      }),
      t(`${S}Policy`, dir, { methods: [m('CanChange')], references: [`App.${S}`] }),
      t(`${verb}${S}Command`, dir, { kind: 'record', interfaces: ['MediatR.IRequest`1'], properties: [{ name: 'Id', type: 'int' }] }),
      t(`${verb}${S}Handler`, dir, {
        interfaces: ['MediatR.IRequestHandler`2'],
        methods: [m('Handle')],
        constructorDependencies: [`App.I${S}Repository`, `App.${S}Policy`],
        references: [`App.${verb}${S}Command`],
      }),
      t(S, dir, { properties: [{ name: 'Id', type: 'int' }] }),
      t(`${S}Dto`, dir, { kind: 'record', properties: [{ name: 'Id', type: 'int' }] }),
    ];
  };
  const reg = (service: string, implementation: string, lifetime = 'Scoped') =>
    ({ service: `App.${service}`, implementation: `App.${implementation}`, lifetime, file: 'Program.cs', line: 1 });
  return makeFacts({
    solutionPath: 'App.csproj',
    types: [
      ...feature('Order', 'Cancel'),
      ...feature('Customer', 'Deactivate'),
      t('AppDb', 'Data', { properties: [{ name: 'Orders', type: 'List<Order>' }] }),
      t('OrderRecord', 'Data', {
        properties: [{ name: 'Id', type: 'int' }, { name: 'Lines', type: 'List<OrderLineRecord>' }],
        references: ['App.OrderLineRecord'],
      }),
      t('OrderLineRecord', 'Data', { properties: [{ name: 'Qty', type: 'int' }] }),
      t('AppDbContext', 'Data', {
        baseType: 'Microsoft.EntityFrameworkCore.DbContext',
        properties: [{ name: 'Orders', type: 'DbSet<OrderRecord>' }],
        references: ['App.OrderRecord'],
      }),
    ],
    registrations: [
      reg('AppDb', 'AppDb', 'Singleton'),
      ...['Order', 'Customer'].flatMap((S) => [
        reg(`I${S}Service`, `${S}Service`),
        reg(`I${S}Repository`, `${S}Repository`),
        reg(`${S}Policy`, `${S}Policy`),
      ]),
    ],
  });
}
