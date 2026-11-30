# Slice Planner — Role Columns on the Map — Design

*Date: 2026-11-29. Status: approved. Changes the map layout of `2026-11-29-m2-map-view-design.md` (one column per lane) and the "+" slots of `2026-11-29-m3-slice-planning-design.md`.*

## Intent

The map is hard to read once a repo has more than a handful of kinds: every kind (Controller, Service, Handler, Policy, Repository, Command, Dto, Model…) adds a column to the right. The `FolderApi` fixture already has 8 columns plus "Unassigned". The user wants the map to read as **layers**: what belongs to the same layer sits in the same column, whatever its kind.

Why: the author uses the planner daily on real repos, where DDD, CQRS/MediatR and feature-folder layouts add kinds that are really parts of the same layer (a policy or an entity method is business logic, like the supervisor). A slice should read left to right as *entry → logic → data*.

This is the first of two pieces. The second, **method unrolling** (open a method and see its calls as a flow of nodes, with "code nodes" for inline code), is a later design and is out of scope here.

## Goals

1. The map has **three columns: Entry, Logic, Data**. Rows (slices, then "Other") are unchanged.
2. Every type on the map is placed in exactly one column:
   - **Classes with behaviour** take their kind's role: `entry` → Entry; `orchestration` → Logic; `data-access` → Data.
   - **Data types** (model role, or no methods) are placed **by usage**, because the same name means different things in different apps (a `Dto` can be an API contract or a mapping between the domain and the database):
     - used in a public method signature (parameter or return type, generics included) of an Entry type, **or** a message sent by an Entry type (the `dispatches` source of the MediatR link) → **Entry** (requests, responses, contract DTOs, commands);
     - else, used only by Data-column types, or exposed by a data-access base type (`DbSet<OrderRecord>` on a `DbContext`) → **Data** (database entities, persistence models);
     - else → **Logic** (domain entities like `Order`, value objects, domain DTOs).
   - **Everything else** (kinds with role `other`, unclustered classes such as `TaxCalculator` or `PricingService` users): the column of the types that use it when they all sit in one column; Logic when they are mixed or nothing uses it. The "Unassigned" column disappears.
   - **Interfaces** take the column of their implementation (the class column when paired).
3. A **manual override**: `.planner/conventions.json` gets an optional `columns` object, `{ "<type name or id>": "entry" | "logic" | "data" }`. A matching entry wins over the computed column. Re-analysis keeps the object as written.
   - **Applied instantly from the inspector:** a "Move to Entry / Logic / Data" control writes the override (keyed by type id) and the map is rebuilt from cached analysis results in well under a second, without running the .NET analyzer. "Reset to computed" removes the entry. Hand edits to `conventions.json` apply on the next rebuild (any move, a Re-analyze, or a server restart).
4. The inspector shows the node's column and **why** it is there, in one line (e.g. "Entry: returned by `OrdersController.Get`", "Data: `DbSet` on `AppDbContext`", "Logic: used by `OrderService`", "Data: set in conventions.json"), so a wrong guess is easy to spot and fix.
5. Inside a cell nodes are ordered: interfaces first, then by kind (in layer order), then by name. Each node keeps its kind tag.
6. **Planning:** a planned row has one "+" per column (not per kind). It opens a small menu of the kinds that belong to that column (kinds whose existing members mostly sit there, in layer order); picking one adds a component of that kind, as "+" does today.

**Non-goals:** method unrolling and code nodes (next design); changing rows, slices, focus mode, plan files, the MCP brief, naming, placement or the "New slice" preset (kinds still drive all of these); a column for "Other"-row types different from their slice-row peers; user-defined extra columns.

**Anti-goals:**
- A type placed by its name alone (e.g. every `*Dto` in Entry): the user was explicit that names mislead.
- A manual override lost on re-analysis.
- A column guess the user cannot see the reason for.

## Constraints

- Column placement is computed in `packages/core` (pure) while building the map; the web app only lays out what core says. Only core sees usage (method signatures, references, `DbSet` properties).
- Language-neutral: data-access base types come from the profile (`detection.dataAccess.baseTypes`, added in `c865554`); signature matching works on the type-name text the analyzer already records.
- Map schema version bumps (3 → 4) so cached maps are rebuilt.
- `conventions.json` keeps `schemaVersion: 1`; `columns` is optional.

## Approaches (chosen: by role, by usage, in core)

The user chose **columns by role** over columns by call depth (a deep chain would grow wide again), and **data types by usage** over by name (`*Request/*Response/*Dto` → Entry, `*Entity/*Record` → Data), because a "Dto" is a contract in one app and a database mapping in another.

Where to compute it has one sensible answer: in core, at map build time. Computing it in the web app from the lanes' roles cannot separate a contract `OrderDto` from a mapping `OrderDto`, since the web app does not see usage.

## Design

### Map model (`packages/core/src/map/buildMap.ts`)

```
Column = 'entry' | 'logic' | 'data'

MapNode {
  ...as today (lane = kind, kept for naming, tags and planning)
  column: Column
  columnReason: string        // one line, shown in the inspector
}
ArchitectureMap {
  ...as today
  columns: Column[]           // always ['entry', 'logic', 'data']
}
```

`lanes` stays in the map (kinds, roles, depth); the layout no longer makes a column per lane.

### Column placement (`packages/core/src/map/columns.ts`, new)

`placeColumns(facts, graph, clusters, layers, profile, overrides) → Map<typeId, { column, reason }>`, in this order:

1. **Override** from `conventions.columns`: key matched against the type id first, then the type name; a name matching several types applies to all of them.
2. **Role-placed classes:** a type in a kind whose role is `entry`, `orchestration` or `data-access` → Entry / Logic / Data. The role is read from `conventions.components[].role` (which keeps a user's or AI's edit), falling back to `conventions.layers`.
3. **Data types** (kind role `model`, or an unclustered type with no methods):
   - Entry when its name appears as a whole identifier in a parameter type or return type of a **public** method of an Entry type (`Task<ActionResult<OrderDto>>` matches `OrderDto`), or it is a message an Entry type dispatches.
   - Data when a type deriving from a profile data-access base type has a property whose type text names it (`DbSet<OrderRecord>`), or every type that uses it is in the Data column.
   - Logic otherwise.
   - A data type used only as a property type of other data types follows them: inside an Entry contract → Entry (`AddressDto` in `OrderDto`), inside a Data model → Data (`OrderLineRecord` in `OrderRecord`).
4. **Remaining types** (role `other`, unclustered classes): the single column of their users; Logic when users span columns or there are none.
5. **Interfaces and base types:** an interface takes the column of its implementing type, whatever that type is (a record implementing `IQuery<T>` included; first implementation by name when several). A base class takes the column of the types deriving from it when they all sit in one column (`Repository<T>` → Data, a base controller → Entry, `AggregateRoot` → Logic).

**Users.** Wherever a step looks at "the types that use it", users are the `uses` relation (constructor dependencies and references) **plus** implementing and deriving types. Steps 3–5 are resolved together, repeating until no placement changes, so a type placed late (e.g. `AppDb`, a 0-method holder used only by repositories → Data) can still decide the types that depend on it.

Reasons are short and name one example (the first by name) of what put the type there.

### Planning map (`packages/core/src/plan/mergeIntoMap.ts`)

- A **planned** node's column comes from its kind: the column most of that kind's existing nodes sit in (ties → Logic); a kind with no existing nodes falls back to its role (`model` → Logic).
- Folded components keep the real node's column.
- `PlanningMap.plannedRows` is unchanged; the slots become per column (below).

### Conventions (`packages/core/src/conventions/`)

- `Conventions.columns?: Record<string, Column>`.
- `mergeConventions` carries `previous.columns` over unchanged (the user owns it).
- `parseConventions` (or the existing loader) validates values; an invalid entry is dropped with a diagnostic on the map ("conventions.json: columns.OrderDto: must be entry, logic or data").

### Cached facts and the column endpoint (`packages/adapters`, `apps/cli`)

- `runAnalysis` also writes the analyzer's facts to `.planner/facts.json`; `mapStore`'s `.gitignore` handling adds `facts.json` next to `map.json` (a cache, never committed).
- `PUT /api/columns` (requires the `x-slice-planner: 1` header) with `{ typeId, column: 'entry' | 'logic' | 'data' | null }`: sets or removes `conventions.columns[typeId]`, writes `conventions.json` (2-space JSON, trailing newline, atomic write), rebuilds the map with `buildArchitectureMap(facts, conventions)`, writes `map.json`, and returns the new map. Unknown type id → 404; invalid column → 400.
- If `facts.json` is missing (a map cached before this change), the endpoint returns `409 { error: 'Re-analyze once to enable moving types' }` and the inspector shows that message with a Re-analyze button.
- On server start with a cached map, the map is rebuilt from `facts.json` + `conventions.json` when both exist, so hand edits to `columns` apply after a restart.
- While an analysis is running, the endpoint returns `409` ("Analysis in progress") rather than racing it.

### Web (`apps/web`)

- `lib/layout.ts`: three columns from `map.columns`, cells keyed by `row × column`, ordering per Goal 5. `LANE_W` becomes the column width; cells may stack more nodes than today.
- Column headers: "Entry", "Logic", "Data" with the existing role colours (entry / orchestration / data-access).
- Node card: kind tag shown (it is no longer implied by the column header).
- Slots: one per `(planned row, column)`; the "+" opens a menu of the column's kinds (Goal 6). The `+` button label becomes "+ Add…".
- Inspector: a "Column" line with the reason (Goal 4), a "Move to" select (Entry / Logic / Data) and, when overridden, "Reset to computed". The map updates from the endpoint's response; the change also shows in other tabs through the existing map polling.
- Edges are unchanged; edges between nodes of the same column are allowed and drawn as today.

## Calls made by Claude (correct if wrong)

- Moving a type from the inspector applies instantly by rebuilding the map from cached facts in `.planner/facts.json` (the user picked instant over re-analyze, reviewer question 1); the override is keyed by type id when set from the inspector.

- Three fixed columns; no "Models" or "Unassigned" column.
- Leftover types follow their users; Logic when mixed.
- Override lives in `conventions.json` under `columns`, keyed by type name or id.
- The "+" in a planned row is per column with a kind menu.
- A data type used both in a controller signature and by a repository goes to Entry (the contract wins).
- Signature matching is by whole identifier in the recorded type text; no new analyzer data.
- "Users" include implementing and deriving types, so base classes and interfaces follow their implementations (reviewer question 2).
- Data types nested in a contract or a persistence model follow it; data-type placement repeats until stable (reviewer question 3).
- A kind's role comes from `components[].role` first, so a user's re-role is respected (reviewer question 4).

## Left to the builder

- Exact reason wording, styling of the kind tag and the "+" menu.
- Column width and vertical spacing of crowded cells.
- Whether `placeColumns` takes the already-built graph or rebuilds it.
