# Slice Planner — Milestone 2: Local Web App + Architecture Map — Design

*Date: 2026-11-29. Status: approved. Extends `2026-11-29-slice-planner-design.md` (§4.2, §5.4 Map, §6 milestone 2).*

## Intent

The command becomes the only entry point: `slice-planner` run in (or pointed at) a repo starts a localhost web app and opens the browser. Everything else happens in the browser. On first launch (no cached map), the app runs the analysis itself and renders the architecture as a diagram.

## Goals

1. `slice-planner [repoPath] [--port 4400] [--no-open]` starts a local server and opens the browser. `slice-planner analyze` stays as a headless command.
2. Core builds an **architecture map** from facts: nodes (types), edges (type uses type), lanes (layers), rows (slices + "Other").
3. The UI renders the map as a diagram; clicking a node opens an inspector (methods, properties, file, dependencies).
4. Header: solution name, **Re-analyze** button, warnings (e.g. "run dotnet restore").
5. First launch shows "Analyzing…", then the diagram. The map is cached in `.planner/map.json` so later launches open instantly.

**Non-goals:** planning canvas, generator, MCP, file watching (later milestones). Multi-repo or remote access.

## Approaches (chosen: A)

| | Approach | Trade-off |
|---|---|---|
| **A** | **CLI process owns a small Node HTTP server (API + static files); Next.js UI built as static export** | Instant startup; Next not a runtime dependency; same process will host MCP + watching later; static UI reusable by a desktop shell. Needs a build step for the UI. |
| B | `next start` / Next custom server with route handlers | Next becomes runtime; slower start; API logic pulled into the Next app, mixing concerns. |
| C | Vite SPA instead of Next | Lighter, but the spec chose Next.js. |

## Design

### Core: `buildArchitectureMap(facts, conventions) → ArchitectureMap`

```
ArchitectureMap {
  schemaVersion: 1; generatedAt; solutionPath; diagnostics: string[];
  lanes: { kind, role, depth }[]            // = conventions.layers order
  rows:  { name }[]                          // detected slices sorted, then "Other"
  nodes: { id, name, kind, lane: string|null, row: string, typeKind, file,
           methods, properties, dependencies: string[] }[]
  edges: { from, to }[]                      // type-level uses, between nodes only
}
```
- A node is every clustered type plus unclustered source types that other nodes use or that use them (so `Repository<T>` appears); unclustered types sit in lane `null` ("Unassigned" column at the right).
- `row` = the slice whose components include the type, else `"Other"`.

### Server (`apps/cli/src/server/`)

- `node:http`, no framework. Binds `127.0.0.1` only.
- `GET /api/map` → `{ status: 'ready', map }` | `{ status: 'analyzing' }` | `{ status: 'error', message }` | `{ status: 'empty' }`.
- `POST /api/analyze` → starts analysis (idempotent while one is running), returns `{ status: 'analyzing' }`.
- On start: if `.planner/map.json` exists, load it; else kick off analysis.
- Analysis = existing `analyze()` + `buildArchitectureMap` + write `.planner/map.json`.
- Everything else → static files from the built UI (`apps/web/out`), `index.html` fallback.

### UI (`apps/web`, Next.js App Router, `output: 'export'`)

- One page. Polls `/api/map` every 1 s while `analyzing`.
- React Flow diagram with a deterministic grid layout: column per lane (Unassigned last), row band per slice; nodes stacked within a cell; interface nodes styled differently; edges as smooth steps.
- Inspector side panel for the selected node.
- Header: solution, generated time, Re-analyze, warnings list.

### Package placement

- `packages/core/src/map/buildMap.ts` (pure).
- `packages/adapters/src/mapStore.ts` (`readMap` / `writeMap`).
- `apps/cli/src/server/*`, `apps/cli/src/index.ts` default command.
- `apps/web/*`.

## Calls made by Claude

- Port default 4400; `--port` overrides; if busy, fail with a clear message.
- Browser opened with the OS `open` / `xdg-open` / `start` command; `--no-open` skips.
- Hand-rolled grid layout instead of dagre/elk: deterministic and matches the lanes × slices mental model.
