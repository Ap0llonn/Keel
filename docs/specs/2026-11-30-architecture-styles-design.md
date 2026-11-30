# Keel — Architecture Styles and Rules — Design

> Revised 2026-11-30 at the user's request: the style is detected from the code and cannot be changed, so the map stays faithful to the codebase.

*Date: 2026-11-30. Status: awaiting approval. First of three projects: (1) architecture styles + rules (this document), (2) richer violation tooling if needed after (1) ships, (3) templates that generate an app skeleton in a chosen style. (3) builds on the style definitions defined here.*

## Intent

Keel draws every repo the same way: three columns (Entry, Logic, Data), one row per slice detected from type names. Real backends follow different architectures, and the user works with several. They want Keel to:

- **show the architecture the project actually follows**, in that architecture's own terms (a Clean Architecture repo reads Presentation → Application → Domain ← Infrastructure; a vertical-slices repo reads as one row per feature folder);
- **check it**: a link that breaks the chosen architecture's rules is visible on the map, with the rule it breaks;
- **plan new work in that style**, through the existing slice planning;
- later (project 3), **generate a new app's skeleton** from the same style definition.

The first two styles are **Clean Architecture** and **vertical slices**, detected from the code. The current Entry/Logic/Data layout stays as a third style, **layered**, and is the default.

## Goals

1. **Styles are data.** A style is a JSON definition in `packages/core/src/styles/` (like `profiles/csharp.json`), validated by a Zod schema. It describes the style's columns, how a type is placed in a column, where rows come from, and which dependencies are allowed. Three built-in styles: `layered`, `clean`, `vertical-slices`. Adding a style is adding a file; no code per style.
2. **One style per repo, always detected from the code.** The style is never chosen: it is detected from the facts each time the map is built, and shown read-only in the header with the reason it was detected (for example "Projects CleanApi.Application, CleanApi.Domain, CleanApi.Infrastructure").
3. **Clean Architecture view.** Four columns: Presentation, Application, Domain, Infrastructure. Types are placed by the **project** or **namespace** they live in. Rows stay the slices detected today (Order, Product, User). An interface in Application implemented in Infrastructure is drawn as two cards linked by `implements`, not as one pair card; pair cards still apply when interface and class sit in the same column (pairing already requires the same column).
4. **Vertical slices view.** Columns stay Entry / Logic / Data (placement as today). Rows come from **feature folders**: the folder right under a feature root (`Features/Orders/...` → row "Orders"). Types under a shared root (`Shared/`, `Common/`) go to a "Shared" row. Everything else goes to "Other".
5. **Rules and violations.** Each style lists allowed dependencies between its columns, and whether slice rows may depend on each other. Core checks every map edge against the current style and records the violations. The map draws violating links in red; a header counter "N violations" opens a list; each violation says which rule it breaks in one line ("Domain must not depend on Infrastructure: Order uses OrderRepository"). The inspector lists the selected type's violations.
6. **The MCP brief** states the style, its columns and its rules, so an agent implementing a plan follows them, and lists current violations touching the plan's slice.

**Non-goals:** user-defined style files in the repo (the format allows it later; not loaded now); more styles (hexagonal, onion, n-tier, modular monolith) — each is a later JSON file; generating code or projects (project 3); rules inside one column or one row; method-level rules; fixing violations automatically; a row per use case in vertical slices (the user chose one row per feature folder).

**Anti-goals:**
- A style or rule hard-coded in TypeScript (breaks Goal 1 and project 3).
- A violation shown without the rule it breaks.
- A repo flooded with red because the detected style is not the one the team intended: the map shows what the code does, and the header says why the style was detected.
- Losing manual column overrides when switching style and back.

## Constraints

- Placement, rows and violations are computed in `packages/core` (pure) while building the map. Only core sees projects, namespaces and files. The web app lays out and colours what core returns.
- Map schema bumps 5 → 6 (and 6 → 7 when the style became read-only). `conventions.json` keeps `schemaVersion: 1`; new fields are optional, and the old flat `columns` object is read as overrides for `layered`.
- The `Column` type stops being the union `'entry' | 'logic' | 'data'`: a column is a string id defined by the current style. Code that lists the three columns (`COLUMNS`, `COLUMN_LABEL`, `COLUMN_ROLE`, the inspector's "Move to" options, the layout) reads them from the map instead.
- Language-neutral: matchers work on project names, namespaces and repo-relative file paths, which every analyzer records.

## Approaches

- **A. Styles as data (chosen by the user).** JSON definitions + one generic engine in core for placement, rows and rules. Costs a small, general rule format up front; buys new styles as files and a definition that templates (project 3) can generate from.
- B. One TypeScript module per style. Quicker for two styles, but each style is code, custom styles are impossible, and templates would describe each style again. Rejected.
- C. Views computed in the web app. The web app does not see projects or folders, and violations would not reach the MCP brief. Rejected.

## Data

### Style definition (`packages/core/src/styles/<id>.json`)

```jsonc
{
  "id": "clean",
  "displayName": "Clean Architecture",
  "columns": [
    {
      "id": "presentation", "label": "Presentation", "subtitle": "API",
      // first matching rule wins, top to bottom; the first column whose rules match takes the type
      "place": [ { "project": "(\\.|^)(Api|Web|WebApi|Presentation|Host)$" }, { "namespace": "\\.(Api|Web|Presentation)(\\.|$)" } ],
      "fallbackFromLayer": "entry",          // a type no rule places, whose computed layered column is Entry, lands here
      "planRoles": ["entry"]                  // roles of kinds a "+" in this column offers
    },
    { "id": "application", "label": "Application", "subtitle": "use cases",
      "place": [ { "project": "\\.Application$" }, { "namespace": "\\.Application(\\.|$)" } ],
      "fallbackFromLayer": "logic", "planRoles": ["orchestration"] },
    { "id": "domain", "label": "Domain", "subtitle": "entities",
      "place": [ { "project": "\\.(Domain|Core)$" }, { "namespace": "\\.(Domain|Core)(\\.|$)" } ],
      "planRoles": ["model"] },
    { "id": "infrastructure", "label": "Infrastructure", "subtitle": "data & services",
      "place": [ { "project": "\\.(Infrastructure|Persistence|Data)$" }, { "namespace": "\\.(Infrastructure|Persistence)(\\.|$)" } ],
      "fallbackFromLayer": "data", "planRoles": ["data-access"] }
  ],
  "rows": { "source": "slices" },
  "rules": {
    "columns": {
      "presentation":   ["application", "domain"],
      "application":    ["domain"],
      "domain":         [],
      "infrastructure": ["application", "domain"]
    },
    "rowsIndependent": false
  },
  "detect": { "projects": ["\\.Domain$", "\\.Application$", "\\.Infrastructure$"], "minMatches": 2 }
}
```

```jsonc
{
  "id": "vertical-slices",
  "displayName": "Vertical slices",
  "columns": [
    { "id": "entry", "label": "Entry", "place": [ { "layer": "entry" } ], "planRoles": ["entry"] },
    { "id": "logic", "label": "Logic", "place": [ { "layer": "logic" } ], "planRoles": ["orchestration", "model"] },
    { "id": "data",  "label": "Data",  "place": [ { "layer": "data" } ],  "planRoles": ["data-access"] }
  ],
  "rows": { "source": "folders", "featureRoots": ["Features", "Modules", "Slices"], "sharedRoots": ["Shared", "Common"] },
  "rules": { "columns": null, "rowsIndependent": true },
  "detect": { "folders": ["(^|/)(Features|Slices)/[^/]+/"], "minMatches": 3 }
}
```

`layered` is the same as `vertical-slices` with `"rows": { "source": "slices" }`, `"rules": { "columns": null, "rowsIndependent": false }` and no `detect` (the fallback). **Layered checks nothing:** it is the neutral view for a repo that follows no declared style, and its usage-based placement (models used by repositories land in Data, helpers follow their users) makes "upward" links normal; rules there would paint every default repo red.

**Matchers** (a `place` entry; all keys in one entry must match): `project` (regex on the type's project name), `namespace` (regex), `file` (regex on the repo-relative path, `/` separators), `layer` (`entry` | `logic` | `data`: the column today's `placeColumns` computes, reasons included). A type no column's rules match goes to the column whose `fallbackFromLayer` equals its computed layer; if none, to the first column. The placement reason names the rule ("Domain: project CleanApi.Domain", "Application: computed Logic (no project rule matched)").

**Rules:** `columns` maps each column to the columns it may depend on (its own column is always allowed); `null` means no column rule. An edge breaks a column rule when `from`'s column ≠ `to`'s column and `to`'s column is not listed for `from`'s. `rowsIndependent: true`: an edge from one slice row to another slice row is a violation; edges to or from "Shared" and "Other" are not. All edge kinds count (`uses`, `implements`, `inherits`, `dispatches`): Infrastructure implementing an Application interface is an Infrastructure → Application dependency, which Clean allows. Only edges between two analysed map nodes are checked: planned nodes and "not in the map" placeholders never produce violations. Composition-root wiring (`Program.cs` registrations) is not a type edge, so it needs no exemption.

**Detection** (each time the map is built): styles with a `detect` block are tried in file order (`clean`, then `vertical-slices`); `projects` regexes count matching distinct project names, `folders` regexes count matching type files; the first style with at least `minMatches` wins; otherwise `layered`.

### Conventions (`.keel/conventions.json`)

```
columns?: Record<string, Record<string, string>>                       // style id → { type id or name → column id }
```

The old flat form `{ "<type>": "entry" }` is read as `{ "layered": { ... } }` and written back in the new form. There is no `architecture` field: an old file that still has one is read and the field ignored. A re-analysis keeps `columns` as written. An override naming a column the style does not have is ignored with a map diagnostic.

### Map (schema 7)

```
ArchitectureMap {
  ...as today
  style: { id: string, displayName: string, reason: string }   // always the detected style
  columns: { id: string, label: string, subtitle: string | null }[]   // replaces Column[]
  violations: Violation[]
}
MapNode.column: string                                     // a column id of map.columns
Violation { from: string, to: string, edgeKind: MapEdge['kind'], rule: 'column' | 'rows', message: string }
```

`message` is the one line shown everywhere ("Domain must not depend on Infrastructure: Order uses OrderRepository"; "Slices must not depend on each other: Orders uses CustomerRepository (Customers)").

### Server and MCP

- The column endpoint (`PUT /api/columns`) writes under the detected style's key.
- `get_brief` adds an "Architecture" section: style name, columns with their placement in a few words, the rules in plain sentences, and the current violations whose `from` or `to` is in the plan's slice.

## The view (web)

- **Header:** a read-only style label ("Clean Architecture", tooltip "Detected: <reason>") next to the solution name, then a violations counter ("3 violations", red; hidden at 0). The counter toggles a panel listing violations grouped by rule; clicking one selects its `from` type.
- **Layout:** columns and their labels come from `map.columns`; the "+" slot of a planned row offers kinds whose role is in the column's `planRoles` (planned components are placed by those roles; project and namespace rules do not apply to planned components).
- **Edges:** an edge with a violation is solid red, with the message as its tooltip; it stays red on shared copies (copies keep the edge's flags).
- **Inspector:** the column line shows the style's column label and reason; "Move to" lists the style's columns; a "Violations" section lists the selected type's violations.

## Testing

- **Core, style schema:** the three built-in files validate; a style with a rule naming an unknown column is rejected.
- **Core, CleanApi with `clean`:** OrdersController → presentation, OrderSupervisor and IOrderRepository → application, Order → domain, OrderRepository and Repository<T> → infrastructure; zero violations. A synthetic facts case where a Domain type uses an Infrastructure type yields exactly one column violation with the expected message. `layered` on both fixtures yields zero violations.
- **Core, FolderApi with `vertical-slices`:** rows Customers, Orders, Shared; a synthetic edge Orders → Customers yields one rows violation; Orders → Shared yields none.
- **Core, detection:** CleanApi → `clean`; FolderApi → `vertical-slices`; a repo with neither → `layered`; each result carries its reason.
- **Core, overrides:** an old flat `columns` file is read as `layered` overrides; switching to `clean` and back keeps them.
- **Web:** layout with four columns; red edges and counter from `violations`; style switch calls the endpoint and redraws.

## Calls made by Claude (to check)

- Row source per style: Clean keeps today's name-based slices; vertical slices use feature folders, plural folder names as row names ("Orders").
- Detection order and thresholds (`clean` first, at least 2 of the 3 project names; vertical slices at least 3 files under `Features/` or `Slices/`).
- Layered has no rules (see above): only styles the repo declares are checked.
- Shared and Other rows never count as slice-to-slice violations.

## Settled after the builder check

- **Rows in vertical slices** come from folders only. `detectSlices` still supplies component kinds and the slice template for planning. A plan's slice maps to a folder row when their stems match after singularising (`Order` ↔ `Orders`); a plan with no matching folder gets its own row named after the plan. "Shared" and "Other" cannot be planned into. "Violations touching the plan's slice" uses that same match.
- **Shared copies** (`lib/shared.ts`, each slice a self-contained snapshot) apply in every style; a real "Shared" row is a slice-like row for copying purposes, so a Shared type used by Orders is also drawn in Orders, and its own card stays in Shared. Violations are computed in core on real rows, before copies: an edge into Shared is never a rows violation, whichever card draws it.
- **Repository<T>** and other types with no slice row sit in "Other" as today; in Clean they are placed in a column by project like any type.
- **Overrides across styles:** overrides are stored per style. Existing flat overrides become `layered` overrides; if detection then picks another style, a one-time map diagnostic says "Column overrides saved for Layered do not apply to <style>". An override naming a column the style lacks is ignored with a diagnostic. Diagnostics already show in the UI.
- **Old maps** are always rebuilt from `facts.json` (schema 6 makes them invalid); no fallback reader.
- **Split pairs:** an interface and its class in different columns are two nodes on the map; plans are unchanged (they reference components by kind and name).

## Left to the builder

- Exact visual style of red edges, counter and panel, within the current palette.
- File split inside `packages/core/src/styles/` (schema, engine, detection).
- Wording of placement reasons and brief sentences, keeping the formats above.
