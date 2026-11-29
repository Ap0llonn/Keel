# Slice Planner — MCP Server and Plan Progress — Design

*Date: 2026-11-29. Status: approved. Extends `2026-11-29-slice-planner-design.md` (§5.6 c MCP server, §5.7 status model, §6 milestones 4–5) and `2026-11-29-m3-slice-planning-design.md` (plan model, autosave, conflicts).*

## Intent

An AI coding agent (Claude Code first) reads a saved slice plan through an MCP server, gets everything it needs to write the slice in the repo's own conventions, and **reports its progress** per component and method. The progress shows on the map.

Why: the planner is only useful at work if a plan turns into code without retyping it into a prompt. The agent already has the repo and writes the code itself; Slice Planner's job is to tell it exactly what to build, where, and in which style, and to show how far it got.

This is the MCP part of milestone 5, plus the part of milestone 4's prompt export that the agent needs (the "brief"). It is not the file generator, wiring-step automation or automatic status detection.

## Goals

1. `slice-planner mcp [repoPath]` runs an MCP server over **stdio** for one repo. A user adds it once to their agent's config (e.g. `claude mcp add slice-planner -- npx slice-planner mcp`), and the agent starts it on demand. It works whether or not `slice-planner serve` is running.
2. MCP tools:
   - `list_plans`: every plan with its slug, slice, `updatedAt` and status counts, plus invalid plan files with their errors.
   - `get_plan(slug)`: the plan, enriched (see "Plan details") with each new component's targets, its kind's conventions, the registration line to add, and, for existing components, the file they live in.
   - `get_brief(slug)`: the same content as one markdown document written as instructions to implement the slice.
   - `update_status(slug, component, method?, status, note?)`: sets the status of a component or one of its methods.
3. One MCP **prompt**, `implement_plan(slug)`, which returns the brief. In Claude Code it shows up as a slash command, so a user can type `/mcp__slice-planner__implement_plan order`.
4. Plan status grows from `'planned'` to `planned | in_progress | implemented | done`, on components and methods. Every change is recorded in a plan-level activity log (when, by whom, what, note).
5. The map shows each planned component's status (and "+N planned" badges on existing components count only methods not yet `done`). The inspector shows the status of the component and each method, lets the user change them, and lists that component's activity.
6. **Folding after re-analysis:** once a planned component's code exists (its class name is a node on the re-analyzed map), the planned node is hidden and the real node carries the plan's status chip. Planned methods on existing components that now exist on the real node stop counting in the "+N planned" badge. Display only, not status detection.
7. When the agent changes a status while the user has unsaved edits to the same plan, the browser merges the status change into the user's edits silently. The conflict dialog appears only when the plan content itself changed on disk.

**Non-goals:** generating files or scaffolds; applying wiring steps (DI registration etc.) automatically; detecting status from code; the agent editing the plan (adding components or methods, renaming); an HTTP MCP transport; a "Copy prompt" button or `slice-planner brief` CLI command (the core brief builder makes both cheap later); serving source file contents over MCP (the agent reads the repo itself).

**Anti-goals:**
- The MCP server writing anything outside `.planner/plans/`.
- An agent status update that silently drops the user's edits, or a user save that silently drops the agent's status updates.
- Anything written to stdout by the MCP process other than protocol messages (it corrupts the stdio stream).
- A brief that imposes generic naming or placement instead of the repo's conventions.

## Constraints

- Business logic in `packages/core` (pure): status model, status edit operation, plan details, brief builder, status merge. File access in `packages/adapters`. `apps/cli` only wires the MCP SDK to them.
- The plan file stays the only store (overall design §5.5). The MCP process and the web server are separate processes writing the same files; both use the existing hash check (`savePlan` with `baseHash`) and atomic temp-file-plus-rename writes.
- The MCP server reads the cached `.planner/conventions.json` and `.planner/map.json`. It never runs the analyzer (needs the .NET SDK, takes seconds to minutes). If they are missing it says so and tells the agent to ask the user to run `slice-planner analyze`.
- Plans keep `schemaVersion: 1`; the new fields are optional with defaults, so every existing plan file still loads.

## Approaches (chosen: A)

| | Approach | Trade-off |
|---|---|---|
| **A** | **`slice-planner mcp` subcommand over stdio, reading and writing plan files directly through the adapters** | Works without the web app; the agent launches it itself; no network surface. Two processes can write a plan, handled by the hash check plus retry. |
| B | Streamable HTTP endpoint on the running server (`127.0.0.1:4400/mcp`) | One process and shared in-process locks, but `serve` must be running, and an HTTP MCP endpoint needs DNS-rebinding/origin protection. |
| C | Both | A now; tool logic is transport-free, so B can be added later cheaply. |

The user picked A. Earlier the user also picked the scope "read + report progress" over "read only" (no `update_status`) and "full M5" (adds scaffolding and status detection, which first needs the M4 generator and analyzer body detection).

## Design

### Status model (`packages/core/src/plan/`)

```
PlanStatus = 'planned' | 'in_progress' | 'implemented' | 'done'

PlannedMethod  { ...as today, status: PlanStatus }
PlanComponent  { ...as today, status: PlanStatus }
Plan           { ...as today, activity: ActivityEntry[] }   // default []

ActivityEntry {
  at: string                       // ISO
  by: 'agent' | 'user'
  componentId: string
  methodId: string | null
  status: PlanStatus
  note: string                     // "" when none
}
```

- `PlanStatusSchema` replaces `z.literal('planned')` in both places. `activity` is `z.array(ActivityEntrySchema).default([])`, so old files parse and gain `"activity": []` on their next save.
- `activity` keeps the newest **200** entries (oldest dropped on append), so the file stays readable.
- Meaning: `planned` nothing yet; `in_progress` the agent is working on it; `implemented` code written and builds, per the agent; `done` reviewed and accepted by the user.
- **Who may set what:** the agent may set `planned`, `in_progress` and `implemented`. `done` is set only by the user in the UI; `update_status` refuses it with a message saying the user marks items done after review. `update_status` also refuses **any** change to an item that is already `done` ("marked done by the user; ask them to reopen it"). The user may set any status, including reopening a `done` item. *(Claude's call: `done` means a human looked at it; the overall design allowed the agent too. Keeps the overall design's "user > agent" precedence.)*
- A component's status and its methods' statuses are independent: nothing rolls up automatically. The brief tells the agent to update the component when all its methods are implemented. *(Claude's call: a rollup rule would fight user overrides.)*
- `scaffolded` from the overall design §5.7 is left out until the generator exists; adding it later is a schema widening.

New pure edit operation:

`setStatus(plan, { componentId, methodId?, status, note?, by, at }) → plan` sets the status, appends an activity entry, updates `updatedAt`. Throws `PlanEditError` for an unknown component or method. Setting the same status again still logs (the note may be new).

### Status merge (core): `mergeStatusChanges(mine, base, theirs) → Plan | null`

Used by the browser when a save gets a 409 (Goal 7).

- `base` is the plan version the browser's edits started from; `theirs` the version on disk; `mine` the browser's edited plan.
- If `theirs` differs from `base` **only** in component/method `status`, `activity` and `updatedAt`, returns `mine` with: every status that changed between `base` and `theirs` applied (for ids that still exist in `mine`), and `activity` = `theirs.activity` plus any entries `mine` appended since `base` (ordered by `at`, capped at 200). Otherwise returns `null` and the existing conflict dialog shows.
- When the same item's status changed on both sides, `theirs` wins, **except** when `mine` set it to or from `done`: the user's review decision is kept. *(Claude's call: the agent's report is the newer fact, but a user's `done` or reopen is never overwritten.)*

### Plan details (core): `planDetails(plan, conventions, map) → PlanDetails`

The structured form behind `get_plan` and `get_brief`:

```
PlanDetails {
  slug, slice, status counts, updatedAt
  components: [{
    id, origin, kind, status
    // new components
    targets: Targets & { project }          // from deriveTargets + placement.project
    convention: { role, baseType, attributes, constructorInjection, lifetime,
                  asyncMethods, examples }  // from conventions.components[kind]
    registration: string | null             // callPattern filled with this component's names,
                                            // plus convention.registration.file
    // existing components
    existing: { nodeId, name, file | null, missing: boolean }   // from map.json
    methods: [{ id, name, params, returnType, note, status, signature }]
    properties: [{ name, type }]            // model-role kinds
  }]
  connections: [{ from: name, to: name, payload }]   // names, not ids, for readability
  warnings: string[]   // e.g. stale or missing conventions/map, missing existing nodes
}
```

- `signature` is a display string in the repo's language, e.g. `Task<OrderDto?> GetAsync(int id)`. The order of parts comes from a new profile field `templates.methodSignature`, `"{Return} {Name}({Params})"` for C#, with parameters joined by `templates.param` = `"{Type} {Name}"`. Both are **optional** in the profile schema (no Zod default) and `csharp.json` is left unchanged; `formatSignature` falls back to the C# values. So existing `conventions.json` files still validate and existing outputs stay byte-identical. *(Claude's call: keeps the brief language-neutral like the rest of core.)*
- The registration line is built with the profile's `templates.registration` from the component's derived class and interface names (from `deriveTargets`, so renamed components stay right) and the kind's lifetime, plus `convention.registration.file`. Null when the kind has no registration.
- **Components without conventions** (a `new` component whose kind is not in `conventions.components`, so no targets) and **missing existing references** (`missing: true`): `planDetails` adds a warning for each. The brief lists them under a separate "Not placeable" heading telling the agent **not** to create or guess them, and to report each with `update_status` status `planned` and a note. `update_status` still accepts statuses on them. *(Claude's call: guessing a location would break the anti-goal on generic placement.)*
- **Target file already exists:** `planDetails` cannot check the disk (core is pure), so the MCP adapter layer passes in the set of target files that already exist (checked with `stat`). Those get `exists: true` and the brief says "already exists: complete it, don't recreate it". This also covers a second agent run on the same plan.

### Brief (core): `buildBrief(details, profile) → string`

Markdown, in this order:

1. **Goal**: "Implement the `Order` slice planned in Slice Planner." Repo language and solution path.
2. **Rules**: follow the example files' style exactly; create the listed files only where listed; do not rename or restructure existing code beyond the listed changes; after each method compiles call `update_status` with `implemented`, set `in_progress` when starting a component; never set `done`; if the plan is wrong or incomplete, keep going where possible and say what differs in the status `note` instead of improvising silently.
3. **Files to create**: one entry per new component (interface first when paired): path, project, namespace, kind, base type, attributes, constructor injection, the example files to imitate.
4. **Members**: per component, its methods (signature + note + status) or model properties.
5. **Connections**: who depends on whom, with payload types ("`OrderController` → `IOrderSupervisor` (payload `OrderDto`)"), so the agent injects the right dependencies.
6. **Changes to existing code**: new methods planned on existing components (file, signature), and the registration lines to add (file + line).
7. **Status ids**: a table of component and method ids with names, for `update_status`.

Items already `done` are listed with "(done, skip)". Warnings from `planDetails` appear at the top.

### Adapters

- `planStore.updatePlan(repoRoot, slug, fn: (plan) => plan)`: read, apply `fn`, save with the read hash; on `PlanConflictError` re-read and retry, up to 3 times, then fail. Used by `update_status`. Within one process it also holds the existing per-slug lock.
- Cross-process: the hash check and the rename are not atomic together, so a write from the other process landing between them can be lost. The window is a few milliseconds, and the browser's 2 s polling plus Goal 7 make a lost status visible. *(Claude's call: accepted; a lock file would add stale-lock handling for little gain.)*

### MCP server (`apps/cli/src/mcp/`)

- `@modelcontextprotocol/sdk`, `StdioServerTransport`. Server name `slice-planner`, version from `package.json`.
- `repoRoot` is resolved once at startup from the argument (default: current directory, which is the project root when Claude Code launches it). Every slug is validated with `^[a-z0-9-]+$`.
- All logging goes to stderr.
- Each tool returns its result as JSON text (`get_plan`, `list_plans`, `update_status`) or markdown (`get_brief`). Errors (unknown slug, invalid plan file, unknown component, `done` refused, missing conventions) are returned as tool errors (`isError: true`) with a message the agent can act on, never thrown out of the process.
- `update_status` arguments: `slug`, `component` (component id, or a new component's class or interface name, or an existing component's node id or name), `method` (method id or name; ambiguous names are an error listing the ids), `status`, `note` (optional). It records `by: 'agent'`. It returns the item's new status and the plan's status counts.
- Plans are read fresh on every call (no cache), so edits in the web app are visible to the agent immediately.

### CLI

- `slice-planner mcp [repoPath]`: starts the server; exits when stdin closes. Fails at startup with a clear stderr message if `repoPath` has no `.planner/` folder.
- `README` section: how to add it to Claude Code (`claude mcp add`, or a project `.mcp.json` snippet), and the `implement_plan` prompt.

### Server and web

- `PUT /api/plans/:slug` accepts the new fields (via `parsePlan`) unchanged otherwise.
- **Status on the map**: a planned node shows a small status chip (planned / in progress / implemented / done) instead of only "planned"; `done` nodes keep the planned style but with a check. Existing components' "+N planned" counts methods not `done`.
- **Inspector**: a status select for the component and for each method (records `by: 'user'`); an "Activity" list for the selected component, newest first, showing who, when, status, and note.
- **Status changes from the agent** arrive through the existing 2 s polling. With no unsaved edits they refresh silently (as today). With unsaved edits the save that follows gets a 409; the session applies `mergeStatusChanges(mine, base, theirs)` and, if it returns a plan, re-saves with the new hash without showing a dialog. `planSession` therefore keeps the `base` plan an entry was loaded from (today it keeps only the hash).
- **Folding (Goal 6), in `mergePlansIntoMap` (core):**
  - A `new` component is **folded** when a map node's name equals its class name (from `deriveTargets`; the component name when there are no targets). A paired component folds on its class node; the interface node needs no handling, since a planned paired component is already one node.
  - A folded component gets no planned node. The real node gets `plan: { slice, componentId, status }`, shows the status chip and a "in plan Order" tag, and clicking it opens the plan inspector for that component (status, methods, activity).
  - Plan connections from or to a folded component are drawn from or to the real node. If a real dependency edge already joins the same two nodes, the planned edge is not drawn.
  - The plan's row stays while it has at least one unfolded component; a fully folded plan has no row of its own and stays selectable from the plan list in the header. Focus mode on that plan shows the real nodes it folded onto plus its other references.
  - "+N planned" on an existing node counts only planned methods that are not `done` **and** whose name is not already among the node's methods.
  - Folding never changes the plan file.
- Polling does not re-trigger a save by itself; it only marks the plan as changed on disk, as today.

## Calls made by Claude (correct if wrong)

- Statuses `planned | in_progress | implemented | done`; `scaffolded` deferred to the generator milestone.
- The agent cannot set `done`; only the user can.
- Component and method statuses are independent, no automatic rollup.
- A plan-level activity log capped at 200 entries, rather than per-item history.
- Example files are given as paths; the agent reads them itself.
- The MCP server never runs analysis; it reads cached conventions and map.
- Two new profile templates (`methodSignature`, `param`) for language-neutral signatures in the brief.
- On a 409 caused only by status changes, the browser merges silently; when both sides changed one item's status, the disk version wins.
- The cross-process write race is accepted rather than adding a lock file.
- `update_status` accepts ids or names for the component and method.
- One MCP prompt, `implement_plan`, in addition to the four tools.
- The agent can't change an item the user marked `done`; in a merge, the user's `done` or reopen is kept (reviewer question 1).
- Components with no conventions and missing references go under "Not placeable" in the brief, never guessed (question 3).
- Target files that already exist are flagged so the agent completes them instead of recreating them.
- Folding matches by class name; a fully folded plan loses its row but stays selectable (question 2, the user picked folding).
- `methodSignature` and `param` are optional profile fields; the C# values are fallbacks in code.

## Left to the builder

- Exact JSON shape of tool results beyond the fields named above.
- Brief wording, as long as the sections and rules above are present.
- Status chip styling and the inspector layout.
- The MCP SDK version and how its Zod usage fits with core's Zod 4.
- Test strategy: core functions unit-tested; the MCP server tested end-to-end through the SDK's in-memory or stdio client against a fixture repo.
