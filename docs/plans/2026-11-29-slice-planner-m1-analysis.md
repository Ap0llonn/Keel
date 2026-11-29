# Slice Planner — Milestone 1: Analysis Engine — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `slice-planner analyze <repo>` loads a .NET solution with Roslyn, infers its layers, naming conventions and slice template, prints a summary, and writes `.planner/conventions.json`.

**Architecture:** A C# console analyzer (Roslyn `MSBuildWorkspace`) emits a language-neutral *facts* JSON document. A pure-TypeScript `core` package turns facts into clusters → layers → slices → conventions. Thin adapters run the analyzer and read/write `.planner/`; a CLI wires them together. `core` performs no I/O.

**Tech Stack:** Node ≥ 20, npm workspaces, TypeScript 5, vitest, zod, commander · .NET SDK ≥ 8.0, C#, Microsoft.CodeAnalysis.Workspaces.MSBuild ≥ 4.14, Microsoft.Build.Locator, xunit.

**Spec:** `docs/specs/2026-11-29-slice-planner-design.md` (§3, §4.3, §5.1–5.3, §6 milestone 1). Out of scope here: UI, plans, generator, MCP, LLM labeling, layer-violation/cycle reporting.

## Global Constraints

- `packages/core` imports nothing from Node (`fs`, `path`, `child_process`) or any framework. Only `zod` is allowed as a dependency.
- Analyzers communicate with core only through the facts JSON (`schemaVersion: 1`) defined in `packages/core/src/facts/schema.ts`. The C# models mirror it field-for-field, camelCase.
- Every file path in facts and conventions is **repo-relative with forward slashes**.
- Type ids are Roslyn fully-qualified metadata names without the `global::` prefix (e.g. `CleanApi.Application.Supervisors.UserSupervisor`, generic: `CleanApi.Infrastructure.Repositories.Repository`1`).
- Analysis works without any API key or network access (beyond NuGet restore of the analyzer itself).
- Output files live under `<repo>/.planner/`; the tool never modifies any other file in the analyzed repo.
- Analyzer target framework `net8.0` with `<RollForward>Major</RollForward>` so it runs on newer SDKs.

## Review Focus

1. **.NET SDK missing** → CLI exits 1 with `The .NET SDK (8.0 or newer) is required: https://dot.net`, no stack trace. (Task 8)
2. **Solution partially fails to load** (missing package, broken project) → analyzer still emits facts for what loaded and lists workspace diagnostics in `facts.diagnostics`; CLI prints them as warnings and continues. (Task 6, Task 9)
3. **Zero or several solutions in the repo** → several: exit 1 listing each relative path and suggesting `--solution`; zero: fall back to a single `.csproj`; none: exit 1 `No .NET solution or project found in <repo>`. (Task 9)
4. **Generic and partial types** (`Repository<T>`, `partial class UserSupervisor` across two files) → one TypeFact each, generic id with backtick arity, generic names never produce a cluster suffix. (Task 2, Task 6)
5. **Re-running analysis after the user edited conventions** → `user-edited` entries survive untouched; only `detected` entries are refreshed. (Task 5, Task 9)

---

## File Structure

```
slice-planner/
  package.json  tsconfig.base.json  .gitignore
  packages/core/
    src/facts/schema.ts            FactsDocument zod schema + parseFacts
    src/naming.ts                  splitSuffix, normalizeStem, pluralStem
    src/graph/buildGraph.ts        TypeGraph
    src/clustering/cluster.ts      clusterTypes
    src/layers/orderLayers.ts      orderLayers + roles
    src/slices/detectSlices.ts     detectSlices, deriveSliceTemplate
    src/conventions/schema.ts      Conventions types
    src/conventions/infer.ts       inferConventions
    src/conventions/merge.ts       mergeConventions
    src/index.ts                   public exports
    test/helpers.ts                makeType(), makeFacts()
    test/*.test.ts
  packages/adapters/
    src/analyzerRunner.ts          runDotnetAnalyzer
    src/conventionsStore.ts        readConventions / writeConventions
    test/*.test.ts
  apps/cli/
    src/index.ts                   commander entry (bin: slice-planner)
    src/resolveSolution.ts
    src/analyzeCommand.ts
    src/printSummary.ts
    test/*.test.ts
  analyzers/dotnet/
    SlicePlanner.Analyzer/          (csproj, Program.cs, SolutionLoader.cs, TypeExtractor.cs,
                                     RegistrationExtractor.cs, EndpointExtractor.cs, FactsModels.cs)
    SlicePlanner.Analyzer.Tests/    (xunit)
  fixtures/dotnet/CleanApi/        test solution (see Task 6)
  fixtures/dotnet/TwoSolutions/    A.sln, B.sln (empty solutions, Task 9)
```

---

### Task 1: Monorepo scaffold + facts schema

**Files:**
- Create: root `package.json`, `tsconfig.base.json`, `.gitignore` (`node_modules`, `dist`, `bin`, `obj`, `.planner` inside fixtures)
- Create: `packages/core/package.json`, `packages/core/tsconfig.json`, `packages/core/src/facts/schema.ts`, `packages/core/src/index.ts`
- Test: `packages/core/test/facts.test.ts`, `packages/core/test/helpers.ts`

**Interfaces:**
- Produces:
  ```ts
  type Accessibility = 'public'|'internal'|'protected'|'private'
  type BodyKind = 'notImplemented'|'implemented'|'none'
  type Lifetime = 'Scoped'|'Transient'|'Singleton'
  interface MethodFact { name: string; returnType: string; parameters: {name: string; type: string}[];
    isAsync: boolean; accessibility: Accessibility; attributes: string[]; bodyKind: BodyKind }
  interface TypeFact { id: string; name: string; namespace: string; project: string; file: string;
    kind: 'class'|'interface'|'record'|'struct'|'enum'; baseType: string|null; interfaces: string[];
    attributes: string[]; constructorDependencies: string[]; methods: MethodFact[];
    properties: {name: string; type: string}[]; references: string[]; isAbstract: boolean; isStatic: boolean }
  interface ProjectFact { name: string; path: string; references: string[] }
  interface RegistrationFact { service: string; implementation: string; lifetime: Lifetime; file: string; line: number }
  interface EndpointFact { kind: 'controller'|'minimal'; typeId: string|null; method: string|null;
    httpMethod: string; route: string; file: string; line: number }
  interface FactsDocument { schemaVersion: 1; solutionPath: string; projects: ProjectFact[]; types: TypeFact[];
    registrations: RegistrationFact[]; endpoints: EndpointFact[]; diagnostics: string[] }
  function parseFacts(json: unknown): FactsDocument   // throws FactsValidationError
  class FactsValidationError extends Error { issues: string[] }  // each issue "path.to.field: message"
  ```
  `attributes` are short names without the `Attribute` suffix (`ApiController`, `HttpGet`). `baseType`, `interfaces`, `constructorDependencies`, `references` hold type ids; `references` lists in-solution types only.
- Test helpers: `makeType(p: Partial<TypeFact> & {name: string}): TypeFact` (defaults: id = `Test.${name}`, namespace `Test`, project `Test`, file `${name}.cs`, kind `class`, empty arrays, nulls, false) and `makeFacts(p: Partial<FactsDocument>): FactsDocument`.

- [ ] **Step 1:** `git init`, create workspace files; root `package.json` has `"workspaces": ["packages/*", "apps/*"]`, scripts `"test": "npm test --workspaces --if-present"`, `"build": "npm run build --workspaces --if-present"`.
- [ ] **Step 2: Write failing tests** in `facts.test.ts`:
  - `parses a minimal valid document` — `parseFacts(makeFacts({}))` deep-equals input.
  - `rejects wrong schemaVersion` — `{...makeFacts({}), schemaVersion: 2}` throws `FactsValidationError` whose `issues[0]` starts with `schemaVersion`.
  - `rejects unknown lifetime with field path` — a registration with `lifetime: 'Weird'` → issue starts with `registrations.0.lifetime`.
- [ ] **Step 3:** Run `npm test -w packages/core` → FAIL (module not found).
- [ ] **Step 4:** Implement `schema.ts` with zod (`.strict()` objects); `parseFacts` maps `ZodError.issues` to `"${path.join('.')}: ${message}"`. Export everything from `index.ts`.
- [ ] **Step 5:** Run `npm test -w packages/core` → PASS.
- [ ] **Step 6:** Commit `feat(core): monorepo scaffold and facts schema`.

---

### Task 2: Naming helpers, type graph, clustering

**Files:**
- Create: `packages/core/src/naming.ts`, `packages/core/src/graph/buildGraph.ts`, `packages/core/src/clustering/cluster.ts`
- Test: `packages/core/test/naming.test.ts`, `packages/core/test/cluster.test.ts`

**Interfaces:**
- Consumes: `FactsDocument`, `TypeFact` (Task 1).
- Produces:
  ```ts
  function splitSuffix(typeName: string, isInterface: boolean): { stem: string; suffix: string } | null
  function normalizeStem(stem: string): string      // singular, lowercase: "Users"→"user", "Categories"→"category", "Address"→"address"
  function isPluralStem(stem: string): boolean      // normalizeStem(stem) !== stem.toLowerCase()
  interface TypeGraph { types: Map<string, TypeFact>; uses: Map<string, Set<string>>; implementations: Map<string, string[]> }
  function buildTypeGraph(facts: FactsDocument): TypeGraph
  interface Cluster { kind: string; memberIds: string[]; interfaceIds: string[]; implementationIds: string[] }
  function clusterTypes(facts: FactsDocument): Cluster[]   // sorted by kind
  ```

Rules:
- `splitSuffix`: strip generic arity (`` `1 ``) and, when `isInterface` and name matches `/^I[A-Z]/`, the leading `I`; split PascalCase into words; suffix = last word, stem = the rest; `null` if fewer than 2 words or the original name is generic.
- `normalizeStem`: `ies`→`y`; else strip one trailing `s` unless the stem ends in `ss`; lowercase.
- `uses[a]` = `constructorDependencies ∪ references` of `a`, restricted to known ids, excluding `a`. `implementations[i]` = class ids whose `interfaces` contain `i`.
- `clusterTypes`: a suffix becomes a kind when ≥ 2 types with **distinct normalized stems** share it. Interfaces and implementations sharing the suffix both join; `interfaceIds`/`implementationIds` split them. Types not in any suffix kind whose `kind` is `class`/`record`, with zero methods and ≥ 1 property, form kind `Model`. Everything else is unclustered. A type belongs to at most one cluster.

- [ ] **Step 1: Write failing tests:**
  - `naming.test.ts`: `splitSuffix('UserSupervisor', false)` → `{stem:'User', suffix:'Supervisor'}`; `splitSuffix('IUserRepository', true)` → `{stem:'User', suffix:'Repository'}`; `splitSuffix('Repository`1', false)` → `null`; `splitSuffix('Program', false)` → `null`; `splitSuffix('IOrderLineSupervisor', true)` → `{stem:'OrderLine', suffix:'Supervisor'}`; `normalizeStem('Users')`→`'user'`, `('Categories')`→`'category'`, `('Address')`→`'address'`; `isPluralStem('Users')` true, `('User')` false.
  - `cluster.test.ts`, with facts of `UsersController`, `ProductsController`, `IUserSupervisor`(interface), `UserSupervisor` (interfaces `['Test.IUserSupervisor']`), `ProductSupervisor`, `HealthCheck`, `User` (1 property, 0 methods), `Repository`1` (generic, 1 method):
    - kinds are exactly `['Controller','Model','Supervisor']`.
    - Supervisor cluster: `interfaceIds = ['Test.IUserSupervisor']`, `implementationIds` contains `Test.UserSupervisor` and `Test.ProductSupervisor`.
    - `HealthCheck` and `Repository`1` are in no cluster.
    - a suffix shared only by `UserService` and `UsersService` (same normalized stem) produces no kind.
  - `buildTypeGraph`: `implementations.get('Test.IUserSupervisor')` = `['Test.UserSupervisor']`; a reference to an unknown id is dropped from `uses`.
- [ ] **Step 2:** Run `npm test -w packages/core` → FAIL.
- [ ] **Step 3:** Implement the three files per the rules above.
- [ ] **Step 4:** Run `npm test -w packages/core` → PASS.
- [ ] **Step 5:** Commit `feat(core): naming helpers, type graph and clustering`.

---

### Task 3: Layer ordering and roles

**Files:**
- Create: `packages/core/src/layers/orderLayers.ts`
- Test: `packages/core/test/layers.test.ts`

**Interfaces:**
- Consumes: `FactsDocument`, `TypeGraph`, `Cluster` (Tasks 1–2).
- Produces:
  ```ts
  type Role = 'entry'|'orchestration'|'data-access'|'model'|'other'
  interface Layer { kind: string; role: Role; depth: number | null }
  function orderLayers(facts: FactsDocument, graph: TypeGraph, clusters: Cluster[]): Layer[]
  ```

Algorithm:
1. Cluster edges: kind A → kind B if some member of A `uses` a member of B (A ≠ B, neither is `Model`). An interface member counts as part of its cluster, so `Controller → IUserSupervisor` yields `Controller → Supervisor`.
2. Entry kinds: clusters with a member that is `typeId` of a controller endpoint or carries attribute `ApiController`. Depth 0.
3. Depth of other non-model kinds = longest path from any entry, computed by DFS that ignores edges back to a kind already on the current path (cycles don't loop). Unreachable kinds get depth `null`, role `other`.
4. Roles: depth 0 → `entry`. Data-access = any reachable kind whose members' `baseType` contains `DbContext` or that `uses` such a type; if none, the reachable kind(s) with the greatest depth > 0. Remaining reachable kinds → `orchestration`. `Model` and kinds whose members all have 0 methods → `model`, depth = (max depth) + 1.
5. Sort: by depth (nulls last), then kind name.

- [ ] **Step 1: Write failing tests** (facts built with helpers, endpoints via `makeFacts({endpoints:[...]})`):
  - `chain Controller→Supervisor→Repository` → `[{Controller,entry,0},{Supervisor,orchestration,1},{Repository,data-access,2}, …models]`.
  - `Dto and Model kinds get role model and depth max+1`: with the chain above plus `UserDto`, `ProductDto` (records, properties only) and Model → both depth 3, ordered `Dto`, `Model`.
  - `cycle Supervisor↔Repository does not hang` and still gives Supervisor depth 1, Repository depth 2.
  - `unreachable kind` (`*Job` cluster used by nobody) → `{kind:'Job', role:'other', depth:null}` sorted last.
  - `DbContext rule`: a `*Store` kind at depth 1 using `AppDbContext` (baseType `Microsoft.EntityFrameworkCore.DbContext`) is `data-access` even though `*Supervisor` sits at depth 2.
- [ ] **Step 2:** Run `npm test -w packages/core` → FAIL.
- [ ] **Step 3:** Implement `orderLayers`.
- [ ] **Step 4:** Run tests → PASS.
- [ ] **Step 5:** Commit `feat(core): layer ordering and role inference`.

---

### Task 4: Slice detection and slice template

**Files:**
- Create: `packages/core/src/slices/detectSlices.ts`
- Test: `packages/core/test/slices.test.ts`

**Interfaces:**
- Consumes: `Cluster`, `Layer`, `splitSuffix`, `normalizeStem` (Tasks 2–3).
- Produces:
  ```ts
  interface DetectedSlice { name: string; components: { kind: string; typeIds: string[] }[] }  // name = PascalCase singular stem, e.g. "User"
  interface SliceTemplateStep { kind: string; paired: boolean }
  interface SliceTemplate { steps: SliceTemplateStep[] }
  function detectSlices(facts: FactsDocument, clusters: Cluster[], layers: Layer[]): DetectedSlice[]   // sorted by name
  function deriveSliceTemplate(slices: DetectedSlice[], clusters: Cluster[], layers: Layer[]): SliceTemplate | null
  ```

Rules:
- Each clustered type gets a stem (`splitSuffix`, or its whole name for `Model` members); group by `normalizeStem`. A group is a slice when it spans ≥ 2 kinds whose role is not `model`. Slice `name` = the singular stem as written in its non-plural member (fallback: capitalized normalized stem).
- Template: kinds present in ≥ 50% of slices, ordered as in `layers`. `paired` = true when in > 50% of slices that kind's `typeIds` include both an interface and an implementation. `null` when there are no slices.

- [ ] **Step 1: Write failing tests:** with the Task 3 chain fixture extended to two slices (User, Product: controller, supervisor pair, repository pair, dto, entity):
  - `detects User and Product slices` → names `['Product','User']`; User has components for Controller, Supervisor, Repository, Dto, Model, and its Supervisor `typeIds` = `['Test.IUserSupervisor','Test.UserSupervisor']`.
  - `plural controller stem joins singular slice` — `UsersController` lands in slice `User`.
  - `template` → `[{Controller,false},{Supervisor,true},{Repository,true},{Dto,false},{Model,false}]`.
  - `lone types do not form slices` — a `HealthController` with nothing else named Health → no `Health` slice.
  - `no slices → null template`.
- [ ] **Step 2:** Run tests → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run tests → PASS.
- [ ] **Step 5:** Commit `feat(core): slice detection and slice template`.

---

### Task 5: Conventions inference and merge

**Files:**
- Create: `packages/core/src/conventions/schema.ts`, `packages/core/src/conventions/infer.ts`, `packages/core/src/conventions/merge.ts`; export from `index.ts`
- Test: `packages/core/test/conventions.test.ts`

**Interfaces:**
- Consumes: everything from Tasks 1–4.
- Produces:
  ```ts
  type Source = 'detected'|'ai-labeled'|'user-edited'
  interface ComponentConvention {
    kind: string; role: Role; source: Source;
    naming: { classPattern: string; interfacePattern: string | null; filePattern: string };
    placement: { project: string; folderPattern: string; namespacePattern: string };
    shape: { baseType: string | null; attributes: string[]; constructorInjection: boolean;
             lifetime: Lifetime | null; asyncMethods: boolean };
    registration: { file: string; callPattern: string } | null;
    examples: string[];                       // ≤ 3 repo-relative file paths
  }
  interface Conventions { schemaVersion: 1; generatedAt: string; solutionPath: string;
    layers: Layer[]; components: ComponentConvention[];
    sliceTemplate: (SliceTemplate & { source: Source }) | null }
  function inferConventions(facts: FactsDocument, now: Date): Conventions
  function mergeConventions(previous: Conventions | null, fresh: Conventions): Conventions
  ```

Rules (all "most common value across the kind's implementation members; ties → alphabetical first"; for interface-only kinds use interface members):
- Name token: `{Name}` = singular slice name, `{Names}` = plural; use `{Names}` when the majority of members' stems are plural (`isPluralStem`). `classPattern` e.g. `{Name}Supervisor` / `{Names}Controller`; `interfacePattern` `I{Name}Supervisor` when the kind has interface members, else `null`; `filePattern` = classPattern + `.cs`.
- `folderPattern` / `namespacePattern`: member's folder (dirname of `file`) / namespace with the member's stem replaced by `{Name}`/`{Names}`; most common result.
- `baseType`: most common, generic arity kept (`CleanApi.Infrastructure.Repository`1`), `null` if most have none. `attributes`: present on every member. `constructorInjection`: majority have ≥ 1 constructor dependency. `lifetime`: most common lifetime among registrations whose implementation is a member, else `null`. `asyncMethods`: majority of public methods are async.
- `registration`: most common registration file for members, `callPattern` = `Add{Lifetime}<{interfacePattern}, {classPattern}>()` (or `Add{Lifetime}<{classPattern}>()` when unpaired); `null` without registrations.
- `examples`: first 3 member files sorted by path.
- `mergeConventions`: by `kind`, any previous entry with `source !== 'detected'` replaces the fresh one; previous kinds absent from fresh are kept only if `user-edited`. Same rule for `sliceTemplate`. `generatedAt`, `layers`, `solutionPath` come from fresh.

- [ ] **Step 1: Write failing tests** using the Task 4 two-slice fixture with files/namespaces like `src/CleanApi.Application/Supervisors/UserSupervisor.cs`, registrations `AddScoped` for supervisors and repositories in `src/CleanApi.Api/Program.cs`, async supervisor methods:
  - Supervisor convention: `classPattern '{Name}Supervisor'`, `interfacePattern 'I{Name}Supervisor'`, `filePattern '{Name}Supervisor.cs'`, `placement.project 'CleanApi.Application'`, `folderPattern 'src/CleanApi.Application/Supervisors'`, `lifetime 'Scoped'`, `asyncMethods true`, `registration {file:'src/CleanApi.Api/Program.cs', callPattern:'AddScoped<I{Name}Supervisor, {Name}Supervisor>()'}`, `source 'detected'`.
  - Controller convention: `classPattern '{Names}Controller'`, `attributes` includes `'ApiController'`, `registration null`.
  - Folder-per-slice: members in `src/Features/Users/UserHandler.cs` & `src/Features/Products/ProductHandler.cs` → `folderPattern 'src/Features/{Names}'`.
  - `generatedAt` equals `now.toISOString()`.
  - merge: previous Supervisor entry `source 'user-edited'` with `classPattern '{Name}Orchestrator'` survives a fresh detected one; previous `detected` Controller is replaced; previous user-edited `Job` kind missing from fresh is kept; previous detected kind missing from fresh is dropped.
- [ ] **Step 2:** Run tests → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test -w packages/core` → PASS; `npx -w packages/core tsc --noEmit` → no errors.
- [ ] **Step 5:** Commit `feat(core): conventions inference and merge`.

---

### Task 6: Fixture solution + Roslyn analyzer (projects and types)

**Files:**
- Create: `fixtures/dotnet/CleanApi/CleanApi.sln` and projects:
  - `src/CleanApi.Api` (`Microsoft.NET.Sdk.Web`, net8.0): `Controllers/UsersController.cs`, `Controllers/ProductsController.cs` (`[ApiController]`, `[Route("api/[controller]")]`, `: ControllerBase`, ctor-injected `I{X}Supervisor`, `[HttpGet]`/`[HttpPost]` methods); `Program.cs` with `builder.Services.AddScoped<IUserSupervisor, UserSupervisor>()` (+ Product, + both repositories) and `app.MapGet("/health", () => "ok")`.
  - `src/CleanApi.Application`: `Supervisors/IUserSupervisor.cs`, `UserSupervisor.cs` **and** `UserSupervisor.Queries.cs` (partial), `IProductSupervisor.cs`, `ProductSupervisor.cs` (one method body `throw new NotImplementedException();`), `Dtos/UserDto.cs`, `Dtos/ProductDto.cs` (records), `Abstractions/IUserRepository.cs`, `Abstractions/IProductRepository.cs`. Supervisors are `async Task<…>` and constructor-inject `I{X}Repository`.
  - `src/CleanApi.Domain`: `Entities/User.cs`, `Entities/Product.cs` (properties only).
  - `src/CleanApi.Infrastructure`: `Repositories/Repository.cs` (`abstract class Repository<T>` with one method), `UserRepository.cs`, `ProductRepository.cs` (`: Repository<User>, IUserRepository`).
  - References: Api → Application, Infrastructure; Infrastructure → Application, Domain; Application → Domain.
- Create: `analyzers/dotnet/SlicePlanner.Analyzer/SlicePlanner.Analyzer.csproj` (net8.0, `RollForward=Major`), `FactsModels.cs`, `SolutionLoader.cs`, `TypeExtractor.cs`, `Program.cs`
- Test: `analyzers/dotnet/SlicePlanner.Analyzer.Tests/` (xunit) with `TypeExtractorTests.cs`; target `net10.0`; a `[ModuleInitializer]` calling `MSBuildLocator.RegisterDefaults()`.

**Interfaces:**
- Produces (C#):
  ```csharp
  // FactsModels.cs — records mirroring Task 1 field-for-field; serialized with
  // JsonSerializerOptions { PropertyNamingPolicy = CamelCase }, enums as strings via the exact TS literals.
  public static class SolutionLoader {
    public static Task<(Solution Solution, IReadOnlyList<string> Diagnostics)> LoadAsync(string path); // .sln, .slnx or .csproj
  }
  public static class TypeExtractor {
    public static IEnumerable<TypeFact> Extract(Project project, Compilation compilation, string repoRoot);
  }
  public static class FactsBuilder {   // in Program.cs or its own file
    public static Task<FactsDocument> BuildAsync(string solutionPath, string repoRoot);
  }
  ```
  CLI contract: `SlicePlanner.Analyzer --solution <path> --repo-root <path> [--out <file>]`; writes facts JSON to `--out` or stdout. Exit 0 success, 2 bad arguments, 3 solution could not be opened at all. Partial load failures go to `diagnostics`, not the exit code.
- `TypeExtractor` rules: only types declared in source (`DeclaringSyntaxReferences` non-empty, excluding generated/top-level `Program`); partial types emitted once with `file` = first declaration by path order; `bodyKind` = `notImplemented` when the body (or expression body) is a single `throw new NotImplementedException(...)`, `none` for abstract/interface/extern, else `implemented`; `references` = in-solution named types used in any member signature or body (via `SemanticModel` over each declaration); `constructorDependencies` from the public constructor with the most parameters. Implicitly declared members are skipped; positional record parameters count as properties. `registrations` and `endpoints` are empty arrays in this task.

- [ ] **Step 1:** Create the fixture; run `dotnet build fixtures/dotnet/CleanApi/CleanApi.sln` → Build succeeded.
- [ ] **Step 2: Write failing tests** (`dotnet test analyzers/dotnet/SlicePlanner.Analyzer.Tests`), each calling `FactsBuilder.BuildAsync(fixtureSln, fixtureRoot)`:
  - `Projects_HaveReferences` — `CleanApi.Api` references contain `CleanApi.Application` and `CleanApi.Infrastructure`.
  - `PartialType_EmittedOnce` — exactly one type with id `CleanApi.Application.Supervisors.UserSupervisor`; its methods include methods from both files; `file == "src/CleanApi.Application/Supervisors/UserSupervisor.Queries.cs"` is false and `file == "src/CleanApi.Application/Supervisors/UserSupervisor.cs"` is true.
  - `GenericBase_UsesMetadataName` — `UserRepository.baseType == "CleanApi.Infrastructure.Repositories.Repository`1"`.
  - `Controller_HasAttributesAndCtorDeps` — `UsersController.attributes` contains `ApiController` and `Route`; `constructorDependencies == ["CleanApi.Application.Supervisors.IUserSupervisor"]`.
  - `BodyKinds` — the `ProductSupervisor` stub method is `notImplemented`; interface methods are `none`; `UserSupervisor` methods `implemented`.
  - `Paths_AreRepoRelativeForwardSlashes` — every `file` has no `\` and does not start with `/`.
  - `Program_NotEmitted` — no type named `Program`.
- [ ] **Step 3:** Run → FAIL.
- [ ] **Step 4:** Implement models, loader (`MSBuildWorkspace.Create()`, collect `workspace.WorkspaceFailed` / `Diagnostics` messages into the diagnostics list), extractor, builder and `Program.cs`.
- [ ] **Step 5:** Run `dotnet test analyzers/dotnet/SlicePlanner.Analyzer.Tests` → PASS.
- [ ] **Step 6:** Commit `feat(analyzer): Roslyn type extraction with CleanApi fixture`.

---

### Task 7: Analyzer — DI registrations and endpoints

**Files:**
- Create: `analyzers/dotnet/SlicePlanner.Analyzer/RegistrationExtractor.cs`, `EndpointExtractor.cs`; wire into `FactsBuilder`
- Test: `analyzers/dotnet/SlicePlanner.Analyzer.Tests/RegistrationAndEndpointTests.cs`

**Interfaces:**
- Consumes: `FactsBuilder`, models (Task 6).
- Produces:
  ```csharp
  public static class RegistrationExtractor { public static IEnumerable<RegistrationFact> Extract(Project project, Compilation compilation, string repoRoot); }
  public static class EndpointExtractor   { public static IEnumerable<EndpointFact> Extract(Project project, Compilation compilation, string repoRoot); }
  ```
  Registrations: invocations of `AddScoped|AddTransient|AddSingleton` whose receiver type is `Microsoft.Extensions.DependencyInjection.IServiceCollection`, with 1 or 2 generic type arguments (1 → service = implementation). `line` is 1-based.
  Endpoints: controller actions = public methods of types with `ApiController` attribute or deriving from `ControllerBase`, carrying `Http(Get|Post|Put|Delete|Patch)`; `route` = class `[Route]` template + `/` + method template (if any), `[controller]` replaced by the class name minus `Controller`, lowercased, joined without double slashes. Minimal APIs = `Map(Get|Post|Put|Delete|Patch)` invocations with a string-literal first argument; `typeId`/`method` null.

- [ ] **Step 1: Write failing tests:**
  - `Registrations_Found` — 4 registrations; one is `{service:"CleanApi.Application.Supervisors.IUserSupervisor", implementation:"CleanApi.Application.Supervisors.UserSupervisor", lifetime:"Scoped", file:"src/CleanApi.Api/Program.cs"}`.
  - `ControllerEndpoints` — `UsersController` GET endpoint has `route == "api/users"` and `httpMethod == "GET"`.
  - `MinimalEndpoint` — one endpoint `{kind:"minimal", httpMethod:"GET", route:"/health", typeId:null}`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement both extractors and include them in `FactsBuilder`.
- [ ] **Step 4:** Run `dotnet test analyzers/dotnet/SlicePlanner.Analyzer.Tests` → PASS.
- [ ] **Step 5:** Commit `feat(analyzer): DI registrations and endpoints`.

---

### Task 8: Adapters — analyzer runner and conventions store

**Files:**
- Create: `packages/adapters/package.json`, `src/analyzerRunner.ts`, `src/conventionsStore.ts`, `src/index.ts`
- Test: `packages/adapters/test/conventionsStore.test.ts`, `packages/adapters/test/analyzerRunner.test.ts`

**Interfaces:**
- Consumes: `parseFacts`, `FactsDocument`, `Conventions` (core); analyzer CLI contract (Task 6).
- Produces:
  ```ts
  class DotnetNotFoundError extends Error {}   // message exactly: "The .NET SDK (8.0 or newer) is required: https://dot.net"
  class AnalyzerFailedError extends Error { exitCode: number; stderr: string }
  interface RunAnalyzerOptions { solutionPath: string; repoRoot: string; analyzerProject?: string; dotnetCommand?: string }
  function runDotnetAnalyzer(o: RunAnalyzerOptions): Promise<FactsDocument>
  function readConventions(repoRoot: string): Promise<Conventions | null>   // null when file absent
  function writeConventions(repoRoot: string, c: Conventions): Promise<string> // returns written path; 2-space JSON + trailing newline
  ```
  `analyzerProject` defaults to `analyzers/dotnet/SlicePlanner.Analyzer` resolved from the monorepo root (relative to this package's file location). `dotnetCommand` defaults to `dotnet` (overridable for tests). Runner checks `dotnet --version` first (ENOENT or non-zero → `DotnetNotFoundError`), then runs `dotnet run --project <analyzerProject> -c Release -- --solution <abs> --repo-root <abs> --out <tmpfile>`, reads and `parseFacts` the tmp file, deletes it.

- [ ] **Step 1: Write failing tests:**
  - store: write then read in a temp dir round-trips; file is at `<tmp>/.planner/conventions.json`; read on empty dir → `null`.
  - runner: `dotnetCommand: 'definitely-not-dotnet-xyz'` rejects with `DotnetNotFoundError` and the exact message.
  - runner integration (skipped via `it.skipIf(!hasDotnet)`): running on `fixtures/dotnet/CleanApi/CleanApi.sln` resolves to facts with ≥ 1 type and 4 registrations.
- [ ] **Step 2:** Run `npm test -w packages/adapters` → FAIL.
- [ ] **Step 3:** Implement with `node:child_process` `execFile`, `node:fs/promises`, `node:os` tmpdir.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(adapters): analyzer runner and conventions store`.

---

### Task 9: CLI `analyze` command, end-to-end

**Files:**
- Create: `apps/cli/package.json` (`bin: { "slice-planner": "dist/index.js" }`), `src/index.ts`, `src/resolveSolution.ts`, `src/analyzeCommand.ts`, `src/printSummary.ts`
- Create: `fixtures/dotnet/TwoSolutions/A.sln`, `B.sln` (from `dotnet new sln`)
- Test: `apps/cli/test/resolveSolution.test.ts`, `apps/cli/test/analyze.e2e.test.ts`

**Interfaces:**
- Consumes: core `buildTypeGraph … inferConventions, mergeConventions`; adapters (Task 8).
- Produces:
  ```ts
  class SolutionResolutionError extends Error {}
  function resolveSolution(repoRoot: string, explicit?: string): Promise<string>   // absolute path
  interface AnalyzeResult { conventions: Conventions; writtenPath: string; diagnostics: string[] }
  function analyze(repoRoot: string, opts: { solution?: string; now?: Date }): Promise<AnalyzeResult>
  function printSummary(r: AnalyzeResult): string
  ```
  CLI: `slice-planner analyze [repoPath=.] [--solution <path>] [--json]`. `--json` prints the conventions JSON instead of the summary. Errors (`SolutionResolutionError`, `DotnetNotFoundError`, `AnalyzerFailedError`) print their message to stderr and exit 1.
- `resolveSolution`: explicit → must exist, else error `Solution not found: <path>`. Otherwise search ≤ 3 directory levels, skipping `bin`, `obj`, `node_modules`, `.git`: one `.sln`/`.slnx` → it; several → error `Several solutions found:\n  <rel>\n  <rel>\nPass one with --solution <path>`; none → exactly one `.csproj` → it; else error `No .NET solution or project found in <repoRoot>`.
- `analyze`: resolve → run analyzer → `inferConventions(facts, now)` → `mergeConventions(await readConventions(root), fresh)` → write → return with `facts.diagnostics`.
- `printSummary` format:
  ```
  Solution: <solutionPath>
  Layers:
    0  Controller    entry
    1  Supervisor    orchestration
    …
  Slices template: Controller → Supervisor (I+impl) → Repository (I+impl) → Dto → Model
  Wrote <writtenPath>
  ```
  followed by `Warnings:` and one indented line per diagnostic when any exist.

- [ ] **Step 1: Write failing tests:**
  - `resolveSolution`: TwoSolutions → rejects with message containing `A.sln` and `B.sln` and `--solution`; CleanApi root → ends with `CleanApi.sln`; empty temp dir → `No .NET solution or project found`.
  - e2e (`skipIf(!hasDotnet)`), copying `fixtures/dotnet/CleanApi` to a temp dir first:
    - `conventions.layers` maps to `[Controller/entry/0, Supervisor/orchestration/1, Repository/data-access/2, Dto/model/3, Model/model/3]`.
    - `sliceTemplate.steps` = `[{Controller,false},{Supervisor,true},{Repository,true},{Dto,false},{Model,false}]`.
    - Supervisor convention `registration.callPattern == 'AddScoped<I{Name}Supervisor, {Name}Supervisor>()'`; Repository `baseType == 'CleanApi.Infrastructure.Repositories.Repository`1'`.
    - `writtenPath` ends with `.planner/conventions.json`, and no other file in the temp copy changed (compare a file listing + mtimes before/after, excluding `.planner`, `bin`, `obj`).
    - re-run after editing the Supervisor entry to `source:'user-edited', naming.classPattern:'{Name}Orchestrator'` → the edit is still there.
    - `printSummary` output contains `Controller → Supervisor (I+impl) → Repository (I+impl) → Dto → Model`.
- [ ] **Step 2:** Run `npm test -w apps/cli` → FAIL.
- [ ] **Step 3:** Implement the four files.
- [ ] **Step 4:** Run `npm test` (all packages) and `dotnet test analyzers/dotnet/SlicePlanner.Analyzer.Tests` → all PASS.
- [ ] **Step 5:** Manual check: `npm run build -w apps/cli && node apps/cli/dist/index.js analyze fixtures/dotnet/CleanApi` prints the summary; then `git status` shows only `fixtures/dotnet/CleanApi/.planner/` (gitignored) — delete it.
- [ ] **Step 6:** Commit `feat(cli): analyze command end-to-end`.
