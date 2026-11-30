import type { FactsDocument, TypeFact } from '../src/index.js';

export function makeType(p: Partial<TypeFact> & { name: string }): TypeFact {
  return {
    id: `Test.${p.name}`,
    namespace: 'Test',
    project: 'Test',
    file: `${p.name}.cs`,
    kind: 'class',
    baseType: null,
    interfaces: [],
    attributes: [],
    constructorDependencies: [],
    constructorFlow: null,
    methods: [],
    properties: [],
    references: [],
    isAbstract: false,
    isStatic: false,
    ...p,
  };
}

export function makeFacts(p: Partial<FactsDocument>): FactsDocument {
  return {
    schemaVersion: 3,
    language: 'csharp',
    solutionPath: 'Test.sln',
    projects: [],
    types: [],
    registrations: [],
    endpoints: [],
    diagnostics: [],
    ...p,
  };
}
