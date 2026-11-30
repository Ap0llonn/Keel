# Hide Interfaces Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Hide every interface that has an implementing class on the map, redirecting its links to its implementation(s).

**Architecture:** `apps/web/lib/pairs.ts` already folds same-cell single-implementation interfaces into their class card. Generalize it to all rows/columns and several implementations, change `interfaceOf` to a list-valued `interfacesOf`, and update its consumers (violations, MapView, Inspector, page).

**Tech Stack:** TypeScript, React 19, Next 16, @xyflow/react 12, vitest.

**Spec:** `docs/specs/2026-11-30-hide-interfaces-design.md`

## Global Constraints

- Hidden: an interface node with ≥1 implementer = a non-interface node that is the `from` of an `implements` edge to it in the map.
- Links to a hidden interface go to each implementer; `implements` links between a hidden interface and its implementers are dropped; self-links dropped; duplicates (same from, to, kind, payload) drawn once.
- `classOf` holds only interfaces with exactly one implementer.
- Interfaces without implementers stay. Core, map schema and violation rules do not change.
- Cards show the class name only; the inspector lists every hidden interface of the class.

## Review Focus

- A link from X to a 3-implementation interface becomes 3 links, one per class — test in Task 1.
- A violation keyed on (X, IFoo) still marks the redirected X→Foo link, including when Foo stands for several interfaces — test in Task 1.
- A planned link to an interface (kind `planned`) is redirected, not dropped — test in Task 1.
- An interface implemented by a class in another row/column is hidden and its links follow the class — test in Task 1.
- A flow call through a multi-implementation hidden interface still offers a choice, never opens one arbitrarily — test in Task 1 (`classOf` has no entry for it; existing `resolveCall` tests cover the choice).

---

### Task 1: Hide all implemented interfaces in the drawn map

**Files:**
- Modify: `apps/web/lib/pairs.ts`, `apps/web/lib/violations.ts`
- Test: `apps/web/test/pairs.test.ts`, `apps/web/test/violations.test.ts`

**Interfaces:**
- Produces:
  - `Paired<M>` = `{ map: M; interfacesOf: Map<string, N[]>; classOf: Map<string, string> }` (N = node type of M). `interfacesOf`: class id → hidden interfaces it implements, sorted by name. `classOf`: interface id → its only implementer.
  - `pairInterfaces(map)` keeps its name and signature otherwise.
  - `edgeViolations(index, realOf, interfacesOf: Map<string, { id: string }[]>, edge)`.

- [ ] **Step 1: Write the failing tests** in `test/pairs.test.ts`. Replace `'keeps an interface with several implementations on its own card'` and `'keeps an interface whose implementation sits in another row or column'` (old behaviour) with:

```ts
it('hides an interface whose implementation sits in another row or column', () => {
  const m = { nodes: [node({ id: 'IRepo', typeKind: 'interface', column: 'logic' }), node({ id: 'Repo', column: 'data', row: 'Product' }), node({ id: 'Sup' })],
    edges: [impl('Repo', 'IRepo'), uses('Sup', 'IRepo')] };
  const p = pairInterfaces(m);
  expect(p.map.nodes.map((n) => n.id)).toEqual(['Repo', 'Sup']);
  expect(p.map.edges).toEqual([uses('Sup', 'Repo')]);
  expect(p.classOf.get('IRepo')).toBe('Repo');
  expect(p.interfacesOf.get('Repo')!.map((n) => n.id)).toEqual(['IRepo']);
});

it('hides an interface with several implementations and fans its links out', () => {
  const m = { nodes: [node({ id: 'IRule', typeKind: 'interface' }), node({ id: 'A' }), node({ id: 'B' }), node({ id: 'C' }), node({ id: 'Svc' })],
    edges: [impl('A', 'IRule'), impl('B', 'IRule'), impl('C', 'IRule'), uses('Svc', 'IRule'), { from: 'P', to: 'IRule', kind: 'planned' } as MapEdge] };
  const p = pairInterfaces(m);
  expect(p.map.nodes.map((n) => n.id)).not.toContain('IRule');
  expect(p.map.edges).toEqual([uses('Svc', 'A'), uses('Svc', 'B'), uses('Svc', 'C'),
    { from: 'P', to: 'A', kind: 'planned' }, { from: 'P', to: 'B', kind: 'planned' }, { from: 'P', to: 'C', kind: 'planned' }]);
  expect(p.classOf.has('IRule')).toBe(false);
  expect(p.interfacesOf.get('B')!.map((n) => n.id)).toEqual(['IRule']);
});

it('lists every hidden interface of a class, by name', () => {
  const m = { nodes: [node({ id: 'IB', typeKind: 'interface' }), node({ id: 'IA', typeKind: 'interface' }), node({ id: 'X' })],
    edges: [impl('X', 'IB'), impl('X', 'IA')] };
  expect(pairInterfaces(m).interfacesOf.get('X')!.map((n) => n.id)).toEqual(['IA', 'IB']);
});

it('keeps an interface with no implementation on the map', () => {
  const m = { nodes: [node({ id: 'IOrphan', typeKind: 'interface' }), node({ id: 'Svc' })], edges: [uses('Svc', 'IOrphan')] };
  expect(pairInterfaces(m).map).toBe(m);
});
```

Update the remaining existing tests to read `interfacesOf` (list) instead of `interfaceOf`. Delete `'pairs a class with the first of two pairable interfaces by name'` (superseded by `'lists every hidden interface…'`).

In `test/violations.test.ts`, change `edgeViolations` calls to pass `Map<string, {id}[]>` and add:

```ts
it('finds a violation keyed on any interface folded into either end', () => {
  const index = violationIndex({ violations: [v('X', 'IB', 'uses')] });
  const ifaces = new Map([['Foo', [{ id: 'IA' }, { id: 'IB' }]]]);
  expect(edgeViolations(index, (id) => id, ifaces, { from: 'X', to: 'Foo', kind: 'uses' })).toHaveLength(1);
});
```

(`v` = the file's existing violation fixture helper; add one taking `(from, to, edgeKind)` if absent.)

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run --root apps/web test/pairs.test.ts test/violations.test.ts`
Expected: FAIL (`interfacesOf` undefined; cross-cell and multi-implementation interfaces still drawn).

- [ ] **Step 3: Implement** the Global Constraints rule in `pairInterfaces`: each edge's `from`/`to` maps to the list of cards it stands for (an interface id → its implementers; others → itself) and the edge is emitted for every pair, skipping self-links, `implements` edges whose `to` is hidden, and duplicates. Keep returning the same `map` object when nothing is hidden. Update `edgeViolations` to expand each end to `[real, ...interfacesOf.get(real).map(i => i.id)]`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run --root apps/web test/pairs.test.ts test/violations.test.ts`
Expected: PASS. (`tsc` will fail in MapView/page until Task 2 — expected.)

- [ ] **Step 5: Commit**

```bash
git add apps/web/lib/pairs.ts apps/web/lib/violations.ts apps/web/test/pairs.test.ts apps/web/test/violations.test.ts
git commit -m "feat(web): hide every implemented interface, links go to its classes"
```

---

### Task 2: Class-only cards and an inspector listing interfaces

**Files:**
- Modify: `apps/web/components/MapView.tsx`, `apps/web/components/Inspector.tsx`, `apps/web/app/page.tsx`

**Interfaces:**
- Consumes: `Paired.interfacesOf`, `edgeViolations(..., interfacesOf, ...)` from Task 1.
- Produces: `MapView` prop `interfacesOf: Map<string, PlanningNode[]>` (replaces `interfaceOf`); `Inspector` prop `ifaces: PlanningNode[]` (replaces `iface`).

- [ ] **Step 1: MapView** — rename the prop; pass it to `edgeViolations`; drop the `iface` field from `TypeData` and the "I… / Class" title so a card shows `displayName(node.name)` (planned `interfaceName` display unchanged).

- [ ] **Step 2: Inspector** — `ifaces: PlanningNode[]`: title is the class name only; "used by" includes `uses` edges to the node or any of `ifaces`; violations include each interface's; render the existing "Interface … (n)" section once per interface.

- [ ] **Step 3: page.tsx** — pass `paired.interfacesOf` to MapView and `paired?.interfacesOf.get(selected.id) ?? []` to Inspector. Anything else reading `interfaceOf` follows the rename.

- [ ] **Step 4: Build and test**

Run: `npx tsc --noEmit -p apps/web && npx vitest run --root apps/web && npm run build -w apps/web`
Expected: all clean/passing.

- [ ] **Step 5: Verify in the preview** (controller): CleanApi map shows no `IOrderRepository`/`IPaymentService`/`INotificationService`/`IDiscountRule` cards; Order row Infrastructure shows `OrderRepository`, `PaymentService`, `NotificationService`; `PricingService` links to the three rules; OrderSupervisor's inspector lists `IOrderSupervisor`; no console errors.

- [ ] **Step 6: Commit**

```bash
git add apps/web/components/MapView.tsx apps/web/components/Inspector.tsx apps/web/app/page.tsx
git commit -m "feat(web): class-only cards; inspector lists the hidden interfaces"
```
