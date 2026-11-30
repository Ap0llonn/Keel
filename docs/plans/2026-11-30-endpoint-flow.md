# End-to-End Endpoint Flow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pick a route (`GET api/orders/{id}`) and read everything it runs in one column, every solvable call already unfolded under the line that makes it, MediatR `Send`/`Publish` included.

**Architecture:** The analyzer turns a MediatR `Send`/`Publish` into a call step to the handler's `Handle` (`dispatched: true`, facts schema 3). Core adds `endpoints` to the map (schema 8). The web builds the unfolded tree with a pure function (`lib/endpoint.ts`) over the per-type flows it already fetches from `/api/flow`, and renders it as a scrolling DOM list (`EndpointView`) that reuses the drill-in's node styles, `resolveCall`, `callView` and `StepInspector`.

**Tech Stack:** C# / Roslyn / xUnit (analyzers/dotnet), TypeScript / Zod 4 / Vitest (packages/core), Next 16 + React (apps/web).

**Spec:** `docs/specs/2026-11-30-endpoint-flow-design.md` (read its "Calls made by Claude" section: it settles the edge cases referenced below as C1…C8).

## Global Constraints

- Facts `schemaVersion` 2 → **3**; map `MAP_SCHEMA_VERSION` 7 → **8**. Old caches are rejected and re-analyzed (no migration).
- A step's new field is `dispatched`, JSON-serialized **only when true** (absent otherwise). Zod: `dispatched: z.literal(true).optional()`.
- Mediator interfaces matched by full name: `MediatR.IMediator`, `MediatR.ISender`, `MediatR.IPublisher`; methods `Send` and `Publish`. Handler interfaces: `MediatR.IRequestHandler<TRequest,TResponse>`, `MediatR.IRequestHandler<TRequest>`, `MediatR.INotificationHandler<TNotification>`; the handled method is `Handle`.
- Message type = the static type of the first argument (C2). `object`, `dynamic`, type parameters, or no solution handler → no dispatched step (the statement stays code, or stays whatever it was before).
- Dispatched step: `target` = the first handler's `Handle` (handlers sorted by type id); `implementations` = every handler when there are 2+, empty when there is 1 (C3).
- Map endpoint: `{ id, httpMethod, route, typeId, method, signature }`; `id = \`${httpMethod} ${route}\`` with ` (2)`, ` (3)`… appended on collision in sorted order; sorted by route, then httpMethod (ordinal). Endpoints with `typeId` null, not a map node, or whose type has no method of that name are dropped.
- Unfold limits: a call whose callee (resolved `typeId` + signature) is already on the path from the root → "recursive", not expanded (C7). Rows at depth 10 are not expanded → "depth limit". Root method steps are depth 0.
- Chooser choices and folds are keyed by row id (the chain of step indexes from the root, `"2/0/3"`), held in the view's state, reset when the view closes (C8).
- Tag copy, exact: `via mediator`, `recursive`, `depth limit`, `No body to show`. Header button label: `Endpoints`. Inspector section title: `Routes`.
- Trail: `Map › GET api/orders` (the endpoint id). `Esc` in a drill-in opened from the endpoint view returns to the endpoint view; `Esc` in the endpoint view returns to the map (C6).
- No new HTTP route: flows come from `GET /api/flow?type=` exactly as today.

## Review Focus

1. **An interface call with no implementation in the solution** (e.g. `IEmailSender` from a NuGet package) must render as a plain, non-expandable call row, never a spinner that never ends. → Task 4 test `leaves an unresolvable call as a leaf`.
2. **A type whose flow fetch fails** (`/api/flow` 404 or network error) must not block the rest of the tree: its calls become leaves. → Task 4 test `treats a failed fetch as a leaf`.
3. **Two endpoints on the same verb + route** (two controllers, or overloads) must both list with distinct ids. → Task 3 test `suffixes duplicate ids`.
4. **`Send(object)` / `Publish(object)`** must not guess a handler. → Task 2 test `ObjectArgument_StaysCode`.
5. **Re-analyze while the endpoint view is open** (map `generatedAt` changes): the view must refetch flows rather than show the old tree mixed with new rows; closing it when its endpoint vanished. → Task 5 step (endpoint lookup by id after a map change).

---

### Task 1: Facts schema 3 with `dispatched`

**Files:**
- Modify: `packages/core/src/facts/schema.ts` (StepSchema, `schemaVersion: z.literal(3)`)
- Modify: `packages/core/test/helpers.ts:26` and every other TS test/fixture building facts with `schemaVersion: 2` (find with `grep -rn "schemaVersion: 2" packages apps --include='*.ts'`; leave plan-schema tests alone, they are a different schema)
- Modify: `analyzers/dotnet/Keel.Analyzer/FactsModels.cs` (StepFact), `analyzers/dotnet/Keel.Analyzer/FactsBuilder.cs:82` (`SchemaVersion: 3`)
- Test: `packages/core/test/facts.test.ts`, `analyzers/dotnet/Keel.Analyzer.Tests/FlowBuilderTests.cs`

**Interfaces:**
- Produces: `Step.dispatched?: true` (TS); `StepFact(..., bool NotImplemented, bool? Dispatched = null)` with `[property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]` on `Dispatched` (C#). Do **not** change the global serializer options: other nullable fields (`target`, `baseType`) must keep serializing as `null`.

- [ ] **Step 1: Failing tests.** In `facts.test.ts`: `accepts a call step with dispatched: true`, `rejects dispatched: false` (only `true` or absent is valid), and update `rejects wrong schemaVersion` to use `2`. In `FlowBuilderTests.cs` add `Serialize_OmitsDispatchedWhenNull`: serialize a `StepFact` with the camelCase options from `Program.cs` and assert the JSON has no `"dispatched"` key while `"target":null` is still present; and one with `Dispatched: true` contains `"dispatched":true`.
- [ ] **Step 2: Run** `npm test -w packages/core -- facts` and `dotnet test analyzers/dotnet/Keel.Analyzer.Tests --filter Serialize_OmitsDispatchedWhenNull`. Expected: FAIL.
- [ ] **Step 3: Implement** the schema and record changes above; bump both versions; update test helpers to 3.
- [ ] **Step 4: Run** `npm test -w packages/core && npm test -w packages/adapters && npm test -w apps/cli && dotnet test analyzers/dotnet/Keel.Analyzer.Tests`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat(core,analyzer): facts schema 3, steps can be dispatched`.

### Task 2: Analyzer — MediatR `Send`/`Publish` become calls to the handler

**Files:**
- Create: `analyzers/dotnet/Keel.Analyzer/Handlers.cs`
- Modify: `analyzers/dotnet/Keel.Analyzer/FlowBuilder.cs` (Walker: `CollectCalls`, `EmitCalls`, `Call` record; `Build`/`ConstructorFlow` take the table)
- Modify: `analyzers/dotnet/Keel.Analyzer/FactsBuilder.cs:55` and `TypeExtractor.Extract` (thread the table through like `implementations`)
- Modify: `analyzers/dotnet/Keel.Analyzer.Tests/InMemoryCompilation.cs` (a `Handlers` property built like `Implementations`, passed to `Flow`/`ConstructorFlow`)
- Test: create `analyzers/dotnet/Keel.Analyzer.Tests/MediatorFlowTests.cs`

**Interfaces:**
- Consumes: `StepFact.Dispatched` (Task 1).
- Produces: `public sealed class HandlerTable { public static readonly HandlerTable Empty; public IReadOnlyList<TargetFact> For(ITypeSymbol message); }` and `public static class Handlers { public static HandlerTable Collect(IEnumerable<Compilation> compilations, ISet<string> solutionIds); }`. Keys are `ImplementationTable.Name(messageType)` (fully qualified, closed generics kept) so a sender in one project finds a handler in another. `For` returns handlers' `Handle` targets (`Symbols.Id(handler)`, `Symbols.Signature(handle.OriginalDefinition)`) sorted ordinally by type id; only concrete (non-abstract, non-static) solution classes count.
- `FlowBuilder.Build(m, c, repoRoot, solutionIds, implementations = null, handlers = null)` — same for `ConstructorFlow`.

Detection sits in `CollectCalls`, **before** the solution-method check: the stub MediatR interfaces in tests are declared in source, so they are "solution" types; the mediator branch must win. An invocation whose bound method is `Send`/`Publish` on a containing type (or `OriginalDefinition.ContainingType`) named in Global Constraints, with ≥1 argument whose static type is a named type (not `object`, not `dynamic`, not a type parameter) and `handlers.For(type)` non-empty → one `Call` flagged dispatched. Otherwise fall through to today's logic.

- [ ] **Step 1: Failing tests** in `MediatorFlowTests.cs`. One shared source string declaring stub `namespace MediatR { interface IBaseRequest; IRequest<T> : IBaseRequest; IRequest : IBaseRequest; INotification; IRequestHandler<TReq,TRes> { Task<TRes> Handle(TReq r, CancellationToken ct); } IRequestHandler<TReq> { Task Handle(TReq r, CancellationToken ct); } INotificationHandler<TN> { Task Handle(TN n, CancellationToken ct); } ISender { Task<TRes> Send<TRes>(IRequest<TRes> r, CancellationToken ct = default); Task Send<TReq>(TReq r, CancellationToken ct = default) where TReq : IRequest; Task<object?> Send(object r, CancellationToken ct = default); } IPublisher { Task Publish(object n, CancellationToken ct = default); Task Publish<TN>(TN n, CancellationToken ct = default) where TN : INotification; } IMediator : ISender, IPublisher {} }` plus app types. Tests (assert `Kind`, `Target`, `Implementations`, `Dispatched`, `Awaited`):
  - `Send_WithResponse_TargetsHandlerHandle`: `await _m.Send(new GetOrder(1))` → target `(App.GetOrderHandler, "Handle(GetOrder, CancellationToken)")`, implementations `[]`, `Dispatched == true`, awaited.
  - `Send_WithoutResponse_TargetsHandlerHandle` (handler implements `IRequestHandler<CancelOrder>`).
  - `Send_ThroughISender_Works` (field typed `ISender`).
  - `Send_VariableTypedAsInterface_UsesStaticType`: `IRequest<bool> r = new GetOrder(1); await _m.Send(r);` → no dispatched step (no handler is keyed on `IRequest<bool>`), statement is code.
  - `Publish_TwoHandlers_ListsBoth`: target = first by type id, `Implementations` = both, sorted.
  - `ObjectArgument_StaysCode`: `object o = new GetOrder(1); await _m.Send(o);` → single code step.
  - `NoHandler_StaysCode`: a request type with no handler → code step.
  - `OrdinaryCalls_NotDispatched`: an ordinary solution call in the same body still has `Dispatched == null`.
- [ ] **Step 2: Run** `dotnet test analyzers/dotnet/Keel.Analyzer.Tests --filter MediatorFlowTests`. Expected: FAIL (types missing).
- [ ] **Step 3: Implement** `Handlers.cs`, thread `HandlerTable` through `FactsBuilder` → `TypeExtractor` → `FlowBuilder` and `InMemoryCompilation`, and the `CollectCalls` branch; `EmitCalls` writes `Dispatched: call.Dispatched ? true : null` and, for dispatched calls, the target/implementations rule from Global Constraints.
- [ ] **Step 4: Run** `dotnet test analyzers/dotnet/Keel.Analyzer.Tests`. Expected: all PASS (existing CleanApi/FolderApi fixture tests included; FolderApi needs no network, its `obj/project.assets.json` exists).
- [ ] **Step 5: Add** a fixture assertion to the FolderApi tests (the file where FolderApi fixture types are asserted, `TypeExtractorTests.cs` or `MethodFlowTests.cs` depending on where the FolderApi collection lives): `OrdersController` method calling `_mediator.Send(new CancelOrderCommand(id))` has a call step targeting `FolderApi.Features.Orders.CancelOrderHandler` / `Handle(CancelOrderCommand, CancellationToken)` with `Dispatched == true`. Run it, expect PASS.
- [ ] **Step 6: Commit** `feat(analyzer): MediatR Send/Publish become calls to the handler's Handle`.

### Task 3: Core — map schema 8 with endpoints

**Files:**
- Create: `packages/core/src/map/endpoints.ts`
- Modify: `packages/core/src/map/buildMap.ts` (version 8, `endpoints` field), `packages/core/src/map/parseMap.ts`, `packages/core/src/index.ts` (export `MapEndpoint`, `mapEndpoints`)
- Modify: any TS map fixture still on schema 7 (`grep -rn "schemaVersion: 7\|\"schemaVersion\": 7" packages apps`; the adapters `mapStore` test fixture was missed last time)
- Test: create `packages/core/test/endpoints.test.ts`; update `packages/core/test/map.test.ts:95,111`

**Interfaces:**
- Produces: `export interface MapEndpoint { id: string; httpMethod: string; route: string; typeId: string; method: string; signature: string }`; `export function mapEndpoints(facts: FactsDocument, nodeIds: Set<string>): MapEndpoint[]`; `ArchitectureMap.endpoints: MapEndpoint[]`.
- Signature rule (C4): among the type's methods named `method`, those whose `flow?.spans[0]?.startLine >= endpoint.line` → the one with the smallest such startLine; else, if exactly one method has that name → it; else the first by ordinal signature.

- [ ] **Step 1: Failing tests** in `endpoints.test.ts` (build facts with the existing `makeFacts` helper):
  - `maps a controller action to its method signature`
  - `picks the overload whose body follows the endpoint line` (two `Get` overloads, spans starting at 10 and 30, endpoint line 28 → the second)
  - `falls back to the only method with that name when it has no flow`
  - `drops minimal-API endpoints (typeId null) and types not on the map`
  - `drops an endpoint whose method name does not exist`
  - `sorts by route then http method` (`GET api/a`, `POST api/a`, `GET api/b`)
  - `suffixes duplicate ids` (two `GET api/x` → `GET api/x`, `GET api/x (2)`)
  - In `map.test.ts`: schema is 8; a v7 cached map parses to null; `buildArchitectureMap` output includes `endpoints` for a controller node.
- [ ] **Step 2: Run** `npm test -w packages/core -- endpoints map`. Expected: FAIL.
- [ ] **Step 3: Implement** `mapEndpoints`; call it in `buildArchitectureMap` with the included node ids; add the Zod shape to `parseMap.ts`.
- [ ] **Step 4: Run** `npm test -w packages/core && npm test -w packages/adapters && npm test -w apps/cli && npm test -w apps/web`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat(core): map schema 8 lists endpoints with their method`.

### Task 4: Web — unfold an endpoint into rows (pure)

**Files:**
- Create: `apps/web/lib/endpoint.ts`
- Modify: `apps/web/lib/flow.ts` (`callView` returns `mediator: boolean` = `step.dispatched === true`)
- Modify: `apps/web/components/FlowView.tsx` (CallNode shows `via mediator` tag when `mediator`)
- Test: create `apps/web/test/endpoint.test.ts`; extend `apps/web/test/flow.test.ts` for `callView(...).mediator`

**Interfaces:**
- Consumes: `resolveCall`, `callView`, `DrillFrame` (lib/flow.ts); `TypeFlows`, `MapNode`, `Step`, `Span` (@keel/core).
- Produces:
```ts
export const MAX_DEPTH = 10;
export type RowState = 'expanded' | 'folded' | 'choose' | 'recursive' | 'depth' | 'loading' | 'leaf';
export interface EndpointRow {
  id: string;            // 'root' for the header; step rows: '2', '2/0', '2/0/3'
  kind: 'header' | 'call' | 'code';
  depth: number;         // header and root steps: 0
  frame: DrillFrame;     // the method the row belongs to (header: the root method)
  column: string | null; // map column of frame.typeId (left bar colour)
  step?: Step; span?: Span;
  state?: RowState;      // call rows only
  callee?: DrillFrame;   // expanded | folded | loading | recursive | depth
  options?: DrillFrame[];// choose
}
export function expandEndpoint(
  root: DrillFrame & { signature: string },
  input: {
    flowsOf: (typeId: string) => TypeFlows | null | undefined; // undefined = not fetched yet, null = failed
    map: { nodes: MapNode[] }; classOf: Map<string, string>;
    choices: Record<string, string>;  // row id → chosen option typeId
    folded: ReadonlySet<string>;
  },
): { rows: EndpointRow[]; missing: string[]; empty: boolean };
```
- Rules: a call row's callee comes from `resolveCall`: `open` → callee; `choose` → state `choose` unless `choices[row.id]` names one of the options, then that option is the callee; `none` → `leaf`. With a callee: on the path → `recursive`; row depth ≥ `MAX_DEPTH` → `depth`; in `folded` → `folded`; flows `undefined` → `loading` (typeId added to `missing`, deduped); `null` or method flow missing → `leaf`; else `expanded`, and the callee's steps follow at `depth + 1`. `empty` is true when the root method has no flow (C5); `missing` contains the root type while its flows are not fetched.

- [ ] **Step 1: Failing tests** in `endpoint.test.ts` with a tiny map (Controller → Supervisor via interface with one implementation → Repository), each as its own `it`:
  - `unfolds every call under the line that makes it` (row ids, depths, kinds in order)
  - `asks for flows it has not fetched yet` (`missing` lists the supervisor type once, its row is `loading`)
  - `folds a call's subtree`
  - `shows a chooser for several implementations, then expands the chosen one`
  - `marks a call already on the path as recursive` (A.f calls B.g calls A.f)
  - `stops at depth 10` (a chain of 12 distinct methods → the depth-10 call row is `depth`, nothing deeper)
  - `leaves an unresolvable call as a leaf` (interface with no implementation)
  - `treats a failed fetch as a leaf` (`flowsOf` returns null)
  - `reports an empty endpoint when the root method has no flow`
  - `colours each row by the map column of its method's type`
  - In `flow.test.ts`: `callView marks a dispatched step as via mediator`.
- [ ] **Step 2: Run** `npm test -w apps/web -- endpoint flow`. Expected: FAIL.
- [ ] **Step 3: Implement** `expandEndpoint` (depth-first, path set of `${typeId}::${signature}`), the `callView` field and the FlowView tag.
- [ ] **Step 4: Run** `npm test -w apps/web`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat(web): unfold an endpoint's calls into one column`.

### Task 5: Web — endpoint list, routes in the inspector, endpoint view

**Files:**
- Create: `apps/web/components/EndpointList.tsx` (header dropdown), `apps/web/components/EndpointView.tsx`
- Modify: `apps/web/components/Header.tsx` (`Endpoints` button, shown when `map.endpoints.length > 0`), `apps/web/components/Inspector.tsx` (`Routes` section for a node with endpoints), `apps/web/app/page.tsx` (state, fetching, Esc, trail, StepInspector), `apps/web/app/globals.css` (or the stylesheet the drill-in classes live in)

**Interfaces:**
- Consumes: `MapEndpoint` (Task 3), `expandEndpoint`, `EndpointRow` (Task 4), `StepInspector` and `SelectedStep` (existing), `drillReducer` (existing).
- `EndpointList` props: `{ endpoints: MapEndpoint[]; onOpen: (id: string) => void; onClose: () => void }` — grouped by controller (`displayName(typeId)`), each row `httpMethod route`.
- `EndpointView` props: `{ endpoint: MapEndpoint; rows: EndpointRow[]; empty: boolean; map; classOf; selectedId: string | null; onSelect: (s: SelectedStep) => void; onToggleFold: (rowId: string) => void; onChoose: (rowId: string, typeId: string) => void; onOpen: (f: DrillFrame) => void }`.

Page behaviour:
- State: `endpointId: string | null`, `choices`, `folded` (reset when `endpointId` changes). The endpoint is looked up by id in the current map; if a re-analysis removes it, the view closes.
- Flow fetching: extract the existing per-type fetch into `ensureFlow(typeId)` (same `needsFetch`/`storeFlow`/generation guard) and call it for the drill frame and for every id in `missing`. `flowsOf` maps a cache entry for an older generation to `undefined`, an `{ error }` entry to `null`.
- Layering: drill-in (stack non-empty) shows on top of the endpoint view; Esc pops the drill; with an empty stack and an endpoint open, Esc closes the endpoint view. Trail: `Map › <endpoint.id>` then the drill frames after it when drilled.
- Rows render as DOM (one scrolling column): indent `depth * 24px + context.length * 12px`; rows at depth ≥ 1 have a 3px left bar in the role colour of their `column` (`roleVar`); call rows show the label/via/await/`via mediator`/innermost context tags like `CallNode`, a fold toggle when `expanded`/`folded`, chooser buttons (one per option, `displayName(typeId)`) when `choose`, a `recursive` or `depth limit` tag, a small spinner when `loading`. Click selects (StepInspector shows on the right, its "Open" pushes the drill-in); double-click on an openable call opens the drill-in. Header row reads `<httpMethod> <route>` and `Type.Method` below. `empty` → header plus `No body to show`.

- [ ] **Step 1: Build** the components and wiring above.
- [ ] **Step 2: Run** `npm test -w apps/web && npm run build -w apps/web`. Expected: tests PASS, build succeeds with no type errors.
- [ ] **Step 3: Commit** `feat(web): endpoints list and one-column endpoint view`.

### Task 6: End-to-end check

- [ ] **Step 1:** `npm run build` at the root and `dotnet build analyzers/dotnet/Keel.Analyzer -c Release` (or the build the CLI's analyzer runner uses). Expected: success.
- [ ] **Step 2:** Start `node apps/cli/dist/index.js serve fixtures/dotnet/FolderApi --port 4521 --no-open` in the background. Expected: "Keel running at http://127.0.0.1:4521" and a fresh analysis (facts 3, map 8).
- [ ] **Step 3:** In the browser: `Endpoints` lists the Orders/Customers routes; open the cancel route → rows `OrdersController.Cancel…` › `CancelOrderHandler.Handle` (tag `via mediator`) › repository/policy calls, indented with coloured bars; fold one; Esc returns to the map; open a route from a controller's inspector `Routes`; select a step, "Open" shows the drill-in, Esc returns to the endpoint view.
- [ ] **Step 4:** Same on `fixtures/dotnet/CleanApi` (port 4522): `GET api/orders/{id}` unfolds Controller → Supervisor → Repository without a click.
- [ ] **Step 5:** Stop both servers. Commit any fix with its test (TDD) before finishing.
