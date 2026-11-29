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
