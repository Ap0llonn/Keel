# Method Flow Drill-In Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Open a type from the map and read each of its methods as a straight top-to-bottom flow of call nodes and code nodes, drilling into called methods.

**Architecture:** The Roslyn analyzer walks every method body during `analyze` and records its steps (calls bound to solution methods, merged code runs, branch tags) plus a cross-project table of interface/override implementations, all in `facts.json` (schema 2). Core validates the steps and gives map methods only `signature` + `hasFlow` (map schema 5). The CLI serves one type's flows from cached facts at `GET /api/flow?type=<id>`. The web app adds a drill stack and a `FlowView` canvas that replaces the map while drilled in.

**Tech Stack:** C# / Roslyn (Microsoft.CodeAnalysis), xUnit; TypeScript, Zod 4, Vitest; Node `node:http`; Next.js 16 static export, React 19, @xyflow/react 12.

**Spec:** `docs/specs/2026-11-30-method-flow-design.md`

## Global Constraints

- Facts `schemaVersion` becomes `2` (C# `FactsBuilder` and Zod `FactsDocumentSchema`); `MAP_SCHEMA_VERSION` becomes `5`.
- A method's key everywhere is `signature`: `Name(T1, T2)` with parameter types in `SymbolDisplayFormat.MinimallyQualifiedFormat`, joined by `", "` (e.g. `FindAsync(int)`, `ToDto(Order)`, `Count()`). For generic methods use the original definition's parameter types.
- JSON shape is flat and strict (C# serializes nulls, so every field is always present). Exact shape, used by both sides:
  ```
  Flow  = { spans: Span[], steps: Step[] }
  Span  = { file: string, startLine: number, endLine: number, text: string }      // 1-based lines, file repo-relative
  Step  = { kind: 'call' | 'code',
            target: { typeId: string, signature: string } | null,                  // null for code
            implementations: { typeId: string, signature: string }[],              // [] for code and for concrete targets
            awaited: boolean,                                                       // false for code
            span: number,                                                           // index into spans
            context: Tag[],                                                         // outermost first
            notImplemented: boolean }
  Tag   = { kind: 'if'|'else'|'switch'|'loop'|'try'|'catch'|'finally'|'using'|'lambda'|'conditional'|'local', label: string }
  ```
- `MethodFact` gains `signature: string` and `flow: Flow | null`; `TypeFact` gains `constructorFlow: Flow | null`.
- Map: `MapNode.methods` items are `MapMethod = Omit<MethodFact, 'flow'> & { hasFlow: boolean }`; `MapNode` gains `hasConstructorFlow: boolean`. `map.json` never contains steps or spans.
- Call nodes only for methods declared in a type whose id is in the solution's declared ids (the set `FactsBuilder` already computes); bind with Roslyn only, never by name. Anything Roslyn does not bind exactly is code.
- Tag labels are trimmed to 40 characters (`…` appended when cut). Span `text` is capped at 200 lines (lines past 200 replaced by a single `…` line).
- The constructor column's signature is `.ctor(T1, …)`; it exists only when the constructor body does more than assign fields/properties from parameters.
- The main map's layout, rows, columns, plans and MCP brief do not change.

## Review Focus

1. **Interface implemented in a project the caller does not reference** (`OrdersController` → `IOrderSupervisor`, `OrderSupervisor` → `IOrderRepository` implemented in Infrastructure, which Application does not reference): the call must still list `OrderRepository.FindAsync(int)` as its implementation. Tested in Task 4 on CleanApi.
2. **Closed generic interfaces** (`IRepository<Order>` and `IRepository<User>` both implemented): a call on `IRepository<Order>.Find` lists only the `Order` implementation; a call on open `IRepository<T>` inside generic code lists none. Tested in Task 4.
3. **An old `facts.json` (schema 1) on disk:** `readFacts` returns null and `serve` re-analyzes instead of crashing or serving a map without flows. Tested in Task 1.
4. **Drilling to a target that is not on the map or has no flow** (filtered type, abstract method, interface with several implementations): no crash, no "Open" (or a chooser for several). Tested in Task 6.
5. **Methods with very long bodies or huge statements:** the 200-line cap keeps `facts.json` bounded; the flow column still renders. Tested in Task 3.

---

### Task 1: Core — facts schema 2, map schema 5, flow lookup

**Files:**
- Modify: `packages/core/src/facts/schema.ts`, `packages/core/src/map/buildMap.ts`, `packages/core/src/map/parseMap.ts`, `packages/core/src/plan/mergeIntoMap.ts` (planned nodes: `hasConstructorFlow: false`, methods `hasFlow: false`)
- Create: `packages/core/src/flow/typeFlows.ts` (export from `packages/core/src/index.ts`)
- Modify fixtures that build `MethodFact`/`TypeFact`/facts: `packages/core/test/fixtures.ts`, `planFixture.ts`, `folderAppFixture.ts`, `cluster.test.ts`, `planPresets.test.ts`, `apps/cli/test/mcpFixture.ts`, `apps/cli/test/columnRoutes.test.ts`, `packages/adapters/test/factsStore.test.ts` — add `signature`, `flow: null`, `constructorFlow: null`, `schemaVersion: 2`.
- Test: `packages/core/test/facts.test.ts`, `packages/core/test/map.test.ts`, `packages/core/test/typeFlows.test.ts`, `packages/adapters/test/factsStore.test.ts`

**Interfaces:**
- Produces: `FlowSchema`, `StepSchema`, `TagSchema`, `SpanSchema` and types `Flow`, `Step`, `Tag`, `Span`; `MapMethod`; `typeFlows(facts: FactsDocument, typeId: string): TypeFlows | null` where `TypeFlows = { typeId: string, constructorFlow: Flow | null, methods: { signature: string, name: string, flow: Flow | null }[] }`.

- [ ] **Step 1: Write failing tests**
  - `facts.test.ts`: a schema-2 document with one call step and one code step parses; `schemaVersion: 1` fails; a step with `kind: 'call'` and an unknown tag kind fails; `span` must be an int ≥ 0.
  - `map.test.ts`: `buildArchitectureMap` gives each method `hasFlow` = `flow !== null`, no `flow` key, keeps `signature`; `hasConstructorFlow` mirrors `constructorFlow !== null`; `MAP_SCHEMA_VERSION === 5`.
  - `typeFlows.test.ts`: returns the type's methods in facts order with their flows; null for an unknown id.
  - `factsStore.test.ts`: a file holding a schema-1 document reads as `null`.
- [ ] **Step 2: Run** `npm test -w @keel/core && npm test -w @keel/adapters` — Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the schemas exactly as Global Constraints, `MapMethod` in `buildMap.ts`, the map parse schema, `typeFlows`, and update every fixture listed.
- [ ] **Step 4: Run** `npm test --workspaces --if-present` and `npm run build` — Expected: all PASS, no type errors (web included: `MapView`/`Inspector` use `node.methods` fields that still exist).
- [ ] **Step 5: Commit** `feat(core): facts schema 2 with method flows; map methods carry signature and hasFlow`

### Task 2: Analyzer — signatures and straight-line flows

**Files:**
- Modify: `analyzers/dotnet/Keel.Analyzer/FactsModels.cs` (records `SpanFact`, `TagFact`, `TargetFact`, `StepFact`, `FlowFact`; `MethodFact.Signature`, `MethodFact.Flow`, `TypeFact.ConstructorFlow` = null for now), `TypeExtractor.cs` (`BuildMethod` sets `Signature` and `Flow`), `FactsBuilder.cs` (`SchemaVersion: 2`)
- Create: `analyzers/dotnet/Keel.Analyzer/FlowBuilder.cs`, `analyzers/dotnet/Keel.Analyzer.Tests/FlowBuilderTests.cs` (+ a small helper compiling source strings with `CSharpCompilation.Create` and the runtime references, no MSBuild)

**Interfaces:**
- Produces: `static string Symbols.Signature(IMethodSymbol m)`; `static FlowFact? FlowBuilder.Build(IMethodSymbol m, Compilation c, string repoRoot, ISet<string> solutionIds)` (null when no body). `implementations` is always `[]` in this task (Task 4 fills it).

- [ ] **Step 1: Write failing tests** in `FlowBuilderTests` (in-memory source, solution ids = all types declared in it):
  - `Signature_UsesMinimalParameterTypes`: `Find(int id, List<Order> xs)` → `"Find(int, List<Order>)"`.
  - `AwaitedCall_IsCallNode`: `var o = await _repo.FindAsync(id);` → one call step, target `(Repo id, "FindAsync(int)")`, `awaited: true`, span text equals the statement.
  - `FrameworkCalls_AreCode`: `var xs = items.Where(x => x > 1).ToList(); Console.WriteLine(xs);` → one code step covering both statements (lines 1–2 of the body).
  - `NestedCalls_InnermostFirst`: `return ToDto(await _repo.FindAsync(id));` → `[FindAsync, ToDto]`, both with the same `span` index.
  - `CodeMerging_SplitsAroundCalls`: code, code, call, code → `[code(2 statements), call, code]`.
  - `ExpressionBody_IsOneStatement`: `Order Make() => new Order();` → one code step.
  - `ObjectCreation_IsCode`: `new Order()` of a solution type is code, not a call.
  - `NotImplemented_SingleFlaggedCode`: body `throw new NotImplementedException();` → one code step with `notImplemented: true`.
  - `AbstractMethod_HasNoFlow`: null.
  - `ExtensionMethodInSolution_IsCall`: `x.Normalize()` declared in a solution static class → call with target the static class and its reduced-from signature.
- [ ] **Step 2: Run** `dotnet test analyzers/dotnet/Keel.Analyzer.Tests --filter FlowBuilderTests` — Expected: FAIL (types missing).
- [ ] **Step 3: Implement.** Walk the body's statements in order (an expression body is one pseudo-statement). For each statement, collect `InvocationExpressionSyntax` nodes in evaluation order (post-order: arguments and receiver before the invocation itself), keep those whose bound `IMethodSymbol` (use `ReducedFrom ?? OriginalDefinition`) has a containing type id in `solutionIds`. A statement with ≥1 kept call emits one call step per call; otherwise it joins the current code run. Spans come from the statement's `GetLocation().GetLineSpan()` and the source text; file via `Symbols.RelativePath`. Do not descend into nested blocks yet: a block statement (`if`, `foreach`, …) is treated as a single statement in this task.
- [ ] **Step 4: Run** `dotnet test analyzers/dotnet` — Expected: all PASS (existing tests unchanged).
- [ ] **Step 5: Commit** `feat(analyzer): method signatures and straight-line flows`

### Task 3: Analyzer — nesting, tags, header calls, lambdas, local functions, caps

**Files:**
- Modify: `analyzers/dotnet/Keel.Analyzer/FlowBuilder.cs`
- Test: `analyzers/dotnet/Keel.Analyzer.Tests/FlowBuilderTests.cs`

**Interfaces:**
- Consumes: `FlowBuilder.Build` from Task 2. Produces: same signature, richer `context`.

- [ ] **Step 1: Write failing tests:**
  - `If_TagsInnerSteps`: `if (o is null) { Log(); return null; } Save(o);` → `Log` has context `[{if, "if o is null"}]`, the `return null;` code shares that context, `Save` has `[]`.
  - `Else_TagsElseBranch`: steps in `else` have `[{else, "else"}]`.
  - `NestedLoopInTry_StacksTags`: `try { foreach (var i in items) { Process(i); } } catch (Exception) { Fail(); }` → `Process` context `[{try,"try"},{loop,"foreach i in items"}]`, `Fail` `[{catch,"catch Exception"}]`.
  - `HeaderCall_BeforeBlockWithOuterContext`: `if (await _repo.ExistsAsync(id)) { Go(); }` → `ExistsAsync` context `[]` and its span is the header line only; `Go` `[{if, "if await _repo.ExistsAsync(id)"}]`. Same for `foreach (var x in await _repo.ListAsync())`, `using (var c = Open())`, `while (Next())`, `switch (Pick())`, `catch (Exception e) when (IsFatal(e))`.
  - `Lambda_TaggedInALambda`: `items.ForEach(i => Process(i));` → `Process` context `[{lambda, "in a lambda"}]`.
  - `MethodGroup_IsCallTaggedPassedTo`: `orders.Select(ToDto).ToList()` → call `ToDto(Order)` with `[{lambda, "passed to Select"}]`.
  - `Conditional_Labels`: `return o is null ? null : ToDto(o);` → `ToDto` `[{conditional, "unless o is null"}]`; `a ? F() : G()` → `F` "when a", `G` "unless a"; `x?.Run()` → "if x not null"; `y ?? Make()` → "if y is null".
  - `LocalFunction_StepsAtDeclaration`: local function `int Map(Order o) => Convert(o);` declared after a `Save()` call → `[Save, Convert(tag {local, "local function Map"})]`; calls to `Map` are code.
  - `LongLabel_Trimmed`: an `if` condition of 60 characters → label length 40 ending in `…`.
  - `HugeStatement_CappedAt200Lines`: a 250-line statement → span text has 201 lines, last is `…`.
- [ ] **Step 2: Run** `dotnet test analyzers/dotnet --filter FlowBuilderTests` — Expected: new tests FAIL.
- [ ] **Step 3: Implement** a recursive walk carrying the context stack: block-bearing statements emit header calls (with the outer context, header span) then recurse into their bodies with the pushed tag; code runs never merge across a context change. Lambda bodies and method-group arguments push `lambda`; conditional branches push `conditional`; local function declarations recurse in place with `local`.
- [ ] **Step 4: Run** `dotnet test analyzers/dotnet` — Expected: all PASS.
- [ ] **Step 5: Commit** `feat(analyzer): branch tags, header calls, lambdas and local functions in flows`

### Task 4: Analyzer — implementations across projects, constructor flows, CleanApi

**Files:**
- Create: `analyzers/dotnet/Keel.Analyzer/Implementations.cs`
- Modify: `FactsBuilder.cs` (build the table over all compilations, then fill each call step's `implementations`), `TypeExtractor.cs` (`ConstructorFlow`), `FlowBuilder.cs` (target key for interface/virtual calls)
- Test: `analyzers/dotnet/Keel.Analyzer.Tests/FlowBuilderTests.cs`, new `analyzers/dotnet/Keel.Analyzer.Tests/MethodFlowTests.cs` (CleanApi collection)

**Interfaces:**
- Produces: `Implementations.Collect(IEnumerable<Compilation>, ISet<string> solutionIds) -> IReadOnlyDictionary<string, IReadOnlyList<TargetFact>>` keyed by `ImplementationKey(IMethodSymbol target)` = `target.ContainingType.ToDisplayString(FullyQualifiedFormat) + "::" + Symbols.Signature(target.OriginalDefinition)`. Each call step whose bound target is an interface member or `virtual`/`abstract` gets its key recorded during the walk and its `implementations` filled from the table afterwards (empty when absent).

- [ ] **Step 1: Write failing tests:**
  - `FlowBuilderTests.ClosedGeneric_OnlyMatchingImplementation`: `IRepo<T>` implemented by `OrderRepo : IRepo<Order>` and `UserRepo : IRepo<User>`; a call on `IRepo<Order>.Find` → implementations `[OrderRepo.Find(Order)]`; inside `class Svc<T> { IRepo<T> r; void M(T x) => r.Find(x); }` → `[]`.
  - `InheritedImplementation_DeclaringType`: `Base.Find` implements `IRepo.Find` for `Derived : Base, IRepo` → implementation typeId is `Base`.
  - `VirtualCall_ListsOverrides`: `abstract class Shape { public abstract double Area(); }` with two overrides → two implementations.
  - `ExplicitInterfaceImplementation_Resolved`.
  - `Constructor_FlowOnlyWhenDoingWork`: `Svc(IRepo r) => _r = r;` → `ConstructorFlow` null; `Svc(IRepo r) { _r = r; r.Warm(); }` → flow with call `Warm` and signature handled as `.ctor(IRepo)` (constructor flows use the type's primary public constructor, the one `ConstructorDependencies` already picks).
  - `MethodFlowTests` on CleanApi:
    - `OrderSupervisor.GetAsync(int)` → `[call IOrderRepository.FindAsync(int) awaited impl [OrderRepository.FindAsync(int)], call ToDto(Order) conditional "unless o is null"]`.
    - `OrderSupervisor.ListAsync()` → `[call ListAsync() awaited, call ToDto(Order) lambda "passed to Select"]`.
    - `OrderSupervisor.CreateAsync(OrderDto)` → `[call CreateAsync(Order) awaited, code "return dto with { Id = o.Id };"]`.
    - `OrderRepository.CreateAsync(Order)` → one code step.
    - `OrdersController.Get(int)` → `[call IOrderSupervisor.GetAsync(int) impl [OrderSupervisor.GetAsync(int)]]` (`Ok` is framework, folded).
    - JSON of the facts serializes `"schemaVersion": 2` and `"constructorFlow": null` for `OrderSupervisor`.
- [ ] **Step 2: Run** `dotnet test analyzers/dotnet` — Expected: new tests FAIL.
- [ ] **Step 3: Implement.** Table: for every source class in every compilation whose id is in `solutionIds`, for each interface in `AllInterfaces`, for each member, `FindImplementationForInterfaceMember` → add `(ImplementationKey(member), (Symbols.Id(impl.ContainingType.OriginalDefinition), Signature(impl.OriginalDefinition)))`; for each method with `IsOverride`, walk `OverriddenMethod` and add each ancestor's key. De-duplicate; sort by typeId. Keys are strings so they match across compilations (Application cannot see Infrastructure's symbols).
- [ ] **Step 4: Run** `dotnet test analyzers/dotnet` and `npm test -w keel` (the CLI e2e validates real analyzer output against the Zod schema) — Expected: all PASS. If existing count tests change, the change must be explained by this task (it should not change any).
- [ ] **Step 5: Commit** `feat(analyzer): cross-project implementations and constructor flows`

### Task 5: CLI — `GET /api/flow?type=<id>`

**Files:**
- Create: `apps/cli/src/server/flowRoute.ts`
- Modify: `apps/cli/src/server/httpServer.ts`
- Test: `apps/cli/test/flowRoute.test.ts` (same style as `columnRoutes.test.ts`)

**Interfaces:**
- Consumes: `typeFlows` (Task 1), `readFacts` (adapters).
- Produces: `GET /api/flow?type=<url-encoded type id>` → `200 TypeFlows`; `400 { error: 'Missing type' }`; `404 { error: 'No such type' }` for an unknown id; `404 { error: 'No analysis yet; run an analysis first.' }` when facts are missing. Read-only: no `x-keel` header required.

- [ ] **Step 1: Write failing tests** for each response above, with facts written by `writeFacts` into a temp repo; plus "type id with a backtick and generic arity (`Repository\`1`) round-trips through URL encoding".
- [ ] **Step 2: Run** `npm test -w keel -- flowRoute` — Expected: FAIL.
- [ ] **Step 3: Implement** `handleFlowRoute(req, res, { repoRoot, json })`; route it in `httpServer.ts` before the `/api/` 404 (match `url === '/api/flow'`; read the query from `req.url`).
- [ ] **Step 4: Run** `npm test -w keel` — Expected: all PASS.
- [ ] **Step 5: Commit** `feat(cli): serve a type's method flows from cached facts`

### Task 6: Web — flow logic (pure)

**Files:**
- Create: `apps/web/lib/flow.ts`, `apps/web/test/flow.test.ts`
- Modify: `apps/web/lib/api.ts` (`fetchFlow(typeId: string): Promise<TypeFlows>`)

**Interfaces:**
- Consumes: `TypeFlows`, `Step`, `MapNode`, `MapMethod`, `pairInterfaces` output (`classOf`).
- Produces:
  - `type DrillFrame = { typeId: string; signature?: string }`; `drillReducer(stack: DrillFrame[], action: { type: 'open', frame: DrillFrame } | { type: 'back' } | { type: 'to', index: number } | { type: 'close' }): DrillFrame[]`.
  - `canOpenFlow(node: MapNode, isPlanned: boolean, isInterface: boolean): { ok: true } | { ok: false, reason: string }` — reasons: `"Planned components have no code yet"`, `"Interfaces have no code"`, `"No method bodies"`.
  - `resolveCall(step: Step, map: ArchitectureMap, classOf: Map<string, string>): { kind: 'open', frame: DrillFrame } | { kind: 'choose', options: DrillFrame[] } | { kind: 'none' }` — concrete target on the map with `hasFlow` (or a `.ctor` target with `hasConstructorFlow`) → open; exactly one implementation that is openable → open on it; several openable → choose; else none. Map ids pass through `classOf` (a pair card's interface id → its class).
  - `flowLayout(flows: TypeFlows, focus?: string): { nodes: FlowNode[]; edges: FlowEdge[] }` — one column per method (constructor first when present, then facts order), column x = index × `LANE_W` (from `layout.ts`), header node at y 0, steps stacked downward with a fixed gap, x offset `16 * context.length`; one edge per consecutive pair of steps in a column; header → first step edge; the focused column flagged `focused: true`.
- [ ] **Step 1: Write failing tests** for each export: the reducer (open pushes, back pops, `to` truncates, close empties, back on one frame empties); `canOpenFlow` three reasons and ok; `resolveCall` for concrete openable, target not on map → none, abstract with two openable implementations → choose, one implementation → open, interface id remapped via `classOf`; `flowLayout` column order, indent, edge count (n steps → n edges including header), focus flag.
- [ ] **Step 2: Run** `npm test -w @keel/web -- flow` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test -w @keel/web` — Expected: all PASS.
- [ ] **Step 5: Commit** `feat(web): drill stack, call resolution and flow layout`

### Task 7: Web — FlowView, drill-in wiring, inspector

**Files:**
- Create: `apps/web/components/FlowView.tsx`, `apps/web/components/StepInspector.tsx`
- Modify: `apps/web/app/page.tsx` (drill stack via `useReducer(drillReducer)`, fetch flows on open, trail, `Esc` = back, swap `MapView` for `FlowView` when the stack is non-empty), `apps/web/components/MapView.tsx` (double-click a card → open), `apps/web/components/Inspector.tsx` ("Open flow" button using `canOpenFlow`, disabled with the reason as its title; method names clickable → open on that signature), `apps/web/app/globals.css`

**Interfaces:**
- Consumes: everything from Task 6; `fetchFlow` (Task 5 route).

- [ ] **Step 1: Implement** `FlowView` (React Flow, non-draggable nodes, `fitView` on the focused column): method header nodes show the signature; call nodes show `Type.Method` (implementation's type when `resolveCall` opens one, plus a "via IName" tag), an `await` tag and context tags, coloured by the target node's column (`--role-entry` / `--role-orchestration` / `--role-data-access`, grey when off-map); code nodes grey, smaller, one-line preview (first non-empty line of the span, trimmed). Selecting a step shows `StepInspector`: file and line range, span text in a `<pre>` with line numbers, for calls the target signature and "Open" (or the implementation chooser; nothing when `none`). Double-click a call = Open. The trail `Map › Type.signature › …` sits above the canvas; clicking an entry = `to`.
- [ ] **Step 2: Verify in the browser.** Build (`npm run build`), run `node apps/cli/dist/index.js fixtures/dotnet/CleanApi` on a free port, and check: double-click `OrderSupervisor` opens three columns (GetAsync, ListAsync, CreateAsync, plus ToDto); `GetAsync` shows FindAsync → ToDto with the "unless o is null" tag; selecting the code node in CreateAsync shows its source; Open on FindAsync shows `OrderRepository` with `FindAsync(int)` focused; the trail and `Esc` go back to the map with the previous selection kept; "Open flow" on an interface card that is not paired is disabled with "Interfaces have no code"; a planned component has no "Open flow".
- [ ] **Step 3: Run** `npm test --workspaces --if-present` and `npm run build` — Expected: all PASS.
- [ ] **Step 4: Commit** `feat(web): method flow drill-in view`
