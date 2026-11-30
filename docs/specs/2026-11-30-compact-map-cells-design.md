# Keel — Compact Map Cells — Design

*Date: 2026-11-30. Status: approved. Small change to the map layout in `apps/web`.*

## Intent

With a richer codebase (the CleanApi fixture now has services, discount rules, DTOs and domain types) a slice row becomes unreadable: the Order row's Application column is 14 cards stacked in one 280px column, and half the cards are data types. The user opens a row to see **what is connected to that flow** at a glance, and clicks a card when they want detail. The main problem they see is that a column cell can only hold one card across.

## Goals

1. **Cards wrap side by side.** A crowded row × column cell lays its cards out in up to 3 columns; the style column widens to fit. Cards keep today's order (interfaces first, then lane order, then name), filled left to right, top to bottom.
2. **Data types become chips.** A type with no methods that is not an interface (DTOs, records, plain models, enums, exceptions) is drawn as a small chip in a strip under the cell's cards, not as a full card. Clicking a chip selects it and opens the inspector exactly as a card does. Types with behaviour (controllers, supervisors, services, repositories, rules, entities with methods like `Order`) stay full cards.
3. **The flow reads at a glance.** In the CleanApi Order row, the Application column goes from 14 stacked cards to about 3 rows of 2–3 cards plus one chip strip.

**Non-goals:** changing what core puts in a row (shared types per slice stay as they are); hiding links until selection (approach C, possibly later); changing card badges; changes to the flow drill-in or endpoint views.

**Anti-goals:**
- A data type that becomes unreachable: every chip is clickable and selectable.
- A rule violation that disappears because its end became a chip.
- Layout that jumps when a row is planned or re-analyzed with the same types (must stay deterministic).

## Approaches

- **A. Wrap only.** Cells lay cards 2–3 across. Smallest change, but every DTO and enum still costs a full card.
- **B. Wrap + data types as chips (chosen by the user).** Only behaviour gets full cards; data types are a compact strip. Fewest cards for "what is connected to this flow", detail one click away.
- C. B + links only on hover/selection. Fixes the merged link lines but loses the at-a-glance picture; left for later if links remain hard to read.

## Design

- **Which nodes are chips** (my call): real (non-planned) nodes with `typeKind !== 'interface'` and `methods.length === 0`, and not an end of any violation edge. Planned nodes stay cards (they carry plan status and the "+" slot logic).
- **Columns per cell** (my call): each style column gets a card count across `k = min(3, max over its rows of ceil(cards / 4))`, at least 1, so a column only widens when some row would otherwise be taller than 4 cards. All cells of that column use the same `k`, so cards line up vertically across rows. Column x positions become cumulative widths instead of `index * LANE_W`.
- **Chip strip:** below the cell's cards, chips flow left to right and wrap within the cell width; a chip shows the type name and a small kind tag (Dto, Model, enum). Row height accounts for card rows + chip lines + the planned "+" slot.
- **Links** (my call): links are not drawn to or from chips (data-type links are what made the column bus noisy). Selecting a card highlights the chips it uses; the inspector already lists its dependencies.
- **Link sides:** `edgeHandles` and `columnStackIndex` work on the grid position (column + grid row/column inside the cell) instead of y alone, so cards beside each other in one cell join side to side and "adjacent" still means directly above/below.
- **Where:** layout in `apps/web/lib/layout.ts` (pure, unit-tested), rendering in `components/MapView.tsx` (a chip node type), styles alongside existing card styles. Core and the map schema do not change.

## Left to the builder

Exact chip styling and widths; minimap appearance of chips; how the "+" slot sits in a widened cell (first free grid spot or a full-width row under the cards).
