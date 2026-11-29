# Slice Planner — Milestone 3: Planning a New Slice on the Map — Design

*Date: 2026-11-29. Status: approved. Extends `2026-11-29-slice-planner-design.md` (§5.4 Canvas, §5.5 Plan file, §6 milestone 3) and `2026-11-29-m2-map-view-design.md`.*

## Intent

The user plans a new vertical slice directly on the architecture map, in the repo's own vocabulary, and the plan is saved in the repo as it grows. Nothing touches source code: code is produced later, only after a human clicks "Start implementation" (milestone 4) or an AI acts through MCP (milestone 5).

Why: portfolio project the author also wants to use daily at work. Planning "an Order slice with Get/List/Create" should take a minute and follow the repo's existing conventions without the user retyping them.

## Goals

1. **New slice** button on the map: user enters a slice name (e.g. `Order`) and ticks CRUD operations (Get, List, Create, Update, Delete). A new row appears **below the existing slice rows** (above "Other") holding the repo's slice chain (from `conventions.sliceTemplate`) as **planned** components, already containing methods for the ticked operations.
2. Planned components are visually distinct (dashed border, "planned" tag) from real ones.
3. Edit the plan on the map:
   - Rename the slice; rename a component; add/remove a component of any lane kind in the planned row; delete the plan.
   - Edit methods in the inspector: name, parameters (name + type), return type, intent note; add / remove.
   - Edit model properties (name + type) on planned model-role components (e.g. `OrderDto`).
   - Connect a planned component to another planned component **or to an existing type** (e.g. `OrderSupervisor → UserRepository`), with an optional payload type on the connection.
   - Plan new methods on an **existing** component; it then appears in the plan as an `existing` reference.
4. **Focus mode** toggle: hides every row except the plan's row, plus the existing types the plan connects to or plans methods on.
5. Plans are **autosaved** to `.planner/plans/<slug>.json` shortly after each change; a header indicator shows "Saving… / Saved / Save failed". Plans reload when the app opens and show on the map.
6. For every planned component the inspector shows the **target names and files** derived from conventions (e.g. `IOrderSupervisor` in `src/CleanApi.Application/Supervisors/IOrderSupervisor.cs`) — display only, nothing written.

**Non-goals:** generating files, wiring steps, prompt export (M4); MCP and status detection (M5); free-form canvas (later); undo/redo; multi-user editing.

**Anti-goals:** the app writing anything outside `.planner/plans/` in this milestone; a plan that silently loses edits; presets that ignore the repo's naming and impose a generic one.

## Constraints

- Business logic lives in `packages/core` (pure, no I/O) so a desktop or hosted shell can reuse it. Plan schema, preset expansion, naming inference, target derivation, and all edit operations are core functions.
- Plan files are plain JSON, committed with the repo (unlike `map.json`, which stays ignored).
- Same server guards as M2: loopback host check; every mutating request needs the `x-slice-planner: 1` header.
- Re-analysis never modifies plans.

## Approaches (chosen: A)

| | Approach | Trade-off |
|---|---|---|
| **A** | **Edit operations are pure core functions run in the browser; the whole plan is autosaved (debounced) with `PUT`, validated by the server before writing.** | Instant editing; one place for edit rules, reused server-side by MCP in M5. Concurrent writers (another tool, git, or the AI later) are detected with a content hash and the user picks which version wins. |
| B | Browser sends commands; server applies every edit | Best for concurrent AI + human edits, but most work and a round trip per keystroke. |
| C | Browser edits, explicit Save button | Simplest; risks lost work and conflicts with M5's live updates. |

Also decided with the user: plan **on the map** (new row + focus mode) now; the free-form canvas is a later milestone.

## Design

### Plan model (`packages/core/src/plan/`)

```
Plan {
  schemaVersion: 1
  baseHash: string | null       // hash of the file this plan was loaded from (not written to disk)
  slice: string                 // "Order" — PascalCase C# identifier
  createdAt, updatedAt: string  // ISO
  components: PlanComponent[]
  connections: { id, from: string, to: string, payload: string | null }[]
                                // from/to = PlanComponent.id, or an existing map node id
}
PlanComponent {
  id: string                    // stable, generated (e.g. "c1")
  origin: 'new' | 'existing'
  kind: string                  // conventions kind, e.g. "Supervisor"
  name: string                  // new: class name ("OrderSupervisor"); existing: map node id
  methods: PlannedMethod[]
  properties: { name, type }[]  // used by model-role kinds; empty otherwise
  status: 'planned'             // M5 extends the status model
}
PlannedMethod { id, name, params: { name, type }[], returnType: string, note: string, status: 'planned' }
```

- Zod schema `PlanSchema`, `parsePlan(json)` throws `PlanValidationError` listing the problems.
- Slug: slice name in kebab-case → `.planner/plans/order.json`. Renaming the slice renames the file (server deletes the old one after writing the new one).
- Identifiers (slice, component, method, parameter, property names) are validated as C# identifiers; types are free text (generic syntax allowed).
- Interface pairing is not stored: a `new` component whose kind has an `interfacePattern` implies its interface; methods are planned once and belong to both. On the map a planned paired component is **one node** showing both names (`IOrderSupervisor / OrderSupervisor`).
- **Existing paired types:** an `existing` component and any connection to an existing paired type store the **class** node id, whichever of the two nodes the user clicked or dropped on. Methods planned on it belong to interface and class. When the class node is missing but the interface exists (or the type is unpaired), the id of the node that exists is stored.
- **Change detection:** instead of a revision counter, each plan carries `baseHash`, the SHA-256 of the file content the browser last loaded (`null` for a new plan). The server compares it with the file on disk, so hand edits, `git pull` and branch switches are detected too. (`revision` is dropped from the model.)

### Preset expansion: `createSlicePlan(slice, ops, map, conventions) → Plan`

- Chain = `conventions.sliceTemplate` kinds in order; one `new` component per kind, named with that kind's `classPattern` (`{Name}` → `Order`, `{Names}` → `Orders`).
- Connections follow the chain order (entry → orchestration → data-access), each model-role component connected from the components that return or accept it.
- Each `new` component also stores `stem` (the slice name it was created for, e.g. `Order`), used to rename it when the slice is renamed.
- Methods per component per ticked op come from **operation naming inference**:
  - `inferOperationNaming(map, conventions)` scans methods on existing nodes of each kind and classifies them by verb:
    Get = `Get|Find|Read|Fetch` (single id param), List = `GetAll|List|Search|Find…s`, Create = `Create|Add|Insert|Post`, Update = `Update|Edit|Put|Patch`, Delete = `Delete|Remove`.
  - For each (kind, op) the most frequent name pattern wins, with its signature: the slice's stem is substituted (`UserDto → OrderDto`, `User → Order`, `Users → Orders`), parameter names kept.
  - Fallback when the kind has no example for an op follows **the kind's own existing style first**: the `Async` suffix is used only if the kind's existing methods use it (controllers named `Get`/`Create` get `List`, not `ListAsync`), and the returned type follows what the kind's existing methods return (entity `Order` for a repository returning `Product?`, Dto otherwise). Only when the kind has no methods at all: `Async` if `asyncMethods`, entity for the data-access role, Dto otherwise. Default signatures by op (shown with Dto): Get `(int id) → Task<{Name}Dto?>`, List `() → Task<IReadOnlyList<{Name}Dto>>`, Create `({Name}Dto dto) → Task<{Name}Dto>`, Update `(int id, {Name}Dto dto) → Task`, Delete `(int id) → Task`. The Dto name uses the model kind present in the template, if any.
- Model-role components get default properties `Id: int` and `Name: string` (copied from the closest existing model if the repo has one with a matching shape).
- Without a slice template (repo with no detected slice), the dialog explains it and the user starts with an empty planned row and adds components manually.

### Edit operations (core, pure, `(plan, args) → plan`)

`renameSlice` (also renames components whose name still follows `classPattern` with the old stem, and substitutes the old stem in method signatures and property types, e.g. `Task<OrderDto>` → `Task<InvoiceDto>`), `addComponent, removeComponent (also drops its connections), renameComponent, addMethod, updateMethod, removeMethod, setProperties, connect, disconnect, planMethodOnExisting (adds or reuses an existing-origin component)`. Each validates its input and throws `PlanEditError` with a user-readable message; the UI shows it inline.

### Target derivation: `deriveTargets(component, plan, conventions) → { className, interfaceName | null, file, interfaceFile | null, namespace }`

From the kind's `naming` and `placement` / `interfacePlacement` patterns. The interface name is found by reverse-matching the component's class name against `classPattern` (`OrderService` with `{Name}Supervisor` doesn't match); when it doesn't match, the interface is `I` + class name. The file name is the class (or interface) name + `.cs`. Display only in M3; M4 generator consumes it.

### Map integration (`apps/web`)

- `mergePlansIntoMap(map, plans)` (core) returns an extended map: one row per plan named after the slice, placed after detected slice rows and before "Other"; planned nodes carry `planned: true` and the plan's component id; plan connections become edges (`kind: 'planned'`, dashed).
- Existing components with planned methods get a small "+N planned" badge.
- Existing references whose node no longer exists after re-analysis show a "missing" warning in the inspector; the plan keeps them.
- Focus mode: header toggle, enabled when a plan is selected. Hidden rows collapse; kept existing nodes stay in their own row (rows with no visible node collapse).
- Adding a component: a "+" at the bottom of **every** lane cell of the planned row (a lane can hold several planned components, e.g. a second Dto `CreateOrderRequest`).
- Connecting: drag from a planned node's handle to any node.

### Server (`apps/cli/src/server/`)

- `GET /api/plans` → `{ plans: (Plan & { hash })[], errors: [{ file, message }] }` (invalid files reported, never dropped silently).
- `PUT /api/plans/:slug` (header required) → validates with `parsePlan`; if the file exists and its hash ≠ `baseHash` (or the file exists and `baseHash` is null) → `409` with the current plan; else writes and returns the plan with its new hash. `?force=1` skips the check.
- `DELETE /api/plans/:slug` (header required).
- Slug validated against `^[a-z0-9-]+$` (no path traversal). Writes are atomic (temp file + rename).
- Adapter `planStore.ts`: `listPlans(repoRoot)`, `writePlan(repoRoot, plan, previousSlug?)`, `deletePlan(repoRoot, slug)`.

### Autosave

UI keeps the current plan in state, applies core edits, and saves 500 ms after the last change (and immediately on component add/remove). Indicator in the header. On save failure, edits stay in the browser and retry on the next change.
- The UI polls `GET /api/plans` every 2 s (like the map in M2). Plans changed on disk with no unsaved browser edits are refreshed silently.
- On a 409 a dialog says "This plan changed outside the app" with two buttons: **Load the file version** (drops browser edits) and **Keep my version** (saves with `force=1`). Nothing is lost without the user choosing.

## Calls made by Claude (correct if wrong)

- Planned row sits below detected slices, above "Other".
- CRUD verb classification and fallback signatures as listed above; `int id` as the fallback key type.
- Methods on a paired component are planned once and apply to interface and class.
- Deleting a plan asks for confirmation; it deletes only the plan file.
- Planned paired components are one node; references to existing paired types store the class id (reviewer question 1).
- Several planned components per lane; interface name by reverse-matching the class pattern, else `I` + name; slice rename renames pattern-following names and signature types (question 2).
- Content hash instead of revision, 2 s polling, two-button conflict dialog (question 3).
- Preset fallbacks follow the kind's own existing style (question 4).
- No "Start implementation" button yet (it arrives with M4, so it never appears disabled).

## Left to the builder

- Exact visual styling of planned nodes, badges and the "+" cells.
- Inspector form layout for methods and properties.
- Id generation scheme for components, methods and connections.
- How focus mode animates or recenters the view.
