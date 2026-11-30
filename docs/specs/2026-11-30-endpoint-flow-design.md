# Keel — End-to-End Endpoint Flow — Design

*Date: 2026-11-30. Status: approved by the user ("Approve the design"). Builds on `2026-11-30-method-flow-design.md` (method flows, drill-in).*

## Intent

The drill-in shows one method at a time: to follow `GET api/orders` from the controller to the database the user clicks a call, then the next, then the next. The user wants to pick a route and read everything it runs **in one column, top to bottom**, with every call already unfolded under the line that makes it: Controller → Supervisor → Repository, without clicking at each level.

## Goals

1. **Endpoint list.** A header button "Endpoints" opens a list of the repo's routes grouped by controller (`GET api/orders`, `POST api/orders`…). A controller's inspector also lists its routes. Choosing one opens the endpoint view.
2. **One column, everything unfolded.** The endpoint view starts with the flow of the route's method. Under each call node whose target can be opened (same rules as the drill-in's `resolveCall`), the callee's flow is inserted, indented one level, with a left bar in the colour of the callee's map column; recursively, at every depth.
3. **Collapsible calls.** Every expanded call node has a fold toggle; folding hides its subtree. All expanded by default.
4. **Several implementations.** A call with several implementations shows a small inline chooser (one button per implementation) instead of a subtree; picking one expands it there. The choice is remembered while the view is open.
5. **Limits.** A call to a method already on the path from the root shows a "recursive" tag and is not expanded. Expansion stops at depth 10 with a "depth limit" tag.
6. **MediatR.** `mediator.Send(message)` / `Publish(message)` becomes a call node to the handler's `Handle` method (tag "via mediator"), expanded like any call. Several handlers (notifications) → implementations, so the chooser applies.
7. **Side panel and exits.** Selecting a step shows the same details as the drill-in (source span, target, "Open" into the classic drill-in). The trail reads `Map › GET api/orders`; `Esc` goes back to the map.

**Non-goals:** minimal APIs and endpoints that are not controller actions beyond what the analyzer already records; editing or planning from this view; showing framework calls; following calls into code outside the solution; a diagram layout other than one column.

**Anti-goals:** a call expanded into the wrong method (resolution rules are the drill-in's: better not expanded than wrong); a view that waits on Roslyn (flows come from the cached facts, as today); an infinite tree.

## Constraints

- No new analysis pass: flows come from `GET /api/flow?type=` (cached facts). The web fetches each type's flows once, as it reaches them.
- **Map schema 7 → 8:** the map gains `endpoints: { id, httpMethod, route, typeId, method, signature }[]`, built in core from `facts.endpoints` (signature = the type's method with that name whose flow span contains the endpoint's line, else the only method with that name; endpoints whose type is not a map node are dropped).
- **Facts schema 2 → 3** (forces a re-analysis so flows carry the MediatR steps): a call step gains optional `dispatched: true`. The analyzer recognises an invocation of `Send`/`Publish` on `MediatR.IMediator`, `ISender` or `IPublisher` whose argument's static type implements a MediatR message interface; the target is the `Handle` method of the solution handler implementing `IRequestHandler<TMessage,…>` / `INotificationHandler<TMessage>`; several handlers → `implementations`. No handler in the solution → the statement stays code.
- Rendering reuses the drill-in's step visuals (call / code node styles, tags, `callView`, `resolveCall`) so both views read the same.

## Approaches

- **Inline tree in one column (chosen):** what the user asked for; reads like a book.
- One column per method side by side: too wide past 3–4 levels; rejected.
- Keep drilling level by level: the problem being solved; rejected.

## Left to the builder

- Exact visuals (indent width, fold toggle, bar colour intensity) within the drill-in's look.
- Whether the endpoint view shares the drill-in's React Flow canvas setup or a simpler list renderer, as long as it scrolls and selects like the drill-in.
- Ordering inside the endpoint list (route then HTTP method is a sensible default).

## Calls made by Claude (after the builder check)

1. **MediatR testing.** Analyzer unit tests use in-memory compilations with stub `MediatR` interfaces (no network). `fixtures/dotnet/FolderApi` already references MediatR 12.4.1 and calls `_mediator.Send(new CancelOrderCommand(id))`: it is the end-to-end check. The facts 2 → 3 bump rejects old cached facts, which are re-analyzed on next run (intended).
2. **Argument types.** The message type is the argument's static type, so `Send(new X())`, `Send<TResponse>(IRequest<TResponse>)` and `Publish<T>(T)` all resolve. An argument typed `object` or `dynamic` gives no handler: the statement stays code.
3. **Dispatched target.** The step's `target` is the handler's `Handle` method (not `IMediator.Send`), with `dispatched: true`. Several handlers → `target` is the first, every handler is in `implementations`.
4. **Endpoint → method.** `MethodFact` has no declaration line; the signature is the method with that name whose flow's first span starts nearest after the endpoint's line (the route attribute sits just above the body), else the only method with that name, else the first by signature order.
5. **Endpoints without a flow** (abstract, no body) are still listed; the view shows the route header and "No body to show".
6. **Open / Esc.** "Open" from the endpoint view pushes the classic drill-in on top; `Esc` there returns to the endpoint view, and `Esc` again returns to the map.
7. **Recursion key** is the resolved `typeId` + signature (after picking the implementation).
8. **Chooser choices** are kept per call path (the chain of step indexes from the root), for as long as the endpoint view is open.
