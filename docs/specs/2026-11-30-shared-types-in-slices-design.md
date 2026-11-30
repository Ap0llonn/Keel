# Keel — Shared Types Shown in Each Slice — Design

*Date: 2026-11-30. Status: decided by Claude (the user handed over the design: "I'm letting you figure this out").*

## Intent

Types that no single slice owns (services, rules, validators, entities, base classes) land in the "Other" row. A slice that calls them draws long links down to the bottom of the map, crossing every other slice, and the flow becomes unreadable. The user wants each slice to show the types it calls inside its own row, even when that means one type appears in several rows.

## Decisions

*Revised the same day at the user's request: each slice is an independent snapshot, one class deep.*

1. **Copy, don't move.** A type that a slice's own types link to is drawn in that slice's row, once per slice that uses it. A type in "Other" that some slice uses leaves "Other", unless a type still in "Other" uses it directly.
2. **One class deep.** Only the direct links of the slice's own types count (uses, implements, inherits, dispatches, planned). If the slice uses `PricingService` and `PricingService` uses `TaxCalculator`, the slice shows `PricingService` only. Implementations of a used interface are not pulled in.
3. **Every slice is self-contained.** Types owned by another slice are copied too, so no link crosses from one slice to another. The owning slice keeps the real card.
4. **Links stay in the row.** A copy is a snapshot: it draws links only to cards in its own row (the slice's types, or other copies there). "Other" keeps the types no slice uses, plus what they use directly.
5. **One type, many cards.** Every copy is the same type: clicking any copy selects the type and highlights all its cards; the inspector, "Open flow", "Move to" and plans work on the real type. A copy carries a small "shared" tag listing the other rows it appears in.
6. **Display only.** Done in the web app after interface pairing (`lib/shared.ts`), like pair cards. Core, the map format, plans and the MCP brief are unchanged.

## Approaches considered

- **Copies in the web app (chosen):** no format change; the map stays the source of truth.
- Assign shared types to one "home" slice in core: still leaves long links from every other slice. Rejected.
- Hide links to "Other": loses information. Rejected.
