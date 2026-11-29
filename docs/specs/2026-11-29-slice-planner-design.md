# Slice Planner — Design

*Working name. Date: 2026-11-29. Status: draft for approval.*

## 1. Intent

A developer tool that **reads an existing codebase, understands its architecture and naming conventions, and lets you visually plan new code inside that architecture** — then hands the plan to a generator or an AI agent to implement.

Example: an ASP.NET Core API whose orchestration layer is called `Supervisor`. You want a new `Orders` slice. You open the tool, it shows the existing architecture as a map, and offers a palette built from the repo's own vocabulary (Controller, Supervisor, Repository, Dto…). You drag components onto a canvas, wire them in the order the repo uses, define each component's methods and the payloads/models flowing between them. Then you either generate the files, export a prompt, or let an AI agent read the plan over MCP and implement it, with progress showing back on the canvas.

**Why:** personal portfolio project that the author also wants to use daily at work. Two consequences:
- It must be **deep and accurate on one real stack** rather than shallow on many (good enough to actually use).
- Work code is involved, so **nothing leaves the machine by default**.

## 2. Goals, non-goals, anti-goals

**Goals (POC)**
1. Analyze a **.NET / ASP.NET Core** solution and produce: a dependency graph, detected layers, detected naming conventions, and the typical slice chain (e.g. Controller → Supervisor → Repository).
2. Show the existing architecture as an interactive map.
3. Offer a component palette generated from the repo's detected conventions.
4. Let the user plan a new slice on a canvas: components, connections, methods (name, params, return type), and payload/model shapes. Plans can **reference existing components and models** and **plan new methods on existing components**.
5. Save the plan as a plain, git-versionable file in the repo.
6. Three outputs from a plan: (a) generate scaffold files, (b) export an AI prompt, (c) expose the plan via an MCP server that an agent can read and report progress to.
7. Show implementation progress on the canvas.

**Non-goals (for now)**
- Languages/frameworks other than C# / ASP.NET Core. (Core must allow adding them later — TypeScript backends are the likely second.)
- Desktop app and hosted team version. (Core must allow them later.)
- Frontend/UI architecture analysis — backend APIs only.
- Real-time multi-user collaboration.
- Implementing method bodies itself — the generator scaffolds; an AI or the human implements.

**Anti-goals (failure even if it "works")**
- Generated code that doesn't look like the rest of the repo (wrong naming, namespaces, folders, projects, patterns). Matching conventions is the whole point.
- Sending source code to an external service without explicit opt-in.
- Plans locked in a database or app-specific store instead of plain files in the repo.
- Silently modifying or overwriting existing files.
- Business logic entangled with Next.js / CLI / file-system code, blocking the future desktop and cloud versions.

## 3. Constraints

- **Delivery for the POC:** local dev tool run from inside a repo — `npx slice-planner`. Starts a local server, opens the UI in the browser, hosts the MCP endpoint. Everything stays on the machine and in the repo.
- **UI:** Next.js.
- **Core is pure business logic:** no I/O, no framework imports. All I/O goes through adapters.
- **First target stack to analyze:** C# / ASP.NET Core Web APIs (controllers and minimal APIs), single-project or multi-project solutions (`.sln` / `.slnx`).
- **Requires the .NET SDK** on the machine (the analyzer uses Roslyn). Acceptable: anyone analyzing a .NET repo has it.
- **Works with no API key.** AI is an optional enhancement.

## 4. Approaches considered

### 4.1 How the tool learns a repo's architecture (chosen: C)

| | Approach | Trade-off |
|---|---|---|
| A | Static analysis only (parse code, build graph, detect layers from patterns) | Fast, free, deterministic, offline. Brittle on inconsistent repos; can't understand intent. |
| B | LLM reads the repo and describes it | Understands meaning, handles mess. Costly, non-deterministic, slow on big repos, sends code out. |
| **C** | **Hybrid: static analysis builds the real graph and clusters; optional LLM only labels clusters from summaries; user can edit labels** | Accurate structure + smart naming, works offline, strong portfolio piece. More to build than A. |

**Chosen: C**, built static-first; AI labeling comes in a later milestone.

### 4.2 Delivery (chosen: local npx tool)

- Hosted web app: can't read/write local files or run a local MCP server without a sync agent; sends work code off-machine. Rejected for POC.
- **Local tool with Next.js UI (like Prisma Studio / Storybook): chosen.**
- Desktop app / hosted team version: later shells around the same core.

### 4.3 How to parse C# (chosen: Roslyn sidecar) — Claude's call

- tree-sitter-c-sharp inside Node: no extra runtime, but syntax only — no resolved types, no reliable "which class calls which", weak on payload/model types.
- **Roslyn in a small .NET console tool (`analyzer-dotnet`) that the CLI runs and that emits language-neutral facts as JSON: chosen.** Full semantic model (resolved types, DI registrations, project references, attributes). Keeps the core in TypeScript and proves the "pluggable language analyzer" design from day one.

## 5. Design

### 5.1 Package layout (monorepo)

```
packages/
  core/              pure TS: domain model, graph, clustering, convention inference,
                     palette builder, plan model + validation, generator (returns file
                     contents, doesn't write), prompt builder, status logic
  adapters/
    fs/              read repo, write new files, watch for changes
    analyzer-runner/ runs a language analyzer process, reads its facts JSON
    llm/             optional LLM labeling (provider-agnostic interface)
analyzers/
  dotnet/            C# console app using Roslyn (MSBuildWorkspace): loads the
                     solution → emits neutral facts JSON
apps/
  cli/               npx entry: boots local server, Next.js UI, MCP server
  web/               Next.js UI (map + canvas + inspector)
```

Rules: `core` depends on nothing. Analyzers talk to core only through the **facts JSON schema** defined in core. Apps wire adapters into core.

### 5.2 Analysis pipeline

1. **Parse** (`analyzers/dotnet`, Roslyn): load the solution; emit per project: project references, namespaces, types (class/interface/record), base types and implemented interfaces, constructor parameters (DI dependencies), methods with full signatures, attributes (`[ApiController]`, `[Route]`, `[HttpPost]`…), minimal API `Map*` calls, DI registrations in `Program.cs` / extension methods (`AddScoped<IX, X>()`), and symbol references between types.
2. **Graph** (core): project-, file- and type-level dependency graph. Interface → implementation links resolved through DI registrations.
3. **Cluster** (core): group types by name suffix (`*Supervisor`, `*Repository`), folder, namespace, **project** (Clean Architecture: `Api` / `Application` / `Domain` / `Infrastructure`), attributes, and graph position.
4. **Layer order** (core): infer which clusters call which, plus project reference direction → layer ordering. Detect layer violations and cycles as a bonus.
5. **Slice detection** (core): find existing vertical slices (e.g. `Users`: UsersController → IUserSupervisor/UserSupervisor → IUserRepository/UserRepository + UserDto + User entity) and derive the **slice template**: component kinds, order, interface+implementation pairing, file/folder/namespace/project placement.
6. **Label** (optional, adapters/llm): send cluster *summaries* (names, signatures, counts — not full files) to an LLM to name each layer's role. Off by default.
7. **Persist**: write `.planner/conventions.json`. User edits in the UI win over re-analysis.

### 5.3 Conventions model (`.planner/conventions.json`)

Per detected component kind:
- `kind` (repo's own name, e.g. `Supervisor`), `role` (entry / orchestration / data-access / model / other)
- naming: class pattern (`{Name}Supervisor`), interface pattern if paired (`I{Name}Supervisor`), file pattern
- placement: project, folder pattern (`Supervisors/` or `Features/{Slice}/`), namespace pattern
- shape: base class, attributes, constructor-injection style, DI lifetime (`Scoped`/`Transient`/`Singleton`), sync vs `async Task<T>` methods
- registration point: where and how this kind is registered (file + pattern), if any
- example files: 1–3 real instances (generator structural source and prompt references)

Plus the **slice template** (ordered component kinds + allowed connections) and a `source` flag per entry: `detected` / `ai-labeled` / `user-edited`.

### 5.4 UI

Three views, one app:
- **Map:** the existing architecture — layers as lanes (often = projects), slices as rows, components as nodes, dependencies as edges. Click a node → inspector shows its methods and the types it uses.
- **Canvas (plan):** same visual language. Palette from `conventions.json`. "New slice" pre-places the slice template chain, editable. Drag, connect, rename. Existing components can be pulled onto the canvas as references (e.g. new `OrderSupervisor` → existing `UserRepository`), and new methods can be added to them.
- **Inspector:** selected component's methods (name, params, return type, intent note); for edges, the payload type. Model editor for new types (properties + types), or pick an existing repo type.

Status overlay per component/method (see §5.7).

### 5.5 Plan file (`.planner/plans/<slice>.json`)

Plain JSON, committed with the repo. Contains: slice name; components — each either `new` (kind, name, target project/path/namespace, methods) or `existing` (reference to a symbol, plus any new methods planned on it); connections (from, to, payload type); models (new or references to existing types); wiring steps; status per component/method with history (who changed it: `detected` / `agent` / `user`). The MCP server and the UI both read/write this file; there is no other store.

### 5.6 Outputs

**a) Generate files.** Core produces new file contents by **structurally cloning the closest existing example** of that kind: same usings, namespace style, base class, attributes, constructor-injection shape, export/visibility, `async` style — with names swapped, planned methods inserted as signatures, and bodies replaced by `throw new NotImplementedException(); // TODO`. Interfaces are generated alongside implementations when the convention pairs them. New models/DTOs are generated as the repo writes them (class vs record, property style). The UI shows the file list; files are written on confirm.

**Only new files are created, never overwritten.** Anything that touches existing files becomes a **wiring step** in the plan:
- DI registration (e.g. "add `builder.Services.AddScoped<IOrderSupervisor, OrderSupervisor>();` in `Api/Program.cs`" — or in the extension method the repo uses), derived from the detected registration point.
- Minimal API route mapping, if the repo uses minimal APIs.
- New methods planned on existing components.

Wiring steps are specific for ASP.NET Core; future frameworks may start with generic checklists.

**b) Export prompt.** Self-contained markdown: goal, slice template, each component with methods and intent, payload/model definitions, conventions summary, example files to imitate, wiring steps. Copy to clipboard.

**c) MCP server.** Exposed by the same local process. Tools:
- `list_plans`, `get_plan(slice)`, `get_conventions`
- `get_component(slice, component)` — target path, methods, examples to imitate, wiring steps
- `get_model(name)`
- `update_status(slice, component, method?, status, note?)`
- `generate_scaffold(slice)` — same as (a). **Agents may create new files without UI confirmation but can never overwrite**; every file created is logged in the plan (and visible in git).

When an agent calls `update_status`, the plan file updates and the UI reflects it live.

### 5.7 Status model and re-analysis

Per component/method: `planned` → `scaffolded` → `implemented` → `done`.
- `scaffolded`: target file/method exists with a `NotImplementedException`/TODO body — detected automatically.
- `implemented`: method exists with matching signature and a real body — detected automatically.
- `done`: set **only** by the user or the agent.
- Precedence: user > agent > detection. Detection may move a status forward through `scaffolded`/`implemented`, and may move it back from `implemented` only if the method disappears; it never touches `done`.

Re-analysis runs on file change (watch, debounced) or manual refresh.

## 6. Milestones (proposed order)

1. **Roslyn analyzer + core analysis:** facts JSON, graph, clusters, layer order, slice template, `conventions.json`. Validate on 2–3 real .NET solutions (one Clean Architecture multi-project, one single-project controllers API, the author's own if possible). CLI prints the result.
2. **Map view:** local Next.js UI showing the architecture.
3. **Canvas + plan file:** palette, drag/drop, methods, payloads, models, references to existing components, save/load plan.
4. **Generator + wiring steps + prompt export.**
5. **MCP server + status model.**
6. **Optional AI labeling.**
7. Portfolio polish: demo repo, README, recorded demo.

## 7. Calls made by Claude (correct if wrong)

- C# parsed with Roslyn in a .NET sidecar, not tree-sitter (§4.3).
- Generator clones the structure of the closest real example rather than filling generic templates.
- Plans can reference existing components and plan new methods on them; those become wiring steps.
- MCP agents may create new files without confirmation, never overwrite.
- Status model and precedence as in §5.7.
- Canvas built with React Flow (xyflow); pnpm workspaces monorepo.
- LLM labeling is opt-in and sends summaries only.
- Plan and conventions files live under `.planner/` in the target repo.

## 8. Left to the builder

- Exact JSON schemas for facts, conventions and plans (follow §5.2, §5.3, §5.5).
- Clustering heuristics, thresholds, and "closest example" selection.
- Graph layout algorithm and visual styling.
- How the CLI ships/locates the .NET analyzer (prebuilt per platform vs `dotnet run` on first use) and caching of analysis results.
- How the local server, Next.js, and MCP transport are wired inside `apps/cli` (stdio vs HTTP for MCP).
- Test strategy (fixture .NET solutions for analyzer tests are expected).
