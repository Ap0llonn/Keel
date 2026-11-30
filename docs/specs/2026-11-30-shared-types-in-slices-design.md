# Keel — Shared Types Shown in Each Slice — Design

*Date: 2026-11-30. Status: decided by Claude (the user handed over the design: "I'm letting you figure this out").*

## Intent

Types that no single slice owns (services, rules, validators, entities, base classes) land in the "Other" row. A slice that calls them draws long links down to the bottom of the map, crossing every other slice, and the flow becomes unreadable. The user wants each slice to show the types it calls inside its own row, even when that means one type appears in several rows.

## Decisions

1. **Copy, don't move.** A type in "Other" that a slice reaches is drawn in that slice's row, once per slice that reaches it. It leaves "Other". A type in "Other" that no slice reaches stays there.
2. **Reach** = following links from a slice's types (uses, implements, inherits, dispatches, planned) through "Other" types, transitively. A slice that calls `PricingService` also gets `TaxCalculator` when `PricingService` uses it. When an interface is reached, its implementations come with it (`IDiscountRule` brings `BulkDiscountRule`, `CouponDiscountRule`…), because the slice may run any of them.
3. **Only "Other" types are copied.** A link from one slice to a type owned by another slice stays a link between the two rows; copying slice-owned types would blur which slice owns what.
4. **Links stay in the row.** A link from a card to a type that has a copy in the same row goes to that copy.
5. **One type, many cards.** Every copy is the same type: clicking any copy selects the type and highlights all its cards; the inspector, "Open flow", "Move to" and plans work on the real type. A copy carries a small "shared" tag listing the other rows it appears in.
6. **Display only.** Done in the web app after interface pairing (`lib/shared.ts`), like pair cards. Core, the map format, plans and the MCP brief are unchanged.

## Approaches considered

- **Copies in the web app (chosen):** no format change; the map stays the source of truth.
- Assign shared types to one "home" slice in core: still leaves long links from every other slice. Rejected.
- Hide links to "Other": loses information. Rejected.
