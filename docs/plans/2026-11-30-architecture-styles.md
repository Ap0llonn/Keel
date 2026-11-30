# Architecture Styles and Rules Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a repo be drawn and checked in its own architecture style (layered, Clean Architecture, vertical slices), with styles defined as JSON data and rule violations shown on the map, in the inspector and in the MCP brief.

**Architecture:** Core gains a `styles/` module: a Zod schema, three built-in JSON styles, detection, placement (style columns on top of today's computed Entry/Logic/Data "layer"), row sources (name-based slices or feature folders) and a rule checker. `buildArchitectureMap` uses the conventions' style and emits `style`, `styles`, `columns` (objects), `violations`; map schema 6. The CLI server adds `PUT /api/style`; the web app reads columns from the map and shows the style menu, violation counter, red edges and inspector section.

**Tech Stack:** TypeScript, Zod 4, Vitest, Next.js 16 / @xyflow/react 12, node:http.

**Spec:** `docs/specs/2026-11-30-architecture-styles-design.md`

## Global Constraints

- Core stays pure: no fs, no network. Styles are imported JSON (`import data from './clean.json' with { type: 'json' }`, as `profiles/schema.ts` does).
- `MAP_SCHEMA_VERSION` 5 → 6. `conventions.json` keeps `schemaVersion: 1`.
- Built-in style ids, exactly: `layered`, `clean`, `vertical-slices`. Detection order: `clean`, then `vertical-slices`, else `layered`.
- Clean columns, in order: `presentation` (Presentation), `application` (Application), `domain` (Domain), `infrastructure` (Infrastructure). Layered and vertical-slices columns: `entry` (Entry), `logic` (Logic), `data` (Data).
- Clean rules: presentation → application, domain; application → domain; domain → nothing; infrastructure → application, domain. Vertical slices: no column rules, `rowsIndependent: true`. Layered: no rules at all.
- Violation messages, exactly: column rule `"<FromLabel> must not depend on <ToLabel>: <FromName> <verb> <ToName>"`; rows rule `"Slices must not depend on each other: <FromName> <verb> <ToName> (<ToRow>)"`. Verb per edge kind: uses → `uses`, implements → `implements`, inherits → `inherits from`, dispatches → `dispatches to`. Names are type display names (generic arity shown as `<T>`, via `displayTypeName`).
- Only edges between two analysed map nodes are checked; rows "Shared" and "Other" never take part in a rows violation.
- Overrides are stored per style: `conventions.columns: Record<styleId, Record<typeIdOrName, columnId>>`. The legacy flat form (values are strings) is read as `{ layered: <flat> }`.
- Vertical-slices rows: folder right under a feature root (`Features`, `Modules`, `Slices`); types under `Shared`/`Common` → row `Shared`; others → `Other`. Row names are the folder names as written.
- Every commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A repo with existing flat `columns` overrides that detection now calls `clean`: the overrides must not vanish from the file, and a diagnostic must say they do not apply.
2. A hand-edited `conventions.json` with `architecture.style` naming an unknown style: the map must fall back to `layered` with a diagnostic, not crash.
3. A Clean repo where an interface sits in Application and its only class in Infrastructure: two cards with an `implements` link, no violation (infrastructure → application is allowed).
4. Planned nodes and "not in the map" placeholders: never produce violations, never crash on a column id the style lacks.
5. Switching style in the header while a plan is open: planned components land in a column of the new style (by `planRoles`), and the "+" slots match the new columns.

Tests for each are named in the owning task (Tasks 2, 6, 6, 7, 9).

---

### Task 1: Style schema and built-in styles

**Files:**
- Create: `packages/core/src/styles/schema.ts`, `packages/core/src/styles/layered.json`, `packages/core/src/styles/clean.json`, `packages/core/src/styles/vertical-slices.json`
- Modify: `packages/core/src/index.ts` (export `./styles/schema.js`)
- Test: `packages/core/test/styles.test.ts`

**Interfaces:**
- Produces:
  ```ts
  type LayerColumn = 'entry' | 'logic' | 'data';           // re-exported from map/columns (Task 3 renames Column)
  interface Matcher { project?: string; namespace?: string; file?: string; layer?: LayerColumn }  // regex strings
  interface StyleColumn { id: string; label: string; subtitle: string | null; role: 'entry' | 'orchestration' | 'data-access' | 'model';
                          place: Matcher[]; fallbackFromLayer: LayerColumn | null; planRoles: Role[] }
  interface StyleRows { source: 'slices' } | { source: 'folders'; featureRoots: string[]; sharedRoots: string[] }
  interface StyleRules { columns: Record<string, string[]> | null; rowsIndependent: boolean }
  interface StyleDetect { projects?: string[]; folders?: string[]; minMatches: number }
  interface Style { id: string; displayName: string; columns: StyleColumn[]; rows: StyleRows; rules: StyleRules; detect: StyleDetect | null }
  const STYLES: readonly Style[];                 // order: clean, vertical-slices, layered
  const DEFAULT_STYLE_ID = 'layered';
  function styleById(id: string): Style | undefined;
  function parseStyle(json: unknown): Style;      // throws with a readable message
  ```
- `role` drives the column colour (Clean domain → `model`). JSON contents per the spec's Data section, plus `role`, `subtitle` (null where the spec has none), `fallbackFromLayer: null` where absent, and `detect: null` for layered.

- [ ] **Step 1: Write failing tests** in `styles.test.ts`:
  - `STYLES.map(s => s.id)` equals `['clean', 'vertical-slices', 'layered']`.
  - `styleById('clean')!.columns.map(c => c.id)` equals `['presentation', 'application', 'domain', 'infrastructure']`; `rules.columns.domain` equals `[]`.
  - `styleById('layered')!.rules` equals `{ columns: null, rowsIndependent: false }`; `detect` is null.
  - `parseStyle` throws on a style whose `rules.columns` names column `"ui"` that it does not define, with a message containing `ui`.
  - `parseStyle` throws on an invalid regex in a matcher.
- [ ] **Step 2:** `npm test -w packages/core -- styles` → FAIL (module missing).
- [ ] **Step 3:** Implement the schema (Zod, `.superRefine` for unknown column ids and regex compilation) and the three JSON files; `STYLES` parses each file at module load.
- [ ] **Step 4:** `npm test -w packages/core -- styles` → PASS.
- [ ] **Step 5:** Commit `feat(core): architecture style schema and built-in styles`.

### Task 2: Conventions — chosen style, per-style overrides, detection

**Files:**
- Modify: `packages/core/src/conventions/schema.ts`, `packages/core/src/conventions/infer.ts`, `packages/core/src/conventions/merge.ts`
- Create: `packages/core/src/styles/detect.ts`, `packages/core/src/styles/overrides.ts`
- Test: `packages/core/test/styles.test.ts` (detection, overrides), `packages/core/test/conventions.test.ts` (merge)

**Interfaces:**
- Consumes: `STYLES`, `styleById` (Task 1).
- Produces:
  ```ts
  // Conventions gains:
  architecture?: { style: string; source: 'detected' | 'user-edited' };
  columns?: Record<string, Record<string, string>> | Record<string, string>;   // legacy flat form accepted on read
  function detectStyle(facts: FactsDocument): string;                        // a style id
  function overridesByStyle(conventions: Conventions): Record<string, Record<string, string>>;  // normalised
  function withOverride(conventions: Conventions, styleId: string, key: string, column: string | null): Conventions; // writes normalised form
  ```
- `inferConventions` sets `architecture: { style: detectStyle(facts), source: 'detected' }`.
- `mergeConventions(previous, fresh)`: keeps `previous.architecture` when its source is `user-edited`, otherwise takes fresh; keeps `previous.columns` as written (unchanged behaviour).

- [ ] **Step 1: Write failing tests:**
  - `detectStyle` on `chainTypes()` facts (projects `CleanApi.Api`, `.Application`, `.Domain`, `.Infrastructure`) → `'clean'`; on `folderAppFacts()` → `'vertical-slices'`; on facts with one project `App` and files at the root → `'layered'`.
  - `overridesByStyle({ ...c, columns: { OrderDto: 'entry' } })` → `{ layered: { OrderDto: 'entry' } }`; on the nested form returns it unchanged; on `columns: 'x'` (hand-broken) → `{}`.
  - `withOverride(legacyFlat, 'clean', 'T', 'domain').columns` → `{ layered: { OrderDto: 'entry' }, clean: { T: 'domain' } }`; `withOverride(..., null)` deletes the key and drops an empty style entry.
  - merge: previous `architecture: { style: 'clean', source: 'user-edited' }` + fresh `detected` `layered` → keeps clean; previous `detected` → takes fresh.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Detection: for each style in `STYLES` with `detect`, count distinct project names matching any `projects` regex, plus type files matching any `folders` regex; first with count ≥ `minMatches` wins.
- [ ] **Step 4:** `npm test -w packages/core` → PASS (all core tests).
- [ ] **Step 5:** Commit `feat(core): chosen architecture style and per-style column overrides in conventions`.

### Task 3: Placement in a style's columns

**Files:**
- Modify: `packages/core/src/map/columns.ts`
- Create: `packages/core/src/styles/place.ts`
- Test: `packages/core/test/styles.test.ts`, update `packages/core/test/columns.test.ts`

**Interfaces:**
- Consumes: Task 1 types, `overridesByStyle` (Task 2).
- Produces:
  - In `columns.ts`: rename `Column` → `LayerColumn`, `COLUMNS` → `LAYER_COLUMNS`, `isColumn` → `isLayerColumn`. `placeColumns(facts, graph, clusters, conventions, profile, overrides: Record<string, string>)` takes overrides explicitly instead of reading `conventions.columns`; values that are not layer columns produce the existing warning.
  - ```ts
    interface StylePlacement { column: string; reason: string; overridden: boolean; overrideKey?: string }
    function placeInStyle(style: Style, types: TypeFact[], layer: Map<string, ColumnPlacement>,
                          overrides: Record<string, string>, typeIds: ReadonlySet<string>): { placements: Map<string, StylePlacement>; warnings: string[] };
    ```
- Order inside `placeInStyle`: override (id key, then name key; value must be a column id of the style, else warning `conventions.json: columns.<style>.<key>: <value> is not a column of <displayName>`) → first column whose `place` has a matcher with all keys matching → column whose `fallbackFromLayer` equals the type's layer → first column.
- Reasons: matcher `"<Label>: project <project>"` / `"<Label>: namespace <ns>"` / `"<Label>: file <file>"`; layer matcher keeps the layer's own reason unchanged (so layered/vertical-slices reasons are today's); fallback `"<Label>: computed <LayerLabel> (no <Style> rule matched)"`; override `"<Label>: set in conventions.json"` (+ ` (<key>)` for name keys).
- `buildMap` passes the style's overrides into `placeColumns` only when every column id of the style is a layer column (layered, vertical-slices), else `{}` (so Clean overrides apply in `placeInStyle` only).

- [ ] **Step 1: Write failing tests** (`chainTypes()` facts, style `clean`): `OrdersController`-like `UsersController` → `presentation` with reason `Presentation: project CleanApi.Api`; `UserSupervisor` and `IUserRepository` → `application`; `User` → `domain`; `UserRepository` → `infrastructure`. A type in project `CleanApi.Tools` with layer `logic` → `application` with reason containing `no Clean Architecture rule matched`. Override `{ User: 'infrastructure' }` → infrastructure, `overridden: true`. Override `{ User: 'data' }` under clean → ignored + warning containing `data is not a column of Clean Architecture`. Under `layered`, every placement equals the layer placement (column and reason).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement; update existing `columns.test.ts` for the renames and the explicit `overrides` argument.
- [ ] **Step 4:** `npm test -w packages/core` → PASS.
- [ ] **Step 5:** Commit `feat(core): place types in a style's columns`.

### Task 4: Rows by style

**Files:**
- Create: `packages/core/src/styles/rows.ts`
- Test: `packages/core/test/styles.test.ts`

**Interfaces:**
- Produces: `SHARED_ROW = 'Shared'`; `function rowsInStyle(style: Style, types: TypeFact[], slices: DetectedSlice[]): { rowOf: Map<string, string>; rows: string[] }` — `rows` in order (slices as `detectSlices` returns them, or feature folders sorted by name, then `Shared` when used); types absent from `rowOf` go to `Other` (buildMap adds it).
- Folder rule: split the repo-relative `file` on `/`; the first segment equal (case-insensitive) to a feature root followed by at least one more folder segment gives the row (that next segment); a segment equal to a shared root gives `Shared`.

- [ ] **Step 1: Write failing tests:** `folderAppFacts()` + vertical-slices → rows `['Customers', 'Orders', 'Shared']`, `CancelOrderHandler` → `Orders`, `PricingService` → `Shared`, `AppDb` (Data/AppDb.cs) absent. `Features/Orders.cs` (file directly in the root, no folder) absent. Same facts + layered → rows equal the `detectSlices` names.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(core): rows from feature folders for vertical slices`.

### Task 5: Rule checker

**Files:**
- Create: `packages/core/src/styles/rules.ts`
- Test: `packages/core/test/styles.test.ts`

**Interfaces:**
- Produces:
  ```ts
  interface Violation { from: string; to: string; edgeKind: 'uses' | 'implements' | 'inherits' | 'dispatches'; rule: 'column' | 'rows'; message: string }
  function checkRules(style: Style, nodes: { id: string; name: string; row: string; column: string }[],
                      edges: { from: string; to: string; kind: Violation['edgeKind'] }[]): Violation[];
  ```
- Only edges whose both ends are in `nodes`. Column rule as in the spec; rows rule when `rowsIndependent` and both rows are neither `Shared` nor `Other` and differ. One edge can yield both. Order: edge order, column before rows. Messages per Global Constraints.

- [ ] **Step 1: Write failing tests:** clean: domain node `Order` uses infrastructure node `OrderRepository` → one violation, message `Domain must not depend on Infrastructure: Order uses OrderRepository`; infrastructure `OrderRepository` implements application `IOrderRepository` → none; presentation → infrastructure `inherits` → message with `inherits from`. vertical-slices: `CancelOrderHandler` (Orders) uses `CustomerRepository` (Customers) → `Slices must not depend on each other: CancelOrderHandler uses CustomerRepository (Customers)`; Orders → Shared → none; layered → always `[]`; an edge to an id not in nodes → none. Generic name `Repository`1` displays as `Repository<T>`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(core): check map edges against a style's rules`.

### Task 6: Map built in the chosen style (schema 6)

**Files:**
- Modify: `packages/core/src/map/buildMap.ts`, `packages/core/src/map/parseMap.ts`, `packages/core/src/index.ts` (export styles modules)
- Test: `packages/core/test/map.test.ts`, `packages/core/test/folderApp.test.ts`

**Interfaces:**
- Consumes: Tasks 1–5.
- Produces:
  ```ts
  MAP_SCHEMA_VERSION = 6
  interface MapColumn { id: string; label: string; subtitle: string | null; role: StyleColumn['role'] }
  ArchitectureMap += { style: { id: string; displayName: string; source: 'detected' | 'user-edited' };
                       styles: { id: string; displayName: string }[]; columns: MapColumn[]; violations: Violation[] }
  MapNode.column: string
  function resolveStyle(conventions: Conventions): { style: Style; warning: string | null };  // unknown id → layered + warning
  ```
- Style resolution: `conventions.architecture?.style` → `styleById`; absent → `layered`, source `detected`; unknown → `layered` + diagnostic `conventions.json: architecture.style: no style "<id>"; showing Layered`.
- Diagnostic when overrides exist only for other styles: `Column overrides saved for <OtherDisplayName> do not apply to <DisplayName>` (one per other style with entries).
- `parseMap` schema mirrors the new shape.

- [ ] **Step 1: Write failing tests:**
  - `chainTypes()` facts + conventions with `architecture: { style: 'clean', source: 'detected' }` → `map.columns.map(c => c.id)` = clean ids; `violations` `[]`; `IUserRepository` and `UserRepository` nodes have columns `application` and `infrastructure`.
  - Same facts with layered → `violations` `[]`, columns `entry/logic/data`, node columns equal today's (snapshot of `{id, column}` before the change, captured in the test as literals).
  - `folderAppFacts()` + vertical-slices → rows `Customers, Orders, Shared` (+ `Other` if any type has no row).
  - Unknown style `"hexagonal"` → style id `layered` and the diagnostic text above.
  - Legacy flat overrides + style clean → diagnostic `Column overrides saved for Layered do not apply to Clean Architecture`.
  - `parseArchitectureMap` round-trips a built map; rejects a schema-5 map.
- [ ] **Step 2:** FAIL. **Step 3:** Implement: placement (layer, then style), rows (style), nodes, edges as today, `checkRules` on nodes/edges. **Step 4:** `npm test -w packages/core` PASS.
- [ ] **Step 5:** Commit `feat(core): build the map in the repo's architecture style`.

### Task 7: Plans and brief in the style

**Files:**
- Modify: `packages/core/src/plan/mergeIntoMap.ts`, `packages/core/src/plan/details.ts`, `packages/core/src/plan/brief.ts`
- Test: `packages/core/test/planMerge.test.ts`, `packages/core/test/planBrief.test.ts`

**Interfaces:**
- Consumes: map from Task 6.
- Produces:
  - `plannedColumn(map, kind, conventions): string` — most existing nodes of that kind (ties → the style's first column whose `planRoles` include `orchestration`, else the middle column `columns[Math.floor(n/2)]`), else the first map column whose role list (look up the style by `map.style.id`) contains the kind's role, else the same tie column.
  - `planRow(map, sliceName): string` — the map row whose singular stem equals the plan slice's (`normalizeStem` from `naming.ts`), else `sliceName`. `mergeIntoMap` uses it for planned nodes' `row` and `plannedRows`.
  - `PlanDetails.violations: Violation[]` — map violations where `from` or `to` sits in `planRow(map, plan.slice)`.
  - Brief: new `## Architecture` section after the title block: `Style: <displayName>`, one line per column `- <Label>: <subtitle or roles>`, rules as sentences (`- Domain may depend on: nothing.`, `- Application may depend on: Domain.`, `- Slices must not depend on each other; shared code goes in Shared.`), then `### Current violations` with one `- <message>` per violation (omitted when none). Layered: `Style: Layered (no rules checked)` and the column lines only.
- [ ] **Step 1: Write failing tests:** planned `Repository` kind in a clean map → `infrastructure`; in layered → `data` (existing tests still pass with string columns); vertical-slices map with row `Orders` and plan slice `Order` → planned node row `Orders`; slice `Invoice` → `Invoice`. Planned nodes are not in `map.violations`. Brief for a clean map contains `Style: Clean Architecture` and `- Domain may depend on: nothing.`; a plan whose row has a violation lists its message under `### Current violations`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** `npm test -w packages/core` PASS.
- [ ] **Step 5:** Commit `feat(core): plans and the brief follow the architecture style`.

### Task 8: Server — style endpoint and per-style column moves

**Files:**
- Create: `apps/cli/src/server/styleRoute.ts`
- Modify: `apps/cli/src/server/columnRoutes.ts`, `apps/cli/src/server/httpServer.ts`
- Test: `apps/cli/test/columnRoutes.test.ts`, create `apps/cli/test/styleRoute.test.ts`

**Interfaces:**
- Consumes: `withOverride`, `resolveStyle`, `styleById`, `buildArchitectureMap`.
- Produces: `PUT /api/style { style: string }` → 400 `style must be one of clean, vertical-slices, layered` for unknown; same lock / 409 / 403 rules as `/api/columns`; writes `architecture: { style, source: 'user-edited' }`, rebuilds and writes the map, returns `controller.state()`. `PUT /api/columns` validates `column` against the current style's column ids (400 `column must be one of <ids> or null`) and writes with `withOverride` under the current style id.
- [ ] **Step 1: Write failing tests** (mirror the existing columnRoutes tests' setup): style switch to `clean` returns a state whose `map.style.id` is `clean` and whose conventions file has `source: 'user-edited'`; unknown style → 400; a column move under clean with `domain` writes `columns.clean[typeId] = 'domain'`; `entry` under clean → 400; legacy flat file + move under layered → file rewritten nested with both entries.
- [ ] **Step 2:** FAIL. **Step 3:** Implement (share `readBody` by moving it to a small `body.ts`). **Step 4:** `npm test -w apps/cli` PASS.
- [ ] **Step 5:** Commit `feat(cli): switch architecture style and move types within it`.

### Task 9: Web — style menu, columns from the map, violations

**Files:**
- Modify: `apps/web/lib/layout.ts`, `apps/web/lib/roles.ts`, `apps/web/lib/api.ts`, `apps/web/lib/pairs.ts`, `apps/web/lib/flow.ts`, `apps/web/components/Header.tsx`, `apps/web/components/MapView.tsx`, `apps/web/components/Inspector.tsx`, `apps/web/components/PlanInspector.tsx`, `apps/web/components/FlowView.tsx`, `apps/web/app/page.tsx`, `apps/web/app/globals.css`
- Create: `apps/web/lib/violations.ts`, `apps/web/components/ViolationsPanel.tsx`
- Test: `apps/web/test/layout.test.ts`, create `apps/web/test/violations.test.ts`

**Interfaces:**
- Consumes: map schema 6 (Task 6), `PUT /api/style` (Task 8).
- Produces:
  - `layoutMap` reads `map.columns` (id, label, role) instead of the hard-coded three; `LayoutColumn = { column: string; label: string; role: string; x: number }`; `kindsOfColumn(map, columnId)` unchanged in meaning. Remove `COLUMN_LABEL` and `COLUMN_ROLE`; colours come from `MapColumn.role`; labels from `map.columns`.
  - `setStyle(style: string): Promise<MapState>` and `setColumn(typeId, column: string | null)` in `api.ts`.
  - `violations.ts`: `violationKey(from, to, kind)`; `violationIndex(map): Map<string, Violation[]>` keyed by edge key; `violationsOf(map, typeId): Violation[]`; `groupByRule(violations)`.
  - MapView: an edge whose real endpoints (via `originOf`) have a violation gets class `violation` and its messages as the edge label tooltip; copies (shared cards) keep it.
  - Header: a `<select>` of `map.styles` showing `map.style.id` (calls `setStyle`, disabled while analyzing), and a "N violations" button (hidden at 0) toggling `ViolationsPanel`, which lists messages grouped by rule; clicking one calls `onSelect(from)`.
  - Inspector: column line uses the map's column label; "Move to" lists `map.columns`; a "Violations" section lists `violationsOf(map, node.id)` messages (absent when empty).
- [ ] **Step 1: Write failing tests:** layout with a 4-column map (clean ids) gives 4 `LayoutColumn`s at `x = i * LANE_W` in map order with labels from the map; `kindsOfColumn(cleanMap, 'infrastructure')` contains `Repository`; `violationIndex` keys a violation by `from>to>kind`; `violationsOf` returns violations where the type is `from` or `to`; `groupByRule` returns `column` group before `rows`.
- [ ] **Step 2:** `npm test -w apps/web` → FAIL. **Step 3:** Implement; red edge style in `globals.css` (`.react-flow__edge.violation path { stroke: var(--danger) }`, define `--danger` in both themes if absent). **Step 4:** `npm test -w apps/web` and `npm run build` → PASS.
- [ ] **Step 5:** Check in the browser: `node apps/cli/dist/index.js serve fixtures/dotnet/CleanApi --port 4519 --no-open` → header shows "Clean Architecture", four columns, no violation counter; switch to Vertical slices → three columns; switch back. FolderApi on 4520 → "Vertical slices", rows Customers / Orders / Shared. Stop both servers.
- [ ] **Step 6:** Commit `feat(web): architecture style menu, style columns and violations`.

### Task 10: Whole-suite check

- [ ] **Step 1:** `npm run build && npm test` → all workspaces pass; `dotnet test analyzers/dotnet/Keel.Analyzer.Tests` unaffected (run only if any analyzer file changed — none should).
- [ ] **Step 2:** Re-analyze both fixtures once (`node apps/cli/dist/index.js analyze fixtures/dotnet/CleanApi` and FolderApi) and check `.keel/conventions.json` shows the detected `architecture`.
