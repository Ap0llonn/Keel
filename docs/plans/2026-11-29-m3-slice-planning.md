# Slice Planner — Milestone 3: Planning a New Slice on the Map — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Plan a new slice on the architecture map (New slice + CRUD presets in the repo's naming, editing, focus mode) with plans autosaved to `.planner/plans/<slug>.json`, and no source code written.

**Architecture:** Core gains a `plan/` module: schema, preset expansion with operation-naming inference, pure edit operations, target derivation, and merging plans into the map. Adapters gain a plan store (content hash, atomic writes). The CLI server gains `/api/plans` routes. The web app keeps the plan in state, applies core edits, autosaves with conflict handling, and renders planned rows on the existing map. The spec's `baseHash` travels beside the plan (`StoredPlan.hash`, PUT body `baseHash`) rather than inside the `Plan` type, so the file on disk never contains it.

**Tech Stack:** existing (TypeScript 5, Zod 4, Vitest 5, Next 16 static export, React 19, @xyflow/react 12, node:http, node:crypto).

**Spec:** `docs/specs/2026-11-29-m3-slice-planning-design.md` (parents: `2026-11-29-m2-map-view-design.md`, `2026-11-29-slice-planner-design.md`).

## Global Constraints

- Core has no I/O. Everything testable without a browser lives in core or `apps/web/lib`.
- Nothing is written outside `.planner/plans/` in this milestone.
- Every mutating HTTP route requires header `x-slice-planner: 1` (403 otherwise); host guard unchanged.
- Plan files: `schemaVersion: 1`, pretty-printed JSON (2 spaces) + trailing newline, committed with the repo (not added to `.planner/.gitignore`).
- Slug: `^[a-z0-9-]+$`, kebab-case of the slice name (`OrderItem` → `order-item`).
- Identifiers (slice, component, method, parameter, property names): `^[A-Za-z_][A-Za-z0-9_]*$`. Types: non-empty free text.
- Autosave debounce 500 ms (immediate on component add/remove); plans poll every 2 s.
- Build order unchanged: core → adapters → web → cli. Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Slice name that collides** with a detected slice row (`User`) or an existing plan → `PlanEditError`, never a second row with the same name or an overwritten plan file. (Task 2 test.)
2. **Hand-edited or invalid plan file** → listed in `errors` by `GET /api/plans`, never overwritten by an autosave from a stale browser (hash mismatch → 409). (Task 5 test.)
3. **Slug path traversal** (`../x`, `%2e%2e`, uppercase) on PUT/DELETE → 400, nothing written. (Task 5 test.)
4. **Re-analysis removes a referenced existing type** → the plan keeps the reference; merged map marks it missing instead of crashing or dropping it. (Task 4 test.)
5. **Slice rename** writes the new file and removes the old one, and a rename to an already-used slug is refused. (Task 5 test.)

---

### Task 1: Plan schema and validation

**Files:**
- Create: `packages/core/src/plan/schema.ts`
- Modify: `packages/core/src/index.ts` (export `./plan/schema.js`)
- Test: `packages/core/test/planSchema.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export const PLAN_SCHEMA_VERSION = 1;
  export interface NamedType { name: string; type: string }
  export interface PlannedMethod { id: string; name: string; params: NamedType[]; returnType: string; note: string; status: 'planned' }
  export interface PlanComponent { id: string; origin: 'new' | 'existing'; kind: string; name: string;
    stem: string | null; methods: PlannedMethod[]; properties: NamedType[]; status: 'planned' }
  export interface PlanConnection { id: string; from: string; to: string; payload: string | null }
  export interface Plan { schemaVersion: 1; slice: string; createdAt: string; updatedAt: string;
    components: PlanComponent[]; connections: PlanConnection[] }
  export class PlanValidationError extends Error { problems: string[] }
  export function parsePlan(json: unknown): Plan;   // throws PlanValidationError
  export function sliceSlug(slice: string): string;
  export function isIdentifier(s: string): boolean;
  export function serializePlan(plan: Plan): string; // JSON 2-space + '\n'
  ```
- `name` of an `existing` component is the map node id; `stem` is null for existing components.

- [ ] **Step 1: Write failing tests**: `parsePlan` accepts a valid Order plan; rejects wrong `schemaVersion`, a non-identifier component name on a `new` component (`"Order Supervisor"`), a connection whose `from`/`to` is empty, duplicate component ids, and reports every problem (assert `problems.length >= 2` for a doc with two errors). `sliceSlug('OrderItem') === 'order-item'`, `sliceSlug('Order') === 'order'`, `sliceSlug('HTTPLog') === 'http-log'`. `serializePlan` ends with `'\n'` and round-trips through `parsePlan`.
- [ ] **Step 2: Run** `npx vitest run packages/core/test/planSchema.test.ts` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** with Zod 4; connection endpoints are any non-empty string (existing ids are checked against the map elsewhere).
- [ ] **Step 4: Run** same command — Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): plan schema`.

### Task 2: Operation naming inference and preset expansion

**Files:**
- Create: `packages/core/src/plan/operations.ts`, `packages/core/src/plan/createSlicePlan.ts`, `packages/core/src/plan/errors.ts`, `packages/core/src/plan/words.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/test/planPresets.test.ts`

**Interfaces:**
- Consumes: Task 1 types; `ArchitectureMap`, `MapNode` (`buildMap.ts`); `Conventions` (`conventions/schema.ts`).
- Produces:
  ```ts
  export type CrudOp = 'get' | 'list' | 'create' | 'update' | 'delete';
  export class PlanEditError extends Error {}
  export function pluralize(word: string): string;        // Order→Orders, Category→Categories, Box→Boxes
  export function substituteStem(text: string, from: string, to: string): string;
  export interface OperationSignature { name: string; params: NamedType[]; returnType: string }
  export type OperationNaming = Record<string /*kind*/, Partial<Record<CrudOp, OperationSignature & { sourceStem: string }>>>;
  export function inferOperationNaming(map: ArchitectureMap, conventions: Conventions): OperationNaming;
  export function createSlicePlan(input: { slice: string; ops: CrudOp[]; now: Date },
    map: ArchitectureMap, conventions: Conventions, existingPlans: Plan[]): Plan;
  ```

Rules (from the spec):
- Verb classification on the name without `Async`: get = `Get|Find|Read|Fetch` (+ optional `ById`) with exactly one parameter; list = `GetAll|List|Search|FindAll`, or a get-verb with zero parameters; create = `Create|Add|Insert|Post`; update = `Update|Edit|Put|Patch`; delete = `Delete|Remove`. Most frequent name per (kind, op) wins; ties → alphabetical.
- `substituteStem` replaces the plural first, then the singular, only at identifier starts followed by an uppercase letter, a non-identifier char, or end: `substituteStem('Task<UserDto?>', 'User', 'Order') === 'Task<OrderDto?>'`, `'IEnumerable<Users>'→'IEnumerable<Orders>'`, `'UserName'→'OrderName'`, `'Username'` unchanged (lowercase after the stem).
- The source stem of a method is the map row (slice) of the node it came from.
- Fallback per (kind, op) with no example, in this order:
  1. Name: op verb (`Get`, `List`, `Create`, `Update`, `Delete`) + `Async` iff most of the kind's existing method names end in `Async`; if the kind has no methods, iff the kind's `shape.asyncMethods`.
  2. Return type: if all of the kind's existing methods return the same type and it mentions no model-lane type (e.g. `Task<IActionResult>`), reuse it. Otherwise the model kind = the model-lane kind most often mentioned in the kind's existing return types; with no existing methods: the data-access role uses the model kind whose `classPattern` is `{Name}`, every other role the first other model kind in the template. Signatures by op with `M` = that model's class name for the slice: get `(int id) → M?`, list `() → IReadOnlyList<M>`, create `(M dto) → M` (param name `dto`, or `entity` when M is the `{Name}` model), update `(int id, M dto) → void`, delete `(int id) → void`; wrapped in `Task<…>` (`void` → `Task`) when async.
- Components: one `new` component per `sliceTemplate` step, `name` from `classPattern` (`{Name}`→slice, `{Names}`→`pluralize(slice)`), `stem` = slice. Non-model components get one method per ticked op; model components get properties copied from the first existing node of that kind (sorted by name), else `Id: int`, `Name: string`.
- Connections: consecutive non-model steps (Controller→Supervisor→Repository); then each model component is connected from every component whose planned signatures mention its class name.
- Errors (`PlanEditError`): slice not an identifier; slice equal (case-insensitive) to a map row or an existing plan's slice; no ops ticked is allowed. Without a `sliceTemplate`, returns a plan with no components.

- [ ] **Step 1: Write failing tests** using `buildArchitectureMap(chainFacts…)` from `test/fixtures.ts`, extended with controller methods `Get(int id): Task<IActionResult>` and `Create(UserDto dto): Task<IActionResult>`, supervisor `GetAsync(int id): Task<UserDto?>`, `CreateAsync(UserDto dto): Task<UserDto>`, repository `FindAsync(int id): Task<User?>`:
  - `pluralize` cases above; `substituteStem` cases above.
  - `inferOperationNaming`: Supervisor.get = `GetAsync(int id): Task<UserDto?>`, Repository.get = `FindAsync`.
  - `createSlicePlan({slice:'Order', ops:['get','list','create']})`: component names `OrdersController, OrderSupervisor, OrderRepository, OrderDto, Order`; supervisor methods `GetAsync(int id): Task<OrderDto?>`, `ListAsync(): Task<IReadOnlyList<OrderDto>>`, `CreateAsync(OrderDto dto): Task<OrderDto>`; controller methods `Get`, `List`, `Create`, all returning `Task<IActionResult>`; repository `FindAsync(int id): Task<Order?>` and `ListAsync(): Task<IReadOnlyList<Order>>`; connections Controller→Supervisor→Repository, Supervisor→OrderDto, Repository→Order.
  - `createSlicePlan({slice:'User'})` and a slice equal to an existing plan → throw `PlanEditError`.
- [ ] **Step 2: Run** `npx vitest run packages/core/test/planPresets.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** the four files.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): CRUD presets in the repo's naming`.

### Task 3: Edit operations and target derivation

**Files:**
- Create: `packages/core/src/plan/edit.ts`, `packages/core/src/plan/targets.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/test/planEdit.test.ts`, `packages/core/test/planTargets.test.ts`

**Interfaces:**
- Consumes: Tasks 1–2.
- Produces (all pure, return a new plan, bump `updatedAt` to `now`, throw `PlanEditError` with a user-readable message):
  ```ts
  export function canonicalTypeId(map: ArchitectureMap, nodeId: string): string; // interface → implementing class via 'implements' edge
  export function renameSlice(plan: Plan, slice: string, ctx: EditContext): Plan;
  export function addComponent(plan: Plan, kind: string, ctx: EditContext): Plan;  // name = classPattern with stem, "2","3"… if taken
  export function removeComponent(plan: Plan, componentId: string, ctx: EditContext): Plan;
  export function renameComponent(plan: Plan, componentId: string, name: string, ctx: EditContext): Plan;
  export function addMethod(plan: Plan, componentId: string, ctx: EditContext): Plan;  // "NewMethod", "NewMethod2"…
  export function updateMethod(plan: Plan, componentId: string, methodId: string, patch: Partial<Omit<PlannedMethod,'id'|'status'>>, ctx: EditContext): Plan;
  export function removeMethod(plan: Plan, componentId: string, methodId: string, ctx: EditContext): Plan;
  export function setProperties(plan: Plan, componentId: string, properties: NamedType[], ctx: EditContext): Plan;
  export function connect(plan: Plan, from: string, to: string, payload: string | null, ctx: EditContext): Plan;
  export function disconnect(plan: Plan, connectionId: string, ctx: EditContext): Plan;
  export function planMethodOnExisting(plan: Plan, nodeId: string, ctx: EditContext): Plan; // reuses the existing-origin component if present
  export interface EditContext { map: ArchitectureMap; conventions: Conventions; otherPlans: Plan[]; now: Date }
  export interface Targets { className: string; interfaceName: string | null; file: string; interfaceFile: string | null; namespace: string }
  export function deriveTargets(component: PlanComponent, conventions: Conventions): Targets | null; // null for existing
  ```
- `connect`/`planMethodOnExisting` store `canonicalTypeId` for existing ids; reject unknown ids, self-connections and duplicates.
- `renameSlice` renames components whose name equals `classPattern` applied to the old stem (updating `stem`), and runs `substituteStem(old, new)` over method params/return types and property types; same collision rules as Task 2.
- `removeComponent` also removes its connections.
- `deriveTargets`: interface name = `interfacePattern` applied to the stem recovered by reverse-matching `name` against `classPattern`; if no match, `I` + name; null when the kind has no `interfacePattern`. File = `placement.folderPattern + '/' + className + '.cs'` (interface uses `interfacePlacement ?? placement`); namespace = `placement.namespacePattern`.

- [ ] **Step 1: Write failing tests**: one test per operation's main behavior and its main error; `canonicalTypeId(map, 'I…IUserRepository') === '…UserRepository'`; connecting to the interface id stores the class id; renaming slice Order→Invoice renames `OrderSupervisor`→`InvoiceSupervisor`, leaves a renamed `OrderService` alone, and rewrites `Task<OrderDto?>`→`Task<InvoiceDto?>`; `deriveTargets` for `OrderSupervisor` → `IOrderSupervisor`, `src/CleanApi.Application/Supervisors/OrderSupervisor.cs`; for `OrderService` of kind Supervisor → `IOrderService`; for `OrdersController` → interface null.
- [ ] **Step 2: Run** `npx vitest run packages/core/test/planEdit.test.ts packages/core/test/planTargets.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): plan edit operations and targets`.

### Task 4: Merging plans into the map and focus mode

**Files:**
- Create: `packages/core/src/plan/mergeIntoMap.ts`
- Modify: `packages/core/src/index.ts`, `apps/web/lib/layout.ts` (accept `PlanningMap`), `apps/web/test/layout.test.ts`
- Test: `packages/core/test/planMerge.test.ts`

**Interfaces:**
- Consumes: Tasks 1–3, `ArchitectureMap`, `OTHER_ROW`.
- Produces:
  ```ts
  export interface PlanningNode extends MapNode {
    planned: { slug: string; componentId: string; interfaceName: string | null } | null;
    plannedMethodCount: number;   // planned methods on this node (new or existing)
    missing: boolean;             // existing reference not in the map
  }
  export interface PlanningEdge { from: string; to: string; kind: MapEdge['kind'] | 'planned'; payload?: string | null }
  export interface PlanningMap extends Omit<ArchitectureMap, 'nodes' | 'edges'> { nodes: PlanningNode[]; edges: PlanningEdge[] }
  export const plannedNodeId: (slug: string, componentId: string) => string; // "plan:<slug>:<componentId>"
  export function mergePlansIntoMap(map: ArchitectureMap, plans: Plan[], conventions: Conventions): PlanningMap;
  export function focusMap(pm: PlanningMap, slug: string): PlanningMap;
  ```
- One row per plan (plans sorted by slice), inserted after detected slice rows and before `Other`. Planned nodes: `lane = kind`, `row = slice`, `methods = []`, `file` = derived target file, `planned` set. Existing references whose id is missing from the map become a node in the plan's row with `missing: true`, `lane: null`.
- `focusMap` keeps the plan's row nodes, existing nodes the plan connects to or plans methods on, and edges between kept nodes; rows without kept nodes are dropped.
- `layoutMap(map: Pick<PlanningMap,'lanes'|'rows'|'nodes'>)`: also adds one extra empty slot height per lane cell in planned rows (room for the "+" button).

- [ ] **Step 1: Write failing tests**: merged rows `['Product','User','Order', 'Other']`; planned edge kinds; `plannedMethodCount` on an existing `UserRepository` with one planned method is 1; a plan referencing a removed type yields `missing: true` and no throw; `focusMap` keeps Order row + referenced `UserRepository`, drops `Product` row. Web: layout of a planned row is one slot taller than its fullest cell.
- [ ] **Step 2: Run** `npx vitest run packages/core/test/planMerge.test.ts apps/web/test/layout.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): plans on the map and focus mode`.

### Task 5: Plan store and `/api/plans`

**Files:**
- Create: `packages/adapters/src/planStore.ts`, `apps/cli/src/server/planRoutes.ts`
- Modify: `packages/adapters/src/index.ts`, `apps/cli/src/server/httpServer.ts` (route `/api/plans*`, pass `repoRoot`), `apps/cli/src/serveCommand.ts`
- Test: `packages/adapters/test/planStore.test.ts`, `apps/cli/test/planRoutes.test.ts`

**Interfaces:**
- Consumes: `parsePlan`, `serializePlan`, `sliceSlug`.
- Produces:
  ```ts
  export interface StoredPlan { plan: Plan; hash: string }               // hash = sha256 hex of file bytes
  export function listPlans(repoRoot: string): Promise<{ plans: StoredPlan[]; errors: { file: string; message: string }[] }>;
  export class PlanConflictError extends Error { current: StoredPlan | null }
  export function savePlan(repoRoot: string, plan: Plan, o: { baseHash: string | null; previousSlug?: string; force?: boolean }): Promise<StoredPlan>;
  export function deletePlan(repoRoot: string, slug: string): Promise<void>;
  ```
  HTTP: `GET /api/plans` → `{ plans: StoredPlan[], errors }`. `PUT /api/plans/:slug` body `{ plan, baseHash, previousSlug? }`, query `force=1` → 200 `StoredPlan` | 400 `{ error }` (invalid slug, body, or slug ≠ `sliceSlug(plan.slice)`) | 409 `{ error, current }`. `DELETE /api/plans/:slug` → 204. Mutating routes need the app header (403).
- `savePlan`: conflict when (file exists and `hash(file) !== baseHash`) or (file exists and `baseHash === null`), unless `force`. Rename (`previousSlug` set and different): conflict if the new slug's file exists; write new, then delete old. Atomic write: temp file in the same dir + `rename`. Creates `.planner/plans/`.

- [ ] **Step 1: Write failing tests** (temp dirs): save new → file + hash; save with stale `baseHash` → `PlanConflictError` with `current`; `force` overwrites; invalid JSON file shows in `errors`, not `plans`; rename writes new slug and removes old; rename onto an existing slug → conflict. Routes: 403 without header; 400 for `..%2Fx`, `Order`, `a/b`; 409 body includes `current`; GET returns saved plan with hash; DELETE removes the file.
- [ ] **Step 2: Run** `npx vitest run packages/adapters/test/planStore.test.ts apps/cli/test/planRoutes.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement**; body size limit 1 MB (413).
- [ ] **Step 4: Run** `npm test` — Expected: all workspaces PASS.
- [ ] **Step 5: Commit** `feat(cli): plan store and /api/plans`.

### Task 6: Plan session in the web app (state, autosave, conflicts)

**Files:**
- Create: `apps/web/lib/planSession.ts`, `apps/web/lib/plansApi.ts`, `apps/web/lib/usePlans.ts`
- Test: `apps/web/test/planSession.test.ts`

**Interfaces:**
- Consumes: Task 5 HTTP API, core edit ops.
- Produces:
  ```ts
  // pure reducer — all autosave/conflict decisions live here
  export type SaveStatus = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict';
  export interface PlanEntry { plan: Plan; hash: string | null; savedSlug: string | null; status: SaveStatus; conflict: StoredPlan | null }
  export type PlanEvent =
    | { type: 'loaded'; stored: StoredPlan[] }          // poll result
    | { type: 'edited'; slug: string; plan: Plan }      // slug = key before edit
    | { type: 'created'; plan: Plan }
    | { type: 'saveStarted'; slug: string } | { type: 'saved'; slug: string; stored: StoredPlan }
    | { type: 'saveFailed'; slug: string } | { type: 'conflict'; slug: string; current: StoredPlan | null }
    | { type: 'resolve'; slug: string; choice: 'theirs' | 'mine' } | { type: 'deleted'; slug: string };
  export function planReducer(s: Record<string, PlanEntry>, e: PlanEvent): Record<string, PlanEntry>;
  export function usePlans(): { entries: Record<string, PlanEntry>; edit(slug: string, fn: (p: Plan) => Plan): string | null /* error message */; create(p: Plan): void; remove(slug: string): Promise<void>; resolve(slug: string, choice: 'theirs'|'mine'): void; error: string | null };
  ```
- `loaded` replaces entries whose status is `saved` and whose hash differs; never touches `dirty`/`saving`/`conflict` entries; adds new files; drops `saved` entries whose file disappeared.
- `usePlans`: polls every 2 s; debounced save 500 ms after `edited`, immediate after `created` or a component add/remove; sends `previousSlug` when the slice was renamed; `resolve('mine')` saves with `force=1`.

- [ ] **Step 1: Write failing reducer tests** for: poll refresh of a clean plan; poll ignored for a dirty plan; edit → `dirty`; rename keeps entry under the new key with `savedSlug` = old; conflict → `conflict` with `current`; resolve theirs → plan replaced, `saved`; resolve mine → `dirty`.
- [ ] **Step 2: Run** `npx vitest run apps/web/test/planSession.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** the reducer, the API client (header on PUT/DELETE) and the hook.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): plan session with autosave and conflicts`.

### Task 7: Planning UI on the map

**Files:**
- Create: `apps/web/components/NewSliceDialog.tsx`, `apps/web/components/PlanInspector.tsx`, `apps/web/components/ConflictDialog.tsx`
- Modify: `apps/web/app/page.tsx`, `apps/web/components/MapView.tsx`, `apps/web/components/Header.tsx`, `apps/web/components/Inspector.tsx`, `apps/web/app/globals.css`, `README.md`

**Interfaces:**
- Consumes: Tasks 2–6.

Behavior (spec goals 1–6):
- Header: **New slice** button; plan selector (lists plans, selecting one selects it on the map); **Focus** toggle (enabled with a selected plan); save indicator `Saving… / Saved / Save failed`; plan file errors shown in the warnings list.
- New slice dialog: name input (live validation message from `createSlicePlan` errors), checkboxes Get/List/Create/Update/Delete (Get/List/Create ticked by default), note when there is no slice template.
- Map: page renders `mergePlansIntoMap` (or `focusMap` when focused); planned nodes dashed with a "planned" tag and `IName / Name` for paired kinds; `+N planned` badge on existing nodes; planned edges dashed; a "+" slot in every lane cell of a planned row (menu → `addComponent`); dragging from a planned node's handle to any node calls `connect`.
- PlanInspector (planned node selected): rename component; targets from `deriveTargets`; methods list (name, params as `type name` rows, return type, note; add/remove); properties editor for model kinds; connections list with payload input and remove; remove component; rename slice and delete plan (confirm) in a plan section.
- Inspector (existing node): **Plan new method** button (`planMethodOnExisting` on the selected plan; disabled without one) and its planned methods listed editable; `missing` warning for missing references.
- ConflictDialog: "This plan changed outside the app" with **Load the file version** / **Keep my version**.
- README: a "Planning a slice" section.

- [ ] **Step 1: Build** `npm run build` — Expected: success.
- [ ] **Step 2: Run** `npm test` — Expected: all PASS.
- [ ] **Step 3: Browser check** on `fixtures/dotnet/CleanApi` (`node apps/cli/dist/index.js fixtures/dotnet/CleanApi --no-open`): create Order with Get/List/Create → row appears below User with the Task 2 names; edit a method → `Saved` and file `.planner/plans/order.json` updated; connect `OrderSupervisor` → `IUserRepository` (stored as `UserRepository`); focus hides Product; rename slice to Invoice → `invoice.json` exists, `order.json` gone; hand-edit the file while a field is dirty → conflict dialog; delete plan. Expected: each as described.
- [ ] **Step 4: Commit** `feat(web): plan a new slice on the map`; then remove the fixture's `.planner/plans/` from the working tree (fixtures' `.planner/` is git-ignored).
