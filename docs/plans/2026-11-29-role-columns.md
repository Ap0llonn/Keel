# Role Columns on the Map Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the one-column-per-kind map with three columns (Entry, Logic, Data), place data types by usage, and let the user move a type to another column instantly from the inspector.

**Architecture:** Core computes each node's column and the reason while building the map (`placeColumns`), honouring `conventions.columns` overrides. The CLI keeps the analyzer's facts in `.planner/facts.json`, so `PUT /api/columns` can rewrite the override and rebuild the map without re-running the analyzer. The web app lays out three columns, shows kind tags, a per-column "+ Add…" menu in planned rows, and a "Move to" control in the inspector.

**Tech Stack:** TypeScript, Zod 4, Vitest; Node `node:http` server; Next.js 16 static export, React 19, @xyflow/react 12.

**Spec:** `docs/specs/2026-11-29-role-columns-design.md`

## Global Constraints

- Columns are exactly `'entry' | 'logic' | 'data'`, displayed "Entry", "Logic", "Data", always in that order.
- Column placement is pure and lives in `packages/core`; the web app never computes a column.
- Data types are placed by usage, never by name suffix.
- `MAP_SCHEMA_VERSION` becomes `4`.
- `conventions.json` keeps `schemaVersion: 1`; `columns` is optional; `mergeConventions` carries `previous.columns` over unchanged.
- `.planner/facts.json` is a cache: listed in `.planner/.gitignore` next to `map.json`.
- Every mutating route requires the header `x-slice-planner: 1` (403 without it).
- `conventions.json` is written as 2-space JSON with a trailing newline, atomically (temp file + rename).
- Kinds (`lane`) still drive naming, placement, presets, plans and the MCP brief; none of those change.
- Column header colours reuse the role variables: Entry → `--role-entry`, Logic → `--role-orchestration`, Data → `--role-data-access`.

## Review Focus

1. **Two types with the same name** (`Orders.OrderDto`, `Admin.OrderDto`) and a name-keyed override in `conventions.json`: both move. An override written from the inspector is keyed by type id and moves only that one.
2. **A stale override** (the type was renamed or deleted): ignored for placement, and reported as a map diagnostic `conventions.json: columns.<key>: no such type`, never a crash.
3. **A hand-edited invalid value** (`"OrderDto": "domain"`): that entry is ignored with the diagnostic `conventions.json: columns.OrderDto: must be entry, logic or data`; the rest of the map builds.
4. **Moving a type while an analysis runs**, or on a map cached before this change (no `facts.json`): the server answers 409 with a message, the inspector shows it, and nothing is written.
5. **Cycles between leftover types** (A used only by B, B used only by A): placement terminates and both land in Logic.

---

### Task 1: Column placement in core

**Files:**
- Create: `packages/core/src/map/columns.ts`
- Create: `packages/core/test/folderAppFixture.ts` (move `folderAppFacts` out of `folderApp.test.ts`, export it)
- Create: `packages/core/test/columns.test.ts`
- Modify: `packages/core/test/folderApp.test.ts` (import `folderAppFacts` from the fixture)
- Modify: `packages/core/src/conventions/schema.ts` (add `columns?`)
- Modify: `packages/core/src/conventions/merge.ts` (carry `previous.columns`)
- Modify: `packages/core/src/index.ts` (export `./map/columns.js`)

**Interfaces:**
- Produces:
  - `type Column = 'entry' | 'logic' | 'data'`, `const COLUMNS: readonly Column[] = ['entry', 'logic', 'data']`
  - `interface ColumnPlacement { column: Column; reason: string; overridden: boolean }`
  - `placeColumns(facts: FactsDocument, graph: TypeGraph, clusters: Cluster[], conventions: Conventions, profile: Profile): { placements: Map<string, ColumnPlacement>; warnings: string[] }` — placements for every type id in `facts.types`.
  - `Conventions.columns?: Record<string, Column>` (keys: type id or type name).
  - `isColumn(v: unknown): v is Column`.

Fixture changes for `folderAppFacts()` (applied when moving it): `${S}sController` methods become `[{ ...m('Get'), returnType: 'Task<ActionResult<${S}Dto>>', parameters: [{ name: 'id', type: 'int' }] }]` and its `references` gain `App.${S}Dto`; add `t('OrderRecord', 'Data', { properties: [{ name: 'Id', type: 'int' }] })`, `t('OrderLineRecord', 'Data', { properties: [{ name: 'Qty', type: 'int' }] })` referenced by `OrderRecord` (property `Lines: List<OrderLineRecord>`, `references: ['App.OrderLineRecord']`), and `t('AppDbContext', 'Data', { baseType: 'Microsoft.EntityFrameworkCore.DbContext', properties: [{ name: 'Orders', type: 'DbSet<OrderRecord>' }], references: ['App.OrderRecord'] })` used by `OrderRepository` (`constructorDependencies` gains `App.AppDbContext`). Re-run `folderApp.test.ts` after the move: it must stay green.

- [ ] **Step 1: Write the failing tests** in `columns.test.ts`, each building `placeColumns` from `folderAppFacts()` (helper `place(facts, columns?)` that runs `buildTypeGraph`, `clusterTypes`, `inferConventions(facts, NOW)` with `columns` merged in, and the C# profile):

```ts
it('places classes by their kind role', () => {
  expect(col('App.OrdersController')).toBe('entry');
  expect(col('App.OrderService')).toBe('logic');
  expect(col('App.CancelOrderHandler')).toBe('logic');
  expect(col('App.OrderPolicy')).toBe('logic');
  expect(col('App.OrderRepository')).toBe('data');
});
it('puts contracts and sent messages in Entry', () => {
  expect(col('App.OrderDto')).toBe('entry');            // returned by OrdersController.Get
  expect(reason('App.OrderDto')).toBe('Entry: in OrdersController.Get');
  expect(col('App.CancelOrderCommand')).toBe('entry');  // sent by OrdersController
});
it('puts DbSet types, what they contain, and holders used only by repositories in Data', () => {
  expect(col('App.OrderRecord')).toBe('data');
  expect(reason('App.OrderRecord')).toBe('Data: DbSet on AppDbContext');
  expect(col('App.OrderLineRecord')).toBe('data');      // nested in OrderRecord
  expect(col('App.AppDb')).toBe('data');                // used only by repositories
});
it('puts domain entities in Logic', () => {
  expect(col('App.Order')).toBe('logic');
});
it('makes interfaces and base classes follow their implementations', () => {
  expect(col('App.IOrderService')).toBe('logic');
  expect(col('App.IOrderRepository')).toBe('data');
  // base class: add t('Repository`1', 'Data', { methods: [m('Save')] }) with OrderRepository.baseType = 'App.Repository`1'
  expect(col('App.Repository`1')).toBe('data');
});
it('lets an override by id or by name win, flagged as overridden', () => {
  const byId = place(folderAppFacts(), { 'App.OrderDto': 'data' });
  expect(byId.placements.get('App.OrderDto')).toEqual({ column: 'data', reason: 'Data: set in conventions.json', overridden: true });
  const byName = place(folderAppFacts(), { CustomerDto: 'logic' });
  expect(byName.placements.get('App.CustomerDto')!.column).toBe('logic');
});
it('reports invalid and stale overrides and ignores them', () => {
  const r = place(folderAppFacts(), { OrderDto: 'domain' as Column, GoneDto: 'data' });
  expect(r.warnings).toEqual([
    'conventions.json: columns.OrderDto: must be entry, logic or data',
    'conventions.json: columns.GoneDto: no such type',
  ]);
  expect(r.placements.get('App.OrderDto')!.column).toBe('entry');
});
it('terminates on leftover cycles and puts them in Logic', () => {
  // two unclustered method-bearing classes HelperA ↔ HelperB referencing only each other
  expect(col('App.HelperA')).toBe('logic');
  expect(col('App.HelperB')).toBe('logic');
});
```

Plus in `conventions.test.ts` (or a new `it` in `columns.test.ts`): `mergeConventions({ ...prev, columns: { OrderDto: 'data' } }, fresh).columns` equals `{ OrderDto: 'data' }`, and stays `undefined` when `previous` had none.

- [ ] **Step 2: Run to verify they fail**

Run: `cd packages/core && npx vitest run test/columns.test.ts`
Expected: FAIL (`placeColumns` is not exported).

- [ ] **Step 3: Implement `placeColumns` in `packages/core/src/map/columns.ts`** following the spec's §"Column placement" order (override → role → data types → leftovers → interfaces/base types). Notes the spec does not spell out:
  - Kind role: `conventions.components.find(c => c.kind === kind)?.role ?? conventions.layers.find(l => l.kind === kind)?.role`. Roles `entry`/`orchestration`/`data-access` place directly; `model` and `other` do not.
  - Data type = member of a `model`-role kind, or an unclustered type with `methods.length === 0` (interfaces excluded).
  - Whole-identifier match in signature text: `new RegExp(`(^|[^A-Za-z0-9_])${escape(name)}([^A-Za-z0-9_]|$)`)` over each public method's `returnType` and parameter `type`s of Entry-placed types. Messages: a type an Entry-placed type references that `graph.dispatches`' handlers handle (a type both referenced by the sender and by one of its dispatch targets).
  - Users of X = `{ u | graph.uses.get(u).has(X) } ∪ implementations of X ∪ types whose baseType is X`.
  - Steps 3–5 run in a loop until no placement changes, at most `facts.types.length + 1` passes; anything still unplaced → Logic. A user that is itself unplaced does not count yet.
  - Reasons (exact): `Entry: <role kind>` / `Logic: <kind>` / `Data: <kind>` for role placement (e.g. `Entry: Controller`); `Entry: in <Type>.<Method>`; `Entry: sent by <Type>`; `Data: DbSet on <Type>`; `<Column>: inside <Type>` for nested; `<Column>: used by <Type>`; `<Column>: implemented by <Type>` / `<Column>: base of <Type>`; `Logic: domain type` when a data type falls through; `Logic: no single column among users`; `<Column>: set in conventions.json`. The example type is the first by name.

- [ ] **Step 4: Add `columns?: Record<string, Column>` to `Conventions` and carry it in `mergeConventions`** (`...(previous?.columns ? { columns: previous.columns } : {})`).

- [ ] **Step 5: Run to verify they pass**

Run: `cd packages/core && npx vitest run`
Expected: all pass (folderApp, columns and every existing test).

- [ ] **Step 6: Commit**

```bash
git add packages/core
git commit -m "feat(core): place types in entry, logic and data columns"
```

---

### Task 2: Columns on the map and the planning map

**Files:**
- Modify: `packages/core/src/map/buildMap.ts`, `packages/core/src/map/parseMap.ts`
- Modify: `packages/core/src/plan/mergeIntoMap.ts`
- Test: `packages/core/test/map.test.ts`, `packages/core/test/planMerge.test.ts`; update the version literal in `packages/adapters/test/mapStore.test.ts` and `apps/web/test/*.ts` fixtures that build maps (add `column`, `columnReason`, `columnOverridden`, `columns`).

**Interfaces:**
- Consumes: `placeColumns`, `COLUMNS`, `Column` (Task 1).
- Produces:
  - `MapNode.column: Column`, `MapNode.columnReason: string`, `MapNode.columnOverridden: boolean`
  - `ArchitectureMap.columns: Column[]` (always `[...COLUMNS]`), `MAP_SCHEMA_VERSION = 4`
  - `map.diagnostics` gains `placeColumns`' warnings.
  - `plannedColumn(map: ArchitectureMap, kind: string, conventions: Conventions): Column` (exported from `mergeIntoMap.ts`).

- [ ] **Step 1: Write the failing tests**
  - `map.test.ts`: on the CleanApi-shaped `chainFacts()` map, `UsersController.column === 'entry'`, `UserSupervisor.column === 'logic'`, `UserRepository.column === 'data'`, `` Repository`1 `` `.column === 'data'`; `map.columns` equals `['entry', 'logic', 'data']`; `map.schemaVersion === 4`; `parseArchitectureMap` round-trips a built map and rejects one with `column: 'domain'`.
  - `map.test.ts`: conventions with `columns: { UserDto: 'data' }` → node `UserDto` has `column: 'data'`, `columnOverridden: true`; with `columns: { Nope: 'data' }` → `map.diagnostics` contains `conventions.json: columns.Nope: no such type`.
  - `planMerge.test.ts`: a planned `Supervisor` component's node has `column: 'logic'`; a planned `Dto` component takes the column most existing `Dto` nodes are in; a planned kind with no existing nodes and role `model` → `'logic'`; a folded component's real node keeps the real node's column.

- [ ] **Step 2: Run to verify they fail**

Run: `cd packages/core && npx vitest run test/map.test.ts test/planMerge.test.ts`
Expected: FAIL (`column` undefined).

- [ ] **Step 3: Implement.** `buildArchitectureMap` calls `placeColumns(facts, graph, clusters, conventions, profile)` once and copies `column`/`reason`/`overridden` onto each node; `parseMap` schema gains the three node fields and `columns: z.array(z.enum(['entry','logic','data']))`. `mergePlansIntoMap` sets planned nodes' `column` with `plannedColumn` (ties → `'logic'`; role fallback `entry`→entry, `orchestration`→logic, `data-access`→data, else logic), `columnReason: 'Planned <kind>'`, `columnOverridden: false`; existing-reference placeholder nodes (`missing`) get `'logic'`.

- [ ] **Step 4: Run all suites that build maps**

Run: `for w in packages/core packages/adapters apps/web apps/cli; do (cd $w && npx vitest run); done`
Expected: all pass, except the known pre-existing `analyzerRunner.test.ts` registration count (expects 4, gets 6 since `5a2b16c`); do not change that test here.

- [ ] **Step 5: Commit**

```bash
git add packages apps/web/test
git commit -m "feat(core): map nodes carry their column and reason"
```

---

### Task 3: Cached facts and atomic conventions writes (adapters)

**Files:**
- Create: `packages/adapters/src/factsStore.ts`
- Modify: `packages/adapters/src/mapStore.ts` (gitignore entries), `packages/adapters/src/conventionsStore.ts` (atomic write), `packages/adapters/src/index.ts`
- Test: `packages/adapters/test/factsStore.test.ts`, `packages/adapters/test/conventionsStore.test.ts`

**Interfaces:**
- Produces:
  - `factsPath(repoRoot: string): string` → `<repoRoot>/.planner/facts.json`
  - `readFacts(repoRoot: string): Promise<FactsDocument | null>` — null when missing or invalid (`parseFacts` fails).
  - `writeFacts(repoRoot: string, facts: FactsDocument): Promise<string>` — 2-space JSON + newline, ensures `.planner/.gitignore` lists `facts.json`.
  - `ensurePlannerGitignore(repoRoot: string, entries: string[]): Promise<void>` exported from `mapStore.ts`; `writeMap` calls it with `['map.json']`, `writeFacts` with `['facts.json']`.

- [ ] **Step 1: Write the failing tests**: write then read returns an equal document; a missing file → null; a file with `{}` → null; after `writeFacts` then `writeMap` the `.gitignore` contains both `map.json` and `facts.json` exactly once each; `writeConventions` leaves no `*.tmp` file in `.planner/` and the file ends with `\n`.

- [ ] **Step 2: Run to verify they fail**

Run: `cd packages/adapters && npx vitest run test/factsStore.test.ts test/conventionsStore.test.ts`
Expected: FAIL (`writeFacts` not exported).

- [ ] **Step 3: Implement** the functions above; `writeConventions` writes `conventions.json.<pid>.<random>.tmp` then `rename`s it (same pattern as `planStore`).

- [ ] **Step 4: Run to verify they pass**

Run: `cd packages/adapters && npx vitest run test/factsStore.test.ts test/conventionsStore.test.ts test/mapStore.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/adapters
git commit -m "feat(adapters): cache analyzer facts; atomic conventions writes"
```

---

### Task 4: Rebuild and the column endpoint (CLI server)

**Files:**
- Modify: `apps/cli/src/runAnalysis.ts`, `apps/cli/src/serveCommand.ts`, `apps/cli/src/server/analysisController.ts`, `apps/cli/src/server/httpServer.ts`
- Create: `apps/cli/src/server/columnRoutes.ts`
- Test: `apps/cli/test/columnRoutes.test.ts`, `apps/cli/test/analysisController.test.ts`

**Interfaces:**
- Consumes: `readFacts`, `writeFacts`, `readConventions`, `writeConventions`, `writeMap` (Task 3); `buildArchitectureMap`, `isColumn` (Tasks 1–2).
- Produces:
  - `runAnalysis` also calls `writeFacts(repoRoot, result.facts)`.
  - `rebuildMap(repoRoot: string): Promise<ArchitectureMap | null>` in `runAnalysis.ts`: null when facts or conventions are missing; else builds, writes `map.json`, returns it.
  - `AnalysisController.isRunning(): boolean`, `AnalysisController.replace(map: ArchitectureMap): void` (sets the map, clears a previous error).
  - `PUT /api/columns`, body `{ typeId: string, column: 'entry' | 'logic' | 'data' | null }`.

- [ ] **Step 1: Write the failing tests** (`columnRoutes.test.ts`, temp repo with `facts.json` + `conventions.json` built from a small facts document, server via `createAppServer`):
  - without the header → 403;
  - body `{ typeId: 'App.OrderDto', column: 'data' }` → 200 `{ status: 'ready', map }` where that node has `column: 'data'`, `columnOverridden: true`; `conventions.json` now has `columns: { 'App.OrderDto': 'data' }`; `GET /api/map` returns the same map;
  - then `column: null` → 200, the key is gone (and `columns` is removed when it becomes empty), node back to its computed column;
  - `column: 'domain'` → 400 `{ error: 'column must be entry, logic, data or null' }`;
  - unknown `typeId` → 404 `{ error: 'No type App.Nope in the last analysis' }`;
  - no `facts.json` → 409 `{ error: 'Re-analyze once to enable moving types' }`;
  - while `controller.isRunning()` → 409 `{ error: 'Analysis in progress; try again when it finishes' }`.
  - `analysisController.test.ts`: `replace(map)` makes `state()` return `{ status: 'ready', map }` and clears an error.

- [ ] **Step 2: Run to verify they fail**

Run: `cd apps/cli && npx vitest run test/columnRoutes.test.ts test/analysisController.test.ts`
Expected: FAIL (404 on `/api/columns`).

- [ ] **Step 3: Implement.** `columnRoutes.ts` exports `handleColumnRoute(req, res, { repoRoot, controller, json, appHeaderOk })`; it serializes requests with an in-process promise chain (one write at a time). `httpServer.ts` routes `/api/columns` to it. `serveCommand.ts` starts with `(await rebuildMap(repoRoot)) ?? (await readMap(repoRoot))` so hand edits apply after a restart (a rebuild error falls back to `readMap` and logs to stderr).

- [ ] **Step 4: Run to verify they pass**

Run: `cd apps/cli && npx vitest run`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add apps/cli
git commit -m "feat(cli): move a type to another column without re-analysis"
```

---

### Task 5: Three-column layout and per-column slots (web lib)

**Files:**
- Modify: `apps/web/lib/layout.ts`, `apps/web/lib/roles.ts`
- Test: `apps/web/test/layout.test.ts`

**Interfaces:**
- Consumes: `MapNode.column`, `ArchitectureMap.columns`, `lanes` (Task 2).
- Produces:
  - `LayoutColumn` (renamed from layout's `Column`, which would clash with core's `Column` type): `{ column: 'entry' | 'logic' | 'data'; label: string; role: string; x: number }` (`role` = `entry` / `orchestration` / `data-access`, for colour).
  - `Slot`: `{ slug: string; row: string; column: 'entry' | 'logic' | 'data'; kinds: string[]; x: number; y: number }`.
  - `kindsOfColumn(map, column): string[]` — kinds in `map.lanes` order whose nodes mostly sit in `column`; kinds with no nodes go by role (`entry`→entry, `orchestration`→logic, `data-access`→data, else logic).
  - `COLUMN_LABEL: Record<'entry' | 'logic' | 'data', string>` in `roles.ts`.

- [ ] **Step 1: Write the failing tests** (rewrite the lane-based cases in `layout.test.ts`):
  - three columns at `x = 0, LANE_W, 2 * LANE_W`, labels `Entry`, `Logic`, `Data`, no `Unassigned` column even when a node has `lane: null`;
  - a node is placed in the column given by `node.column`, not by its lane;
  - cell order: interfaces first, then lane order (`Service` before `Handler` before `Policy` when lanes list them so), then name;
  - a planned row gets exactly three slots, one per column, each below that cell's last node, with `kinds` from `kindsOfColumn` (e.g. Logic → `['Service', 'Handler', 'Policy']` for the FolderApi lanes).

- [ ] **Step 2: Run to verify they fail**

Run: `cd apps/web && npx vitest run test/layout.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** in `layout.ts` (cells keyed by `row × columnIndex`; row height from the tallest cell plus one slot row for planned rows).

- [ ] **Step 4: Run to verify they pass**

Run: `cd apps/web && npx vitest run`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add apps/web/lib apps/web/test
git commit -m "feat(web): three-column layout with per-column add slots"
```

---

### Task 6: Map, slot menu and inspector UI

**Files:**
- Modify: `apps/web/components/MapView.tsx`, `apps/web/components/Inspector.tsx`, `apps/web/lib/api.ts`, `apps/web/app/page.tsx`, `apps/web/app/globals.css` (or the stylesheet the components use)

**Interfaces:**
- Consumes: layout `LayoutColumn`/`Slot` (Task 5); `PUT /api/columns` (Task 4).
- Produces: `setColumn(typeId: string, column: 'entry' | 'logic' | 'data' | null): Promise<MapState>` in `api.ts` (sends the app header; throws `Error(body.error)` on non-2xx).

- [ ] **Step 1: Implement the map view.** Column headers show `label` with the role colour; node cards show their kind tag (`node.kind ?? 'Unassigned'`); slot nodes render "+ Add…" and, when clicked, a small menu listing `slot.kinds` — picking one calls the existing `onAddComponent(slug, kind)`; Escape or clicking elsewhere closes it. A slot with one kind adds it directly.

- [ ] **Step 2: Implement the inspector.** Under the subtitle: "Column: {label} — {columnReason}". A select "Move to" (Entry / Logic / Data, current selected) calls `setColumn(node.id, column)`; when `node.columnOverridden`, a "Reset to computed" button calls `setColumn(node.id, null)`. Planned nodes (`planned !== null`) show the column line without the controls. Errors show inline with the existing `ErrorText`; a 409 "Re-analyze once…" message also shows a Re-analyze button wired to the page's existing re-analyze handler (pass it down as a prop).

- [ ] **Step 3: Wire the page.** `page.tsx` passes an `onMapState(state)` callback to the inspector that calls the same `setState` the polling uses, so the map updates from `setColumn`'s response.

- [ ] **Step 4: Build and run the web and CLI suites**

Run: `npm run build && (cd apps/web && npx vitest run) && (cd apps/cli && npx vitest run)`
Expected: build succeeds, all pass.

- [ ] **Step 5: Verify in the browser** on FolderApi: `node apps/cli/dist/index.js fixtures/dotnet/FolderApi --no-open --port 4401`, open `http://127.0.0.1:4401`. Expected: three columns; `OrderDto` and `CancelOrderCommand` in Entry; `Order`, `OrderPolicy`, `CancelOrderHandler` in Logic; `AppDb` and repositories in Data; selecting `OrderDto` shows "Column: Entry — Entry: in OrdersController.Get"; "Move to Logic" moves it within a second and adds `"columns"` to `fixtures/dotnet/FolderApi/.planner/conventions.json`; "Reset to computed" moves it back; "New slice" → a planned row with three "+ Add…" slots whose Logic menu lists Service, Handler, Policy.

- [ ] **Step 6: Commit**

```bash
git add apps/web
git commit -m "feat(web): column headers, add menu and move-to-column in the inspector"
```
