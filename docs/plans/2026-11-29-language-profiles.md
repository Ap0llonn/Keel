# Slice Planner — Language Profiles — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace core's hard-coded C# conventions with per-language JSON profiles. Core ships a built-in profile and each repo can override it with `.planner/profiles/<language>.json`; core picks the profile from the language the analyzer reports.

**Architecture:**
- **Core:** gains `profiles/`, holding the built-in `csharp.json`, the Zod schemas, `mergeProfile` and `resolveProfile`. Every C#-specific function takes a `Profile` parameter, defaulting to the built-in C# profile so existing call sites and tests keep working.
- **Conventions:** carry `language` and the resolved `profile`. Plan code reads the profile from the conventions through `profileOf(conventions)`, so the browser gets it with no new API.
- **Adapters:** read the single repo profile file.
- **CLI:** wires the profile into analysis, adds `profile show` and checks plan identifiers on save.

**Tech Stack:** existing (TypeScript 5, Zod 4, Vitest 5, commander, node:http, Next 16 static export, .NET 8 + Roslyn for the analyzer).

**Spec:** `docs/specs/2026-11-29-language-profiles-design.md` (parents: `2026-11-29-m3-slice-planning-design.md`, `2026-11-29-slice-planner-design.md`).

## Global Constraints

- Core has no I/O. Adapters read files; core validates, merges and resolves.
- Profiles are project config only: the one override location is `<repo>/.planner/profiles/<language>.json`. There is no home-directory or personal layer.
- Priority, lowest to highest: built-in < repo file < learned from the code < manual edits in `.planner/conventions.json` (`source` ≠ `'detected'`).
- With no override file, every existing test keeps its current expectations. The only change to conventions output is the new `language` and `profile` fields.
- Profile language id: `^[a-z0-9-]+$`, checked before it is used in a path.
- Unknown keys in a profile file are errors. When merging, arrays and scalars replace the lower value and an explicit `null` replaces too.
- Profile warnings reach the header via `map.diagnostics`, prefixed `Profile: `.
- `FactsDocument` stays `schemaVersion: 1`; `language` is optional and defaults to `"csharp"`.
- Build order unchanged: core → adapters → web → cli. Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Broken repo profile** (invalid JSON, unknown key, wrong type): a warning naming the file. The built-in profile still applies and the map still builds; analysis never throws. (Task 5 test.)
2. **Partial override with an explicit `null`:** `{"templates":{"async":{"suffix":""}}}` keeps `wrapper` and `voidWrapper`, while `{"templates":{"interface":null}}` turns interfaces off. (Task 1 test.)
3. **Old `conventions.json` without `language` or `profile`:** it loads, `profileOf` returns the built-in C# profile, and `mergeConventions(previous, fresh)` takes the fresh fields. (Task 3 test.)
4. **`facts.language` that would escape the folder** (`../x`, `CSharp`, `c#`): no file is read, and a warning says the language id is invalid. (Task 5 test.)
5. **Unknown language with no profile file** (`kotlin`): the map builds on the built-in C# rules, the header warns, and New slice is disabled with that reason. (Tasks 3 and 7 tests.)

---

### Task 1: Profile schema, built-in C# profile, merge and resolve

**Files:**
- Create: `packages/core/src/profiles/csharp.json` (exactly the JSON in the spec's "Profile model" section)
- Create: `packages/core/src/profiles/schema.ts`, `packages/core/src/profiles/resolve.ts`
- Modify: `packages/core/src/index.ts` (export both), `packages/core/tsconfig.json` (`"resolveJsonModule": true`)
- Test: `packages/core/test/profiles.test.ts`

**Interfaces:**
- Produces:
  - `type Profile` (from `ProfileSchema`, strict);
  - `ProfileOverrideSchema` (deep-partial, strict at every level);
  - `CSHARP_PROFILE: Profile`;
  - `builtinProfile(language: string): Profile | null`;
  - `mergeProfile(base: unknown, override: unknown): unknown`;
  - `interface ProfileLayer { path: string; json: unknown } | { path: string; error: string }`;
  - `interface ResolvedProfile { value: Profile | null; sources: string[]; warnings: string[] }`;
  - `resolveProfile(language: string, layers: ProfileLayer[]): ResolvedProfile`;
  - `isLanguageId(s: string): boolean` (`^[a-z0-9-]+$`).

- [ ] **Step 1: Write the failing tests** in `profiles.test.ts`:
  - `resolveProfile('csharp', [])` → `{ value: CSHARP_PROFILE, sources: [], warnings: [] }`.
  - `CSHARP_PROFILE.templates.interface === 'I{Name}'`, `.file === '{Name}.cs'`, `.async` equals `{ wrapper: 'Task<{T}>', voidWrapper: 'Task', suffix: 'Async' }`.
  - **Partial async suffix:** a layer `{ path: '.planner/profiles/csharp.json', json: { templates: { async: { suffix: '' } } } }` → `value.templates.async` equals `{ wrapper: 'Task<{T}>', voidWrapper: 'Task', suffix: '' }`, and `sources` equals `['.planner/profiles/csharp.json']`.
  - **Explicit null:** a layer `{ templates: { interface: null } }` → `value.templates.interface === null`.
  - **Arrays replace:** a layer `{ detection: { entryAttributes: ['Controller'] } }` → `['Controller']`, not concatenated.
  - **Unknown key:** a layer `{ templates: { fiel: 'x' } }` → `value` deep-equals `CSHARP_PROFILE`, and `warnings[0]` contains `.planner/profiles/csharp.json` and `templates`.
  - **Parse error:** a layer `{ path: 'p.json', error: 'Unexpected token' }` → a warning containing `p.json: Unexpected token`, and the built-in value is kept.
  - **Language mismatch:** a layer `{ language: 'kotlin' }` resolved for `'csharp'` → skipped, with a warning mentioning `"kotlin"`.
  - **Unknown language:** `resolveProfile('kotlin', [])` → `value === null`, with a warning containing `No profile for "kotlin"` and `.planner/profiles/kotlin.json`.
  - **Incomplete new language:** `kotlin` with a layer that has only `{ templates: { file: '{Name}.kt' } }` → `value === null`, and a warning listing the missing `naming`.
  - **Complete new language:** `kotlin` with a complete layer (`CSHARP_PROFILE` cloned, with `language: 'kotlin'` and `file: '{Name}.kt'`) → `value.templates.file === '{Name}.kt'`.
  - `isLanguageId('csharp')` is true; `'../x'`, `'CSharp'` and `'c#'` are false.

- [ ] **Step 2: Run it to see it fail.** Run `npm test -w packages/core -- profiles`. Expected: FAIL, module not found.

- [ ] **Step 3: Implement** `schema.ts` and `resolve.ts`:
  - **Schema:** `naming.wordStyle` is `z.enum(['pascal','camel','snake'])`. `naming.identifier` is a string that must compile as a `RegExp`. `templates.interface` and `templates.async` are nullable.
  - **Importing `csharp.json`:** use `import data from './csharp.json' with { type: 'json' }` and parse it once with `ProfileSchema`.
  - **Merge:** recurse into plain objects only. Anything else in `override`, including `null`, replaces the base value; `undefined` keys are ignored.
  - **Resolve:** start from `builtinProfile(language)`, or `{}` if there is none. For each layer:
    - a layer with `error` becomes a warning;
    - `ProfileOverrideSchema` failures become a warning formatted as `<path>: <issue.path.join('.')>: <message>`;
    - a layer whose `language` doesn't match is skipped, with a warning;
    - every other layer is merged and its path added to `sources`.

    Finish with `ProfileSchema.safeParse`. On failure, `value` is `null` and the warning text is `No profile for "<language>": add .planner/profiles/<language>.json (see slice-planner profile show --language csharp for the format)`, followed by the missing paths.

- [ ] **Step 4: Run the tests and the build.** Run `npm test -w packages/core -- profiles` and `npm run build -w packages/core`. Expected: PASS, and `dist/profiles/csharp.json` exists.

- [ ] **Step 5: Commit.** `feat(core): language profile schema, built-in C# profile, merge and resolve`

### Task 2: Facts carry the language; lifetime and endpoint kind are free strings

**Files:**
- Modify: `packages/core/src/facts/schema.ts`
- Test: `packages/core/test/facts.test.ts`

**Interfaces:**
- Produces:
  - `FactsDocument.language: string` (defaults to `'csharp'`);
  - `Lifetime = string`;
  - `EndpointFact.kind: string`.

- [ ] **Step 1: Write the failing tests.**
  - `parseFacts` on an existing fixture with no `language` key gives `language === 'csharp'`.
  - With `language: 'kotlin'` it gives `'kotlin'`.
  - A registration with `lifetime: 'PerRequest'` and an endpoint with `kind: 'route'` both parse.
  - `lifetime: ''` is rejected.
- [ ] **Step 2: Run them to see them fail.** Run `npm test -w packages/core -- facts`. Expected: FAIL on `language` and `PerRequest`.
- [ ] **Step 3: Implement.** Use `language: z.string().regex(/^[a-z0-9-]+$/).default('csharp')`. `LifetimeSchema` and endpoint `kind` become `z.string().min(1)`. Fix any type errors this exposes (e.g. the `as Lifetime` cast in `infer.ts` stays valid).
- [ ] **Step 4: Run all core tests.** Run `npm test -w packages/core`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(core): facts report their language; lifetime and endpoint kind are free strings`

### Task 3: Analysis and conventions use the profile

**Files:**
- Modify:
  - `packages/core/src/naming.ts`
  - `clustering/cluster.ts`
  - `slices/detectSlices.ts`
  - `layers/orderLayers.ts`
  - `conventions/schema.ts`
  - `conventions/infer.ts`
  - `conventions/merge.ts`
  - `map/buildMap.ts`
- Create: `packages/core/src/profiles/profileOf.ts`
- Test: `packages/core/test/naming.test.ts`, `conventions.test.ts`, `layers.test.ts`, `map.test.ts`

**Interfaces:**
- Consumes: `Profile`, `CSHARP_PROFILE`, `ResolvedProfile` and `resolveProfile` (Task 1); `FactsDocument.language` (Task 2).
- Produces:
  - `splitSuffix(typeName, isInterface, profile = CSHARP_PROFILE)`;
  - `stemOf(name, isInterface, kind, profile = CSHARP_PROFILE)`;
  - `clusterTypes(facts, profile = CSHARP_PROFILE)`;
  - `detectSlices(facts, clusters, layers, profile = CSHARP_PROFILE)`;
  - `orderLayers(facts, graph, clusters, profile = CSHARP_PROFILE)`;
  - `inferConventions(facts, now, resolved: ResolvedProfile = resolveProfile(facts.language, []))`;
  - `Conventions.language: string` and `Conventions.profile: ResolvedProfile`, both optional in the type so older files still type-check;
  - `profileOf(conventions: Pick<Conventions, 'profile'>): Profile`, which returns `conventions.profile?.value ?? CSHARP_PROFILE`.

- [ ] **Step 1: Write the failing tests.**
  - **Interface prefix:** `splitSuffix('IUserRepository', true, { ...CSHARP_PROFILE, templates: { ...t, interface: null } })` gives `{ stem: 'IUser', suffix: 'Repository' }`.
  - **Snake case:** `splitSuffix('order_repository', false, snakeProfile)` gives `{ stem: 'order', suffix: 'repository' }`.
  - **Patterns from the profile:** with a profile where `file: '{Name}.kt'`, `registration.withInterface: 'bind<{Interface}, {Class}>({Lifetime})'` and `interface: 'I{Name}'`, the `Supervisor` convention from `chainFacts()` has `filePattern: '{Name}Supervisor.kt'`, and its `registration.callPattern` starts with `bind<ISupervisor`.
  - **Interfaces off:** with `interface: null`, every convention has `interfacePattern === null`.
  - **Entry attributes:** in `layers.test.ts`, a profile with `detection.entryAttributes: []` and `classEndpointKinds: []` makes the controller kind lose its entry status. Assert that the computed order differs from the default.
  - **New fields:** `inferConventions(chainFacts(), now)` has `language: 'csharp'`, and its `profile` equals `{ value: CSHARP_PROFILE, sources: [], warnings: [] }`.
  - **Old conventions file (Review Focus 3):** `mergeConventions(previousWithoutLanguageOrProfile, fresh)` takes `language` and `profile` from `fresh`. `profileOf({})` deep-equals `CSHARP_PROFILE`.
  - **Unknown language (Review Focus 5):** in `map.test.ts`, `buildArchitectureMap(f, inferConventions({ ...f, language: 'kotlin' }, now))` builds the same rows as for C#, and `diagnostics` contains a string starting with `Profile: No profile for "kotlin"`.
- [ ] **Step 2: Run them to see them fail.** Run `npm test -w packages/core`. Expected: the new tests FAIL; the existing tests PASS.
- [ ] **Step 3: Implement.**
  - **Prefix and suffix stripping:** take the interface prefix or suffix from `templates.interface`, split as `/^(.*)\{Name\}(.*)$/`. A prefix is stripped only when an uppercase letter follows it (keeps today's `^I[A-Z]` rule).
  - **Word split:** `pascal` and `camel` keep today's regex. `snake` splits on `_`, and the stem drops the trailing `_`.
  - **Patterns in `infer.ts`:** `interfacePattern` = `templates.interface` with `{Name}` filled by `${token}${suffix}`. `filePattern` = `templates.file` with `{Name}` filled by `classPattern`. `callPattern` comes from `templates.registration`.
  - **Profile used for inference:** `resolved.value ?? CSHARP_PROFILE`, threaded into clustering, slices and layers.
  - **Warnings:** `buildArchitectureMap` appends `conventions.profile?.warnings` to `diagnostics`, each prefixed `Profile: `. It passes `profileOf(conventions)` to `clusterTypes` and `detectSlices`.
- [ ] **Step 4: Run all core tests and the type check.** Run `npm test -w packages/core && npm run build -w packages/core`. Expected: PASS, with every pre-existing assertion unchanged.
- [ ] **Step 5: Commit.** `refactor(core): analysis and conventions read naming from the language profile`

### Task 4: Plans use the profile

**Files:**
- Modify:
  - `packages/core/src/plan/createSlicePlan.ts`
  - `plan/operations.ts`
  - `plan/targets.ts`
  - `plan/edit.ts`
  - `plan/sliceName.ts`
  - `plan/schema.ts`
- Test: `packages/core/test/planPresets.test.ts`, `planTargets.test.ts`, `planEdit.test.ts`, `planSchema.test.ts`

**Interfaces:**
- Consumes: `profileOf` (Task 3).
- Produces:
  - `classifyOperation(methodName, paramCount, profile = CSHARP_PROFILE)`;
  - `isIdentifier(s, profile = CSHARP_PROFILE)`;
  - `checkPlanIdentifiers(plan: Plan, profile: Profile): string[]`. It returns the problems as `"<what> \"<name>\" is not a valid identifier"` and is empty when the plan is valid.

  `createSlicePlan`, `deriveTargets`, the edit operations and `assertSliceNameAvailable` keep their signatures and call `profileOf(conventions)` (`ctx.conventions` in the edit operations).

- [ ] **Step 1: Write the failing tests**, using a `tsProfile` (`CSHARP_PROFILE` with these overrides):
  - `async: { wrapper: 'Promise<{T}>', voidWrapper: 'Promise<void>', suffix: '' }`;
  - `list: '{T}[]'`;
  - `optional: '{T} | null'`;
  - `idParam: { name: 'id', type: 'string' }`;
  - `file: '{Name}.ts'`;
  - `identifier: '^[A-Za-z_$][A-Za-z0-9_$]*$'`.

  The tests put it into the conventions as `{ ...conventions, profile: { value: tsProfile, sources: [], warnings: [] } }`:
  - **Fallback signatures (preset kind with no methods):** Get is `(id: string) → Promise<OrderDto | null>`, List is `() → Promise<OrderDto[]>`, Update is `→ Promise<void>`, and method names have no suffix.
  - **Empty suffix uses `isAsync`:** a kind whose existing methods have `isAsync: true` and no `Async` suffix gets Promise-wrapped fallbacks. With `isAsync: false` they are not wrapped.
  - **Async off:** with `async: null`, Get is `→ OrderDto | null` and Update is `→ void`.
  - **Default properties:** `defaultProperties: [{ name: 'id', type: 'string' }]` is used for a model kind with no existing model.
  - **Target files:** `deriveTargets(...).file` ends in `OrderSupervisor.ts`.
  - **Interface fallback:** a class name not matching `classPattern` with `templates.interface: '{Name}Port'` gives the interface `OrderServicePort`.
  - **`$` in names:** `classifyOperation('GetAsync', 1, tsProfile)` → `null` (`GetAsync` is not stripped when the suffix is `''`). The edit operation `renameComponent` to `'$Order'` succeeds with `tsProfile` and throws `PlanEditError` with C#.
  - **Loose plan schema:** `parsePlan` accepts a plan whose component name is `'$Order'`, and rejects `''` and `'Order Supervisor'` (whitespace).
  - **Server-side check:** `checkPlanIdentifiers(planWith('$Order'), CSHARP_PROFILE)` has length 1; with `tsProfile` it is empty.
  - **Unchanged C#:** every existing preset and target test still passes untouched.
- [ ] **Step 2: Run them to see them fail.** Run `npm test -w packages/core -- plan`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** Replace each literal listed in the spec's "Where the profile is used" table with the matching profile template. `{T}` is filled by plain string replacement.
  - **Async decision in `fallback()`:** when `async` is `null`, the kind is not async. When `suffix !== ''`, use today's name-suffix majority. Otherwise use the `isAsync` majority of the kind's existing methods. With no methods, use `shape.asyncMethods`.
  - **Schema:** `IdentifierSchema` in `schema.ts` becomes `z.string().min(1).regex(/^\S+$/)`, and the `superRefine` on component names uses the same loose check.
- [ ] **Step 4: Run all core tests.** Run `npm test -w packages/core`. Expected: PASS.
- [ ] **Step 5: Commit.** `refactor(core): plan presets, targets and identifier checks read the language profile`

### Task 5: Adapters read the repo profile; analysis uses it

**Files:**
- Create: `packages/adapters/src/profileStore.ts`
- Modify: `packages/adapters/src/index.ts`, `apps/cli/src/analyzeCommand.ts`
- Test: `packages/adapters/test/profileStore.test.ts`, `apps/cli/test/analyze.e2e.test.ts`

**Interfaces:**
- Consumes: `ProfileLayer`, `isLanguageId` and `resolveProfile` (Task 1); `inferConventions(facts, now, resolved)` (Task 3).
- Produces:
  - `profilePath(repoRoot, language) = <repo>/.planner/profiles/<language>.json`;
  - `readProfileLayers(repoRoot: string, language: string): Promise<ProfileLayer[]>`. It returns `[]` when the file is missing and never throws for a bad file. Layer paths are repo-relative with forward slashes.

- [ ] **Step 1: Write the failing tests** in `profileStore.test.ts`, using a temp dir:
  - No file → `[]`.
  - A valid file → `[{ path: '.planner/profiles/csharp.json', json }]`.
  - `'{nope'` → one layer with `error` containing `not valid JSON`.
  - **Bad language id (Review Focus 4):** `readProfileLayers(dir, '../x')` → `[{ path: '.planner/profiles/../x.json', error: 'invalid language id "../x"' }]`, and nothing is read. A spy on the read function is a test detail; it's enough to put a file at `<dir>/x.json` and assert it is not returned as `json`.

  In `analyze.e2e.test.ts` (dotnet-gated like its neighbours), after copying the fixture:
  - write `.planner/profiles/csharp.json` with `{"templates":{"file":"{Name}.cs.txt"}}` → every `filePattern` in `conventions.json` ends in `.cs.txt`, and `profile.sources` equals `['.planner/profiles/csharp.json']`;
  - **Broken profile (Review Focus 1):** with `{"templates":{"fiel":1}}` instead, analysis succeeds, `filePattern` ends in `.cs`, and `profile.warnings` has one entry naming the file.
- [ ] **Step 2: Run them to see them fail.** Run `npm test -w packages/adapters -- profileStore` and `npm test -w apps/cli -- analyze`. Expected: FAIL.
- [ ] **Step 3: Implement.** In `analyze()`, after the facts are in, call `readProfileLayers(root, facts.language)`, then `resolveProfile`, then `inferConventions(facts, now, resolved)`. `runAnalysis` needs no change, because `buildArchitectureMap` reads the warnings from the conventions.
- [ ] **Step 4: Run the tests.** Run `npm run build -w packages/core -w packages/adapters && npm test -w packages/adapters && npm test -w apps/cli`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(adapters,cli): load .planner/profiles/<language>.json into analysis`

### Task 6: `profile show` command and identifier check on save

**Files:**
- Create: `apps/cli/src/profileCommand.ts`
- Modify: `apps/cli/src/index.ts`, `apps/cli/src/server/planRoutes.ts`
- Test: `apps/cli/test/profileCommand.test.ts`, `apps/cli/test/planRoutes.test.ts`

**Interfaces:**
- Consumes: `readProfileLayers` (Task 5); `resolveProfile` (Task 1); `checkPlanIdentifiers` and `profileOf` (Tasks 3 and 4); `readConventions` (existing).
- Produces: `profileShow(repoRoot: string, language?: string): Promise<{ text: string; ok: boolean }>`.

- [ ] **Step 1: Write the failing tests.**
  - **No repo file:** `profileShow(emptyDir)` gives `ok: true`, and `text` starts with the pretty JSON of `CSHARP_PROFILE` (2 spaces), followed by a line `Sources: built-in`.
  - **Repo file present:** with a repo file, the line reads `Sources: built-in, .planner/profiles/csharp.json`.
  - **Language defaults:** with `conventions.json` holding `language: 'kotlin'` and no `kotlin.json`, the result is `ok: false` and `text` contains `No profile for "kotlin"`. With `--language csharp` (`profileShow(dir, 'csharp')`) it is `ok: true`.
  - **Save check:** in `planRoutes.test.ts`, a `PUT /api/plans/order` with a component named `$Order` against C# conventions gets `400` with `problems` containing `$Order`, and nothing is written. The same PUT with conventions whose `profile.value` allows `$` gets `200`.
- [ ] **Step 2: Run them to see them fail.** Run `npm test -w apps/cli -- profileCommand planRoutes`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - **Command:** `program.command('profile').command('show').argument('[repoPath]', 'repository root', '.').option('--language <id>')`. It prints `text` and sets `process.exitCode = 1` when `!ok`.
  - **Language default:** `--language`, else `conventions.json`'s `language`, else `csharp`.
  - **PUT route:** after `parsePlan`, read the conventions (a missing file means C#) and run `checkPlanIdentifiers(plan, profileOf(conventions ?? {}))`. A non-empty result gives `400 { error: 'Invalid names for this language', problems }`.
- [ ] **Step 4: Run the tests.** Run `npm test -w apps/cli`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(cli): profile show command; plan saves are checked against the language profile`

### Task 7: Web disables planning without a profile

**Files:**
- Modify: `apps/web/components/Header.tsx` (the `+ New slice` button), `apps/web/app/page.tsx` (passes the reason)
- Create: `apps/web/lib/profile.ts`
- Test: `apps/web/test/profile.test.ts`

**Interfaces:**
- Consumes: `Conventions.profile` (Task 3).
- Produces: `planningBlockedReason(conventions: Conventions | null): string | null`.
  - It returns `null` when `conventions` is `null` (today's behaviour), or when `profile` is missing or has a value.
  - Otherwise it returns the first warning that starts with `No profile for`, or `'No language profile for this repo'`.

- [ ] **Step 1: Write the failing tests:**
  - `planningBlockedReason({ ...conv, profile: { value: null, sources: [], warnings: ['No profile for "kotlin": …'] } })` returns that warning;
  - with `profile` missing it returns `null`.
- [ ] **Step 2: Run them to see them fail.** Run `npm test -w apps/web -- profile`. Expected: FAIL.
- [ ] **Step 3: Implement.** When the reason is non-null, `Header` renders `+ New slice` as `disabled` with `title={reason}`. The presets, inspector targets and edit operations need no change, because core reads `profileOf(conventions)` itself.
- [ ] **Step 4: Run the tests and the build.** Run `npm test -w apps/web && npm run build`. Expected: PASS, and the static export builds with the JSON import.
- [ ] **Step 5: Check it in the browser.**
  - Start the app on the CleanApi fixture copy and confirm that New slice → `Order` (Get, Create) shows the same names as before (`IOrderSupervisor`, `.cs` files).
  - Then set `language: "kotlin"` in that copy's `conventions.json` profile block with `value: null`, reload, and confirm the button is disabled with the tooltip and that the warning appears in the header panel.
- [ ] **Step 6: Commit.** `feat(web): disable New slice when the repo has no language profile`

### Task 8: Analyzer reports its language

**Files:**
- Modify: `analyzers/dotnet/SlicePlanner.Analyzer/FactsModels.cs`, `FactsBuilder.cs`
- Test: `analyzers/dotnet/SlicePlanner.Analyzer.Tests/TypeExtractorTests.cs`
- Modify: the fixture facts used by TS tests, if any are stored as JSON. Leave at least one fixture without `language` to cover the default.

**Interfaces:**
- Produces: the facts JSON has a top-level `"language": "csharp"`, placed after `schemaVersion`.

- [ ] **Step 1: Write the failing test.** The facts built for the fixture solution have `Language == "csharp"`, and the serialized JSON contains `"language": "csharp"`.
- [ ] **Step 2: Run it to see it fail.** Run `dotnet test analyzers/dotnet/SlicePlanner.Analyzer.Tests`. Expected: a compile error or FAIL.
- [ ] **Step 3: Implement.** Add `string Language` after `SchemaVersion` in the `FactsDocument` record and set `Language: "csharp"` in `FactsBuilder`.
- [ ] **Step 4: Run all the tests.** Run `dotnet test analyzers/dotnet/SlicePlanner.Analyzer.Tests && npm test`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(analyzer): report "language": "csharp" in facts`
