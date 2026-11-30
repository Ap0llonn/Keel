# Slice Planner — Paired Cards and Vertical Links — Design

*Date: 2026-11-29. Status: approved. A small change on top of `2026-11-29-role-columns-design.md`.*

## Intent

With role columns, a built slice shows `IOrderSupervisor` and `OrderSupervisor` as two cards joined by an "implements" link, and links between cards of the same column loop out of the right side and back into the left. The flow is hard to follow. The user wants an interface and its implementation on one card (as planned components already show, "IOrderSupervisor / OrderSupervisor"), and links between cards of the same column drawn top-to-bottom.

## Goals

1. **Pair cards.** An interface with **exactly one** implementing class in the same row and column is shown with that class as one card titled "IOrderSupervisor / OrderSupervisor". Links to or from either type attach to the card; the "implements" link between the two is not drawn; duplicate links that result are drawn once.
2. An interface with several implementations, or whose implementation sits in another row or column, stays a card of its own.
3. **Vertical links.** A link between two cards in the same column leaves the bottom of the upper card and enters the top of the lower one. Links across columns stay right side → left side.
4. **Inspector.** Selecting a pair card (or following a link to the interface) inspects the class, with an "Interface" section listing the interface's name and methods. "Move to" moves the class; the interface follows it (role-columns step 5), so the pair moves together.

**Non-goals:** changing core, the map format, plans, the MCP brief or column placement; method unrolling.

## Approaches

- **In the web app (chosen):** pairing is a display concern; the map, plans and MCP keep real type ids.
- In core: would change the map schema and everything that resolves type ids. Rejected as more costly with no gain for the user.

## Calls made by Claude

- Pair only with exactly one implementation; a class implementing two pairable interfaces pairs with the first by name.
- The card shows the class's kind, status tags and method count.
