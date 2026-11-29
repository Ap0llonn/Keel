# Slice Planner — MCP Server and Plan Progress — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An AI agent reads a saved slice plan through a stdio MCP server (`slice-planner mcp`), gets a brief in the repo's conventions, and reports per-component/method status, which the map shows and the user can change.

**Architecture:**
- **Core:** status model, `setStatus`, `resolveStatusTarget`, `mergeStatusChanges`, `planDetails`, `buildBrief`, and folding in `mergePlansIntoMap`, all pure.
- **Adapters:** `updatePlan` (read, apply, save with retry) and `existingFiles`.
- **CLI:** wires `@modelcontextprotocol/sdk` (stdio) to them in `apps/cli/src/mcp/`.
- **Web:** status chips, status selects and an activity list. On a 409 caused only by status changes, the session merges silently.

**Tech Stack:** existing (TypeScript 5, Zod 4, Vitest 5, commander, node:http, Next 16 static export) + `@modelcontextprotocol/sdk@^1.32` (peer `zod ^3.25 || ^4.0`).

**Spec:** `docs/specs/2026-11-29-mcp-server-design.md` (parents: `2026-11-29-m3-slice-planning-design.md`, `2026-11-29-slice-planner-design.md`).

## Global Constraints

- Core has no I/O. Adapters touch files. `apps/cli/src/mcp/` only maps MCP calls to core and adapters.
- `PlanStatus = 'planned' | 'in_progress' | 'implemented' | 'done'`. Plans stay `schemaVersion: 1`, and `activity` defaults to `[]`, so every existing plan file and test fixture still parses.
- `activity` keeps the newest **200** entries.
- The agent (`by: 'agent'`) may set only `planned | in_progress | implemented`, and may not change an item whose status is `done`. The user may set anything.
- The MCP process writes only `.planner/plans/*.json`, never runs the analyzer, and writes nothing to stdout except protocol. Logs go to stderr.
- Slugs are validated with `^[a-z0-9-]+$` everywhere.
- New profile fields `templates.methodSignature` and `templates.param` are optional in `ProfileSchema` with **no Zod default** (a default would add them to every `conventions.json`); `formatSignature` falls back to `"{Return} {Name}({Params})"` and `"{Type} {Name}"`. With no override file, every existing conventions output stays byte-identical.
- Folding never changes a plan file.
- Build order: core → adapters → web → cli. Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Old plan file without `activity` and with `status: "planned"` everywhere:** it loads in the web app and over MCP, and gains `"activity": []` only on its next save. (Task 1 test.)
2. **Agent names a method shared by name on two components, or a name matching nothing:** `update_status` returns `isError` listing the candidate ids. It never updates the wrong item. (Task 1 `resolveStatusTarget` tests, Task 7 e2e.)
3. **User marks `done` while the agent reports `implemented` on the same item, between two polls:** after the merge the item stays `done`, and both activity entries are kept. (Task 2 test.)
4. **MCP started on a repo with no `.planner/map.json`, or one with an existing reference removed by re-analysis:** `get_plan` and `get_brief` still answer, with warnings, and list the item under "Not placeable". (Tasks 3 and 4 tests.)
5. **Re-analysis after implementation, when the plan's class `OrderSupervisor` now exists:** one node on the map, not two. Its planned connections attach to the real node with no duplicate edges, and a fully folded plan stays focusable. (Task 5 tests.)

---

### Task 1: Status model, `setStatus`, `resolveStatusTarget`

**Files:**
- Modify: `packages/core/src/plan/schema.ts` (types and Zod: `PlanStatusSchema` replaces both `z.literal('planned')`; `activity`)
- Create: `packages/core/src/plan/status.ts`; export from `packages/core/src/index.ts`
- Modify: `packages/core/src/plan/edit.ts`, `createSlicePlan.ts` (new objects get `activity: []` and keep `status: 'planned'`)
- Test: `packages/core/test/planStatus.test.ts`, `packages/core/test/planSchema.test.ts`

**Interfaces:**
- Produces:
  - `type PlanStatus`, `PLAN_STATUSES: readonly PlanStatus[]`
  - `interface ActivityEntry { at: string; by: 'agent' | 'user'; componentId: string; methodId: string | null; status: PlanStatus; note: string }`
  - `Plan.activity: ActivityEntry[]`; `PlanComponent.status` and `PlannedMethod.status` become `PlanStatus`
  - `ACTIVITY_LIMIT = 200`
  - `setStatus(plan: Plan, a: { componentId: string; methodId?: string | null; status: PlanStatus; note?: string; by: 'agent' | 'user'; at: Date }): Plan` (throws `PlanEditError`)
  - `resolveStatusTarget(plan: Plan, conventions: Conventions, component: string, method?: string): { componentId: string; methodId: string | null }` (throws `PlanEditError`)
  - `statusCounts(plan: Plan): Record<PlanStatus, number>`, counting components and methods together

- [ ] **Step 1: Write the failing tests.**
  - `planSchema.test.ts`:
    - A v1 plan without `activity` parses with `activity: []`.
    - `status: 'in_progress'` parses; `status: 'started'` fails, with the path `components.0.status`.
    - An `activity` entry with `by: 'robot'` fails.
  - `planStatus.test.ts`, using the `planFixture.ts` setup:
    - `setStatus(... by 'agent', status 'implemented', note 'builds')` sets the method's status, appends one entry with `methodId`, and sets `updatedAt` to `at`.
    - Setting the same status twice appends two entries.
    - With 200 entries present, one more keeps 200 and drops the oldest.
    - Agent + `done` throws a message containing `marks items done after review`. An agent change on a `done` item throws a message containing `ask them to reopen it`. The user can move `done` → `in_progress`.
    - An unknown component id or method id throws `PlanEditError`.
    - `resolveStatusTarget` accepts the component id `c2`, the class name `OrderSupervisor`, the interface name `IOrderSupervisor` (via `deriveTargets`), and for an existing component its node id or its short name.
    - For the method argument it accepts a method id or a method name. A method name found on two methods of one component throws, listing both ids. Without a method it returns `methodId: null`.
  - `statusCounts` on a fresh preset plan → all items `planned`.

- [ ] **Step 2: Run** `npm test -w packages/core -- planStatus planSchema`. Expected: FAIL.
- [ ] **Step 3: Implement** the schema change and `status.ts`. `resolveStatusTarget` matches in this order: id, then name. An ambiguous match is an error, never a guess.
- [ ] **Step 4: Run** `npm test -w packages/core`. Expected: all PASS. Update existing fixtures only where they construct plans by hand without `activity`, when TypeScript requires it.
- [ ] **Step 5: Commit** `feat(core): plan status model, setStatus and status targets`.

### Task 2: `mergeStatusChanges`

**Files:**
- Modify: `packages/core/src/plan/status.ts`
- Test: `packages/core/test/planStatusMerge.test.ts`

**Interfaces:**
- Consumes: Task 1 types.
- Produces: `mergeStatusChanges(mine: Plan, base: Plan, theirs: Plan): Plan | null`.

- [ ] **Step 1: Write the failing tests:**
  - `theirs` = `base` + an agent status change on method m1 + one activity entry. `mine` = `base` + a renamed method m2. The result has m2 renamed, m1 with the agent's status, and that activity entry.
  - `theirs` also renames a component → `null`.
  - `theirs` adds a component → `null`. A change in `theirs` to a connection payload → `null`.
  - Both sides change m1. When `mine` set it to `done`, the result keeps `done`. When `mine` set `in_progress` (not involving `done`), the result takes `theirs`.
  - `mine` removed component c3, which `theirs` changed the status of → result without c3, and no throw.
  - Activity from both sides is ordered by `at`, with no duplicates (entries equal in every field count once), and capped at 200.
- [ ] **Step 2: Run** `npm test -w packages/core -- planStatusMerge`. Expected: FAIL.
- [ ] **Step 3: Implement.** Compare `base` and `theirs` with `status`, `activity` and `updatedAt` stripped from both, and every other field compared deeply. Any difference → `null`. Set `updatedAt` = the later of `mine` and `theirs`.
- [ ] **Step 4: Run** `npm test -w packages/core`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): merge status-only plan changes`.

### Task 3: Signature templates and `planDetails`

**Files:**
- Modify: `packages/core/src/profiles/schema.ts` (`methodSignature`, `param`: `z.string().optional()` in `ProfileSchema` and `ProfileOverrideSchema`). Leave `csharp.json` unchanged so the conventions bytes don't move; `formatSignature` supplies the fallbacks.
- Create: `packages/core/src/plan/details.ts`; export it
- Test: `packages/core/test/planDetails.test.ts`, plus one case in `profiles.test.ts`

**Interfaces:**
- Consumes: `deriveTargets`, `profileOf`, `statusCounts`, `ArchitectureMap`, `Conventions`.
- Produces:
  - `formatSignature(m: { name: string; params: NamedType[]; returnType: string }, profile: Profile): string`
  - `interface ComponentDetails { id; origin; kind; name; status; targets: (Targets & { project: string; exists: boolean; interfaceExists: boolean }) | null; convention: { role; baseType; attributes; constructorInjection; lifetime; asyncMethods; examples } | null; registration: { file: string; line: string } | null; existing: { nodeId: string; name: string; file: string | null; missing: boolean } | null; placeable: boolean; methods: (PlannedMethod & { signature: string })[]; properties: NamedType[] }`
  - `interface PlanDetails { slug; slice; language: string; solutionPath: string; updatedAt; counts: Record<PlanStatus, number>; components: ComponentDetails[]; connections: { from: string; to: string; payload: string | null }[]; warnings: string[] }`
  - `planDetails(plan: Plan, conventions: Conventions, map: ArchitectureMap | null, existingFiles: ReadonlySet<string>): PlanDetails`
  - `targetFiles(plan: Plan, conventions: Conventions): string[]` (every `file` and `interfaceFile`, for the adapter to `stat`)

- [ ] **Step 1: Write the failing tests:**
  - `formatSignature({ name: 'GetAsync', params: [{ name: 'id', type: 'int' }], returnType: 'Task<OrderDto?>' }, CSHARP_PROFILE)` = `'Task<OrderDto?> GetAsync(int id)'`; with two params they are joined by `', '`.
  - `profiles.test.ts`: `CSHARP_PROFILE.templates.methodSignature` is `undefined`. An override setting `param` to `"{Name}: {Type}"` resolves, and `formatSignature` then gives `GetAsync(id: int)` inside the default order.
  - `planDetails` on the Order preset:
    - the supervisor's targets match `deriveTargets`, plus the project from `placement.project`;
    - `registration.line` = `AddScoped<IOrderSupervisor, OrderSupervisor>()`, and `registration.file` = the convention's file;
    - connections use names (`OrderController` → `OrderSupervisor`).
  - A component renamed to `OrderService` (outside the class pattern) → `IOrderService` in the registration line.
  - A kind missing from `conventions.components` → `placeable: false` and one warning naming the component.
  - An existing reference whose node is gone → `existing.missing: true`, `placeable: false`, a warning.
  - `map === null` → `existing.file: null` and a warning containing `slice-planner analyze`.
  - A file in `existingFiles` → `targets.exists: true`.
- [ ] **Step 2: Run** `npm test -w packages/core -- planDetails profiles`. Expected: FAIL.
- [ ] **Step 3: Implement.** Build the registration line with `profile.templates.registration` (`withInterface` when there is an interface name, else `classOnly`) and `convention.shape.lifetime`. Return `null` when the convention has no `registration` or no lifetime.
- [ ] **Step 4: Run** `npm test -w packages/core`. Expected: PASS. Conventions snapshots must be unchanged.
- [ ] **Step 5: Commit** `feat(core): plan details for agents`.

### Task 4: `buildBrief`

**Files:**
- Create: `packages/core/src/plan/brief.ts`; export it
- Test: `packages/core/test/planBrief.test.ts`

**Interfaces:**
- Consumes: `PlanDetails`, `Profile`.
- Produces: `buildBrief(details: PlanDetails, profile: Profile): string`.

- [ ] **Step 1: Write the failing tests** on the Order preset's details:
  - The headings appear in this order: `## Goal`, `## Rules`, `## Files to create`, `## Members`, `## Connections`, `## Changes to existing code`, `## Not placeable` (only when non-empty), `## Status ids`.
  - Warnings come before `## Goal`.
  - The goal contains `` `Order` `` and the profile's `displayName`.
  - The rules contain `update_status`, `never set \`done\``, and `note`.
  - In the files list, the interface comes before its class, and each entry includes its path, its namespace and an example file path.
  - Members show `Task<OrderDto?> GetAsync(int id)`.
  - Changes to existing code list the registration line and file.
  - A `done` method shows `(done, skip)`.
  - A `targets.exists` file says `already exists: complete it, don't recreate it`.
  - The status-id table lists every component and method id.
  - Deterministic output: the same input gives the same string.
- [ ] **Step 2: Run** `npm test -w packages/core -- planBrief`. Expected: FAIL.
- [ ] **Step 3: Implement** it as plain string building, with no markdown library.
- [ ] **Step 4: Run** `npm test -w packages/core`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): implementation brief for agents`.

### Task 5: Status and folding on the map

**Files:**
- Modify: `packages/core/src/plan/mergeIntoMap.ts`
- Test: `packages/core/test/planMerge.test.ts`

**Interfaces:**
- Produces:
  - `PlanningNode.planned` gains `status: PlanStatus`.
  - New `PlanningNode.folded: { slug: string; componentId: string; status: PlanStatus } | null` (on real nodes).
  - `plannedMethodCount` keeps its name with the new counting rule.

- [ ] **Step 1: Write the failing tests:**
  - A planned node carries its component's status.
  - Fold, set up by adding an `OrderSupervisor` type to the fixture map:
    - there is no `plan:order:<id>` node for it;
    - the real `OrderSupervisor` node has `folded: { slug: 'order', componentId, status }`;
    - the planned edge `OrderController(plan) → OrderSupervisor` now ends at the real node id;
    - a planned edge duplicating an existing `uses` edge between the same two nodes is dropped.
  - With all components folded, `plannedRows` has no `Order` row, and `focusMap(pm, 'order')` keeps the folded real nodes.
  - A plan with zero components keeps its row (the existing test stays green).
  - `plannedMethodCount` on an existing node: two planned methods, one `done` and one whose name already exists on the node → count 0. One other pending method → 1.
  - The identity-cache test still passes with `folded` taken into the cache key.
- [ ] **Step 2: Run** `npm test -w packages/core -- planMerge`. Expected: FAIL.
- [ ] **Step 3: Implement.** Match by `deriveTargets(...).className`, or by `component.name` when there are no targets, against `MapNode.name`, excluding nodes of `typeKind: 'interface'`. In `focusMap`, keep nodes with `folded?.slug === slug`.
- [ ] **Step 4: Run** `npm test -w packages/core`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): plan status on the map; fold planned components that now exist`.

### Task 6: Adapters, `updatePlan` and `existingFiles`

**Files:**
- Modify: `packages/adapters/src/planStore.ts`
- Create: `packages/adapters/src/repoFiles.ts`; export it from `index.ts`
- Test: `packages/adapters/test/planStore.test.ts`, `packages/adapters/test/repoFiles.test.ts`

**Interfaces:**
- Produces:
  - `readPlan(repoRoot: string, slug: string): Promise<StoredPlan | null>` (exported; throws for an invalid file, with the parse message)
  - `updatePlan(repoRoot: string, slug: string, fn: (plan: Plan) => Plan, o?: { retries?: number }): Promise<StoredPlan>` (default 3 retries). It throws `Error('No plan "<slug>".')` when the file is missing, and the `PlanConflictError` after the last retry.
  - `existingFiles(repoRoot: string, files: string[]): Promise<Set<string>>`. Repo-relative paths only; any path that resolves outside `repoRoot` is left out.

- [ ] **Step 1: Write the failing tests:**
  - `updatePlan` applies `fn` and returns the new hash.
  - The file is rewritten between the read and the save: simulate it with an `fn` that writes the file on its first call. `updatePlan` retries, and the final file holds both changes.
  - With every attempt conflicting, it rejects after 3 retries.
  - An unknown slug is rejected. A slug `../x` is rejected.
  - `existingFiles(root, ['src/A.cs', '../outside.cs'])` → `{'src/A.cs'}` when only `src/A.cs` exists.
- [ ] **Step 2: Run** `npm test -w packages/adapters`. Expected: FAIL.
- [ ] **Step 3: Implement.** Use `savePlan` with `baseHash` = the hash just read. The rename path is never used (the slug doesn't change).
- [ ] **Step 4: Run** `npm test -w packages/adapters`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(adapters): updatePlan with retry; existing target files`.

### Task 7: MCP server and `slice-planner mcp`

**Files:**
- Modify: `apps/cli/package.json` (add the dependency `@modelcontextprotocol/sdk@^1.32`)
- Create: `apps/cli/src/mcp/server.ts`, `apps/cli/src/mcp/tools.ts`
- Modify: `apps/cli/src/index.ts` (the `mcp` command), `README.md` (an "Use with an AI agent" section: `claude mcp add slice-planner -- node <path>/apps/cli/dist/index.js mcp`, a `.mcp.json` snippet, and the `/mcp__slice-planner__implement_plan <slug>` prompt)
- Test: `apps/cli/test/mcp.test.ts`

**Interfaces:**
- Consumes: Tasks 1–4 and 6, plus `listPlans`, `readConventions`, `readMap`, `profileOf`.
- Produces:
  - `createMcpServer(repoRoot: string): McpServer`, with tools `list_plans`, `get_plan`, `get_brief`, `update_status` and the prompt `implement_plan`
  - `runMcp(repoRoot: string): Promise<void>` (stdio; resolves when the transport closes)
  - Tool handlers in `tools.ts` as plain async functions `(repoRoot, args) → { text: string; isError?: boolean }`, so they are testable without the SDK

- [ ] **Step 1: Write the failing tests.** `mcp.test.ts` drives the server through the SDK's `InMemoryTransport.createLinkedPair()` and a `Client`, against a temp repo holding `conventions.json` and `map.json` built from the core chain fixture, plus one saved Order preset plan.
  - `listTools` → exactly the four tools. `listPrompts` → `implement_plan`.
  - `list_plans` → JSON with `slug: 'order'` and counts. An invalid plan file shows up in `errors`.
  - `get_plan({ slug: 'order' })` → JSON whose supervisor component has `targets.file`.
  - `get_brief` text starts with the warnings or `## Goal`.
  - `getPrompt('implement_plan', { slug: 'order' })` returns the same brief as a user message.
  - `update_status({ slug: 'order', component: 'OrderSupervisor', method: 'GetAsync', status: 'implemented', note: 'done compiling' })` → the file on disk has that status and one activity entry with `by: 'agent'`. The result includes the counts.
  - Errors come back as `isError: true`, never as an exception:
    - `status: 'done'`;
    - an unknown slug, or `slug: '../x'`;
    - an ambiguous method name;
    - a repo with no `conventions.json`, whose message contains `slice-planner analyze`.
  - `runMcp` writes nothing to `process.stdout` other than protocol messages. The check: spy on `process.stdout.write` during tool calls in the in-memory test and expect no calls.
  - Startup on a folder with no `.planner/` rejects with a message naming the path.
- [ ] **Step 2: Run** `npm test -w apps/cli -- mcp`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Register input schemas with Zod. If the SDK's Zod typing clashes with core's Zod 4 instance, pass schemas built from the SDK-compatible import and note it in a comment.
  - `get_plan` and `get_brief` call `targetFiles` → `existingFiles` → `planDetails`. They read plans, conventions and the map fresh on every call.
  - `update_status` = `resolveStatusTarget` + `updatePlan(fn = setStatus(by 'agent'))`.
  - The `mcp` command calls `runMcp(resolve(repoPath))` and reports startup errors on stderr with exit code 1.
- [ ] **Step 4: Run** `npm run build && npm test -w apps/cli`. Expected: PASS.
- [ ] **Step 5: Smoke test over real stdio.** Send `initialize` + `tools/list` as JSON-RPC lines to `node apps/cli/dist/index.js mcp fixtures/<a fixture repo with .planner>`. Expected: one JSON response per request on stdout and nothing else. (The fixture repo needs `.planner/`, so create one in a temp copy if none exists.)
- [ ] **Step 6: Commit** `feat(cli): slice-planner mcp server`.

### Task 8: Web session, status-only conflicts merge silently

**Files:**
- Modify: `apps/web/lib/planSession.ts`
- Test: `apps/web/test/planSession.test.ts`

**Interfaces:**
- Consumes: `mergeStatusChanges`.
- Produces: `PlanEntry.base: Plan | null`, the plan of the file version `hash` points at. `savedEntry` sets it, `created` sets it to `null`, and `saved` sets it to `e.stored.plan`.

- [ ] **Step 1: Write the failing tests:**
  - On a saved entry, the user edits (dirty) and saves. The `conflict` event's `current` differs from `base` only in a status change → the entry is `dirty`, with the user's edit plus the new status, `hash = current.hash`, `base = current.plan`, and `conflict: null`.
  - A conflict where `current` renamed a component → `status: 'conflict'`, as today.
  - A conflict with reason `invalid` → as today.
  - A forced save → as today (the `error` path).
  - An entry with `base === null` → as today.
- [ ] **Step 2: Run** `npm test -w apps/web -- planSession`. Expected: FAIL.
- [ ] **Step 3: Implement** it in the `conflict` case of `planReducer`. `usePlans` needs no change: a `dirty` entry is saved again by the existing effect.
- [ ] **Step 4: Run** `npm test -w apps/web`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): merge agent status updates into unsaved edits`.

### Task 9: Web, status chips, status selects, activity

**Files:**
- Modify: `apps/web/components/MapView.tsx`, `PlanInspector.tsx`, `PlanFields.tsx`, `Inspector.tsx`, `apps/web/app/globals.css`
- Modify: `apps/web/lib/planning.ts`, `usePlanning.ts`
- Test: `apps/web/test/planning.test.ts`

**Interfaces:**
- Consumes: `setStatus`, `PLAN_STATUSES`, `PlanningNode.planned.status`, `PlanningNode.folded`.
- Produces (in `planning.ts`):
  - `statusLabel(s: PlanStatus): 'Planned' | 'In progress' | 'Implemented' | 'Done'`
  - `activityFor(plan: Plan, componentId: string): ActivityEntry[]` (newest first; includes the component's method entries)
  - `inspectedPlanComponent(node: PlanningNode): { slug: string; componentId: string } | null` (from `planned` or `folded`)

- [ ] **Step 1: Write the failing tests** for the three helpers. `activityFor` returns newest first, includes method entries and excludes other components. `inspectedPlanComponent` works for a planned node, a folded node and a plain node (null).
- [ ] **Step 2: Run** `npm test -w apps/web -- planning`. Expected: FAIL.
- [ ] **Step 3: Implement the helpers and the UI:**
  - **Map:**
    - planned and folded nodes show a status chip with the `statusLabel` text;
    - `done` shows a check;
    - folded nodes also show an `in plan <Slice>` tag.
  - **Inspector:** clicking a folded node opens the plan inspector for that component. A status `<select>` for the component and each method calls `setStatus(..., by: 'user', at: new Date())` through the existing edit path, so it autosaves. Below it, an "Activity" list shows who, when (local time), status and note.
- [ ] **Step 4: Run** `npm test -w apps/web && npm run build`. Expected: PASS, and the build succeeds.
- [ ] **Step 5: Verify in the browser.**
  1. Run `serve --no-open` on a fixture repo with a plan and open it with preview tools.
  2. Set a method to In progress in the inspector. The chip and the activity entry appear, and the file on disk changes.
  3. Run `update_status` via the Task 7 smoke script while the UI is open. Within 2 s the chip updates with no dialog, also when an unsaved rename was pending.
  4. Take a screenshot.
- [ ] **Step 6: Commit** `feat(web): plan status chips, status edits and activity`.

---

## Self-review notes

- Spec coverage:
  - Goals 1–3 → Task 7.
  - Goal 4 → Task 1.
  - Goal 5 → Tasks 5 and 9.
  - Goal 6 (folding) → Task 5.
  - Goal 7 (silent merge) → Tasks 2 and 8.
  - Rules on `done` → Task 1.
  - Not placeable and existing files → Tasks 3 and 4.
  - Cross-process retry → Task 6.
  - README → Task 7.
- Non-goals respected: no generator, no detection, no HTTP transport, no file-contents tool.
