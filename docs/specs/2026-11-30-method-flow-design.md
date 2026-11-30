# Keel — Method Flow Drill-In — Design

*Date: 2026-11-30. Status: awaiting approval. The "method unrolling" piece deferred by `2026-11-29-role-columns-design.md` and `2026-11-29-paired-cards-design.md`.*

## Intent

The map shows which types talk to which. It does not show what happens *inside* a type. The user wants to click a type (for example `OrderSupervisor`) and read each of its methods as a straight flow, top to bottom, "like a book":

- each call to another method of the solution becomes a **call node** (`OrderRepository.FindAsync`, `ToDto`);
- each stretch of other code (a null check, a mapping, a `with` copy) becomes a small **code node**, whose source is shown in the side panel;
- following a call node drills into the method it calls.

Why: a supervisor that "reads like a book" should look like a straight line, and the details of plain code should be one click away without cluttering the flow. The main map must stay as it is: method detail is never drawn on it.

## Goals

1. **Drill-in view.** From a type card the user opens a separate view of that type. It replaces the map canvas (the header stays). The view shows one vertical column per method of the type, in source order. A trail at the top (`Map › OrderSupervisor.GetAsync › OrderRepository.FindAsync`) leads back; `Esc` goes back one step.
2. **Straight flow.** A method's steps sit in one column in source order, joined by short downward links. Nothing branches sideways.
3. **Call nodes.** A call to a method declared in the solution is a call node labelled `Type.Method` (with `await` shown as a small tag when awaited). Clicking it selects it; the side panel shows the statement's source and the target's signature, and an "Open" button (or double-click) drills into the target: the view switches to the target's type with the target method's column highlighted and scrolled into view.
4. **Code nodes.** Consecutive statements without a call node merge into one code node. It shows a one-line preview (its first line, trimmed). Selecting it shows its full source, with line numbers and file, in the side panel.
5. **Branch tags.** A step inside an `if`/`else`, `switch` section, loop, `try`/`catch`/`finally`, `using` block, lambda or conditional expression (`?:`, `?.`, `??`) carries a small tag naming it ("if o is null", "else", "foreach item in items", "catch", "in a lambda"), and is indented one step per level of nesting. The side panel shows the full condition.
6. **Interfaces.** A call made through an interface (`_repository.FindAsync` on `IOrderRepository`) shows and drills into the implementation when the interface has exactly one implementing class in the solution (same rule as pair cards), labelled `OrderRepository.FindAsync` with a "via IOrderRepository" tag. With several implementations the node shows the interface method with "N implementations"; "Open" offers a short list to pick from. With none, it is not drillable.
7. **Opening it.** A type card can be opened by double-clicking it, or with an "Open flow" button in the inspector. Clicking a method name in the inspector's method list opens the view on that method.
8. **What has no flow.** Planned (not yet built) components, standalone interfaces, abstract and extern methods have no flow: the "Open flow" button is absent or disabled with a one-line reason. A method whose body only throws `NotImplementedException` shows a single code node "not implemented".

9. **Constructors.** A constructor gets a column (`.ctor`) only when its body does more than assign fields from parameters.

**Non-goals:** planning or editing method flows; drawing real branches (flowchart diamonds); property accessors, field initializers and local functions as their own columns; languages other than C#; the MCP brief; any change to the main map, rows, columns or plans.

**Anti-goals:**
- Method detail appearing on the main map.
- Framework calls (`Select`, `ToList`, `Task.FromResult`, `Console.WriteLine`) as call nodes: a LINQ chain must not turn into a wall of nodes.
- A call node that drills into the wrong method (wrong overload, wrong implementation). Better not drillable than wrong.
- Waiting on Roslyn when opening a flow.

## Constraints

- **Steps are recorded at analysis time** (approach A below). The Roslyn analyzer (`analyzers/dotnet/Keel.Analyzer`) computes each method's steps when it builds `MethodFact`s; they travel through `facts.json` and the map. The web app only reads them. A flow is as fresh as the last `analyze`, like the map.
- `packages/core` stays pure: it validates and passes steps through; it may resolve a call's target to a map node id, but does no parsing.
- Format changes: facts `schemaVersion` 1 → 2, `MAP_SCHEMA_VERSION` 4 → 5. An older `facts.json` or `map.json` that fails validation is treated as missing and the repo is re-analyzed, as today for invalid files.
- **Flows stay out of `map.json`.** Steps are stored in `facts.json` only. Map method entries gain `signature` and `hasFlow: boolean`, nothing more, so the map the web loads stays the size it is. The local server adds `GET /api/flow?type=<typeId>`, which returns that type's flows from the cached facts (no Roslyn run; a local file read, effectively instant).
- **Size cap:** a code node's `text` is capped at 200 lines (the rest replaced by `…`); call nodes share their statement's span by index rather than repeating its text (see Data).

## Approaches

- **A. Record steps during `analyze` (chosen).** One extra walk of each method body in the pass Roslyn already makes. Drilling in is instant and offline. Costs: a bigger `facts.json`, and flows only refresh on re-analysis.
- B. Analyze one method on demand through the local server. Always fresh, but loading a solution takes seconds per drill-in, or needs a long-running Roslyn process. Rejected for the wait.
- C. Parse C# in the browser. No .NET dependency, but without semantic binding it cannot tell which `FindAsync` a call means, so call nodes would link to the wrong card. Rejected.

## Data

Each `MethodFact` gains `signature` and `flow: Flow | null` (null when the method has no body); both are required fields (`flow: null` in test fixtures and plan fixtures that build `MethodFact`s). `signature` is the method name plus parameter types as Roslyn displays them (`FindAsync(int)`), and is the key everywhere a method is referenced, including the web drill stack (`{ typeId, signature? }`). `TypeFact` gains `constructorFlow: Flow | null` for Goal 9.

```
Flow = { spans: Span[], steps: Step[] }   // steps point at spans by index
```

```
Step =
  | { kind: 'call',
      target: { typeId: string, method: string, signature: string },   // declaring type and method as bound by Roslyn
      implementations: { typeId: string, signature: string }[],        // for interface/abstract targets: concrete overrides in the solution
      awaited: boolean,
      span: number, context: Tag[] }                                 // index into Flow.spans
  | { kind: 'code', span: number, context: Tag[], notImplemented?: true }

Span = { file: string, startLine: number, endLine: number, text: string }   // text: the statement(s), as written
Tag  = { kind: 'if' | 'else' | 'switch' | 'loop' | 'try' | 'catch' | 'finally' | 'using' | 'lambda' | 'conditional' | 'local',
         label: string }                                                  // e.g. "if o is null", "foreach item in items"
```

`context` lists enclosing constructs from outermost to innermost; its length is the indent level.

### Rules for building steps

- **Which calls are call nodes:** invocations whose bound method is declared in a type the analyzer records in `facts.types` (the solution's own source, the same set `TypeExtractor` already keeps). Extension methods declared in such types count. A target the analyzer records but the map leaves out is still a call node, without "Open". Calls to generic methods use the original definition (`Repository<T>.FindAsync`). Everything else is code. Object creation (`new Order { … }`) is code.
- **Order:** steps follow evaluation order. A statement holding several solution calls yields one call node per call, innermost first (`ToDto(await _repo.FindAsync(id))` → `FindAsync`, then `ToDto`). Every call node of a statement shares that statement's span.
- **Code merging:** consecutive statements at the same nesting with no call node become one code node. A statement that holds a call node is not also a code node.
- **Expression bodies** (`=> expr`) are treated as one statement.
- **Method groups** (`orders.Select(ToDto)`) count as calls to `ToDto`, tagged `lambda` ("passed to Select").
- **Implementations** use Roslyn binding only, never name matching: for an interface target, `FindImplementationForInterfaceMember` on each class in `facts.types` that implements the interface (closed generics, explicit implementations and members inherited from a base class are handled by Roslyn); for a `virtual`/`abstract` target, the overrides found by walking each class's override chain. The `typeId`/`signature` recorded is the type that declares the implementing method. If Roslyn cannot bind a target, the step is a code node. Anything not bound exactly is not drillable.
- **Calls in a block header** (`if (await repo.ExistsAsync(id))`, `foreach (var x in await repo.ListAsync())`, `using (var c = Open())`, `switch (…)`, `while (…)`, `catch … when (…)`): the call node sits just before the block, with the *enclosing* context (outside the block's tag), and its span is the header line(s) only.
- **Local functions:** their steps are emitted where the local function is declared, tagged `local` ("local function Map"); a call to a local function is code.
- **Nested blocks:** the steps inside a block are emitted in place with the block's tag added to their `context`. The block's own header (the `if (...)` line) is not a separate step; its text is the tag label, trimmed to 40 characters.

## The view (web)

- A new component, `FlowView`, built on `@xyflow/react` like `MapView`, with its own simple layout: one column per method (width as map cards, gap as `LANE_W`), each step a node stacked downward; indent = 16 px per context level. Method header node at the top of each column shows the signature.
- Call nodes use the target's column colour (Entry/Logic/Data) so the reader sees the layer being called. Code nodes are grey and smaller.
- `page.tsx` keeps a drill stack `{ typeId, signature? }[]`; empty means the map. The trail renders the stack.
- The inspector shows the selected step: source span (file, lines, text in a monospaced block) for both kinds; target signature and "Open" for call nodes; the implementation chooser for several implementations.
- Targets: a call target is drillable when its type is a map node with a flow for that signature; a target that is not on the map (filtered out) shows as a call node without "Open".

## Testing

- **Analyzer (xUnit, CleanApi fixture):** `OrderSupervisor.GetAsync` → `[call IOrderRepository.FindAsync (awaited, implementations: OrderRepository), call ToDto (tag conditional)]`; `ListAsync` → `[call ListAsync, call ToDto (tag lambda "passed to Select")]` with the `.ToList()` folded away; `OrderRepository.CreateAsync` → one code node; a fixture method with `if`/`foreach`/`try` for tags and nesting; a `NotImplementedException` method; overloads resolve to the right signature.
- **Core:** schema round-trip; old v1 facts rejected; steps reach the map unchanged.
- **Web:** flow layout (columns, indent, order); drill stack (open, trail, Esc); interface resolution (one, several, none); non-drillable targets.

## Left to the builder

- Exact visuals (sizes, colours of tags), within the role-columns palette.
- Whether `FlowView` shares layout helpers with `layout.ts` or has its own file.
- How the drill state maps to the URL (optional).
