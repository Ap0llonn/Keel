# Slice Planner

Reads a .NET / ASP.NET Core solution, works out its architecture (layers, naming conventions, typical vertical slice) and shows it as an interactive diagram in a local web app.

## Requirements

- Node.js 20+
- .NET SDK 8.0 or newer (the analyzer uses Roslyn)

## Setup

```bash
npm install
npm run build
```

## Use

Start the web app on a repository (opens your browser at http://127.0.0.1:4400):

```bash
node apps/cli/dist/index.js path/to/your/repo
```

The first launch analyzes the solution and draws the map; it is cached in `<repo>/.planner/map.json`, so later launches open instantly. Use **Re-analyze** after changing code.

Options: `--port <n>`, `--no-open`, `--solution <path>` (when the repo has several solutions).

Headless analysis (prints a summary, writes `.planner/conventions.json`):

```bash
node apps/cli/dist/index.js analyze path/to/your/repo
```

Try it on the bundled fixture: `node apps/cli/dist/index.js fixtures/dotnet/CleanApi`.

## Planning a slice

Plan a new vertical slice on the map, in the repo's own naming. Nothing touches your source code: plans are saved as JSON in `<repo>/.planner/plans/<slice>.json` (commit them with the repo).

1. Click **New slice**, enter a name (`Order`) and tick the operations (Get, List, Create, Update, Delete). A planned row appears below the existing slices with the repo's slice chain (e.g. `OrdersController → IOrderSupervisor / OrderSupervisor → … → OrderDto`), each component already holding methods named like the existing ones. Repos with no detected slice template start with an empty row.
2. Planned components are dashed and tagged **planned**. Select one to edit it in the inspector: rename it, see the class/interface names and files it will become, edit methods (name, parameters, return type, intent note), properties of model types (Dtos, entities), and connections (with an optional payload type).
3. Add components with the **+** button in any lane of the planned row. Connect components by dragging from the dot on a planned node's right edge to any node, planned or existing (or use **Connect to…** in the inspector).
4. Select an existing type and click **Plan new method** to plan a change to it; it then shows a **+N planned** badge.
5. Pick a plan in the header and toggle **Focus** to see only that plan's row and the existing types it touches.
6. Rename or delete the plan in the inspector's **Plan** section (deleting asks first and removes only the plan file).

Every change is autosaved shortly after you make it; the header shows **Saving… / Saved / Save failed**. If a plan file changes on disk while you have unsaved edits (hand edit, `git pull`), a dialog lets you **Load the file version** or **Keep my version**. Plan files the app cannot read are listed under the warnings.

## Use with an AI agent

`slice-planner mcp [repoPath]` runs an MCP server over stdio for one repo, so an agent (Claude Code first) can read the saved plans and report its progress. It reads the cached `.planner/conventions.json` and `.planner/map.json` (run `analyze` or the web app once first), writes only `.planner/plans/*.json`, and works whether or not the web app is running. The package is not published to npm, so point the agent at the built CLI. In Claude Code, from your repo:

```bash
claude mcp add slice-planner -- node <path-to-repo>/apps/cli/dist/index.js mcp
```

Or commit a project `.mcp.json` at the root of your repo:

```json
{
  "mcpServers": {
    "slice-planner": {
      "command": "node",
      "args": ["<path-to-repo>/apps/cli/dist/index.js", "mcp"]
    }
  }
}
```

`<path-to-repo>` is this Slice Planner checkout. The agent starts the server in your repo's folder (pass the path after `mcp` to serve another one).

Tools: `list_plans`, `get_plan(slug)` (JSON: target files, conventions, registration lines, methods), `get_brief(slug)` (the same as markdown instructions) and `update_status(slug, component, method?, status, note?)`. The agent may set `planned`, `in_progress` and `implemented`; only you mark items `done`, in the inspector. Progress shows on the map as it arrives.

To start, type the prompt `/mcp__slice-planner__implement_plan order` (the plan's slug) in Claude Code: it hands the agent the brief for that plan.

## Layout

| Path | What |
|---|---|
| `packages/core` | Pure TypeScript: facts schema, clustering, layers, slices, conventions, architecture map |
| `packages/adapters` | File system and process I/O (analyzer runner, `.planner/` stores) |
| `analyzers/dotnet` | Roslyn analyzer (C#) that emits facts JSON |
| `apps/cli` | `slice-planner` command, local HTTP server and API |
| `apps/web` | Next.js static UI (React Flow diagram) |

## Tests

```bash
npm test
dotnet test analyzers/dotnet/SlicePlanner.Analyzer.Tests
```
