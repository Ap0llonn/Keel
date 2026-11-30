# Keel — Hide Interfaces on the Map — Design

*Date: 2026-11-30. Status: approved. Small change in `apps/web`, follows `2026-11-30-compact-map-cells-design.md`.*

## Intent

Interface cards carry little information on the map and crowd it: in a Clean Architecture repo the repository and service interfaces sit in Application while their classes sit in Infrastructure, so each appears twice and adds `implements` links. The user wants interfaces hidden so a row shows the classes that do the work.

## Goals

1. Every interface with at least one implementing class on the map is hidden, wherever that class sits (any row, any column).
2. Links to a hidden interface go to its implementation; with several implementations (`IDiscountRule`), to each of them. `implements` links between a hidden interface and its classes are dropped; duplicate links are drawn once.
3. Cards show the class name only ("OrderSupervisor", not "IOrderSupervisor / OrderSupervisor"). The inspector of a class lists every hidden interface it implements (name, file, methods), and its "used by" and violations include those interfaces'.
4. Interfaces with no implementing class on the map stay as cards. Planned components keep their planned interface name as today.
5. Always on; no toggle.
6. Rule violations keyed on a hidden interface still show on the redirected link; method-flow and endpoint drill-in keep resolving interface calls (single implementation opens it, several offer a choice).

**Non-goals:** changing core, the map schema or violation rules; hiding interfaces in the flow drill-in's own labels ("via IOrderRepository" stays).

**Anti-goals:** a violation or a planned link that disappears because its interface end was hidden; a call node that drills into the wrong implementation.

## Approaches

- **Hide all implemented interfaces, redirect links (chosen).** Extends the existing same-cell pairing (`lib/pairs.ts`) to every row and column and to several implementations.
- Toggle in the header: rejected, a control for something the user says carries little information.
- Keep multi-implementation interfaces visible: rejected, leaves `IDiscountRule` as the odd card out.

## Design

- `pairInterfaces` (lib/pairs.ts) drops the same-row/column condition and the single-implementation condition. Implementers are the non-interface `from` ends of `implements` edges on the map.
- `interfaceOf: Map<classId, N>` becomes `interfacesOf: Map<classId, N[]>` (sorted by name), because one class can implement several hidden interfaces and one interface can be hidden behind several classes. `classOf: Map<interfaceId, classId>` keeps only interfaces with exactly one implementation (flow resolution relies on it meaning "the" class).
- `edgeViolations` (lib/violations.ts) takes `interfacesOf` and checks the real id plus every folded interface id at both ends.
- MapView card title: class name only; Inspector takes `ifaces: PlanningNode[]` and lists each.
