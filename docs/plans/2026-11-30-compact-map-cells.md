# Compact Map Cells Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Crowded map cells wrap their cards up to 3 across, and method-less data types are drawn as small clickable chips instead of full cards.

**Architecture:** All geometry stays in the pure `apps/web/lib/layout.ts` (unit-tested): per-column card count across, cumulative column widths, grid positions for cards, flowed positions for chips. `components/MapView.tsx` renders a new `chip` node type, sizes bands/headers from the layout's column widths, and skips links that touch a chip. Core and the map schema do not change.

**Tech Stack:** TypeScript, React 19, Next 16, @xyflow/react 12, vitest.

**Spec:** `docs/specs/2026-11-30-compact-map-cells-design.md`

## Global Constraints

- Up to **3** cards across per cell; a column widens only when some row would otherwise be taller than **4** cards: `k = min(3, max(1, max over rows of ceil(cardsInCell / 4)))`, one `k` per style column.
- Card order in a cell is unchanged (interfaces first, then lane order, then name), filled left to right, top to bottom.
- Chip = real node (`planned`, `folded` and `missing` all falsy) with `typeKind !== 'interface'`, `methods.length === 0`, and whose real id is not the `from` or `to` of any `map.violations` entry.
- No links are drawn to or from chips. Every chip is clickable/selectable and opens the inspector like a card.
- Layout is deterministic: same map in, same positions out.
- Existing constants keep their values: `NODE_W = 280`, `NODE_H = 52`, `GAP = 14`, `LANE_W = 320`, `ROW_PAD = 28`, `HEADER_H = 40`. Cell inset stays `(LANE_W - NODE_W) / 2 = 20`.

## Review Focus

- A row with chips but no cards in a cell (e.g. a Domain cell of only DTOs/enums) must still get a band tall enough for its chips — test in Task 2.
- A very long type name must not make a chip wider than its cell — test in Task 2 (`chipWidth` is capped at the cell's inner width).
- A shared data type drawn in several rows (card ids are copies, see `lib/shared`) must be a chip in every row and select the real id — test in Task 2 (`chipIdsOf` maps through `originOf`); Task 3 selects via `origin(id)`.
- A planned "+" slot in a widened cell must not overlap a card or the chip strip — test in Task 2 (slot takes the next grid spot; never-overlap test includes slots and chips).
- Two cards beside each other in one cell must link side to side, not through each other — test in Task 1 (`edgeHandles` on same column, different x).

---

### Task 1: Wrap cards in cells

**Files:**
- Modify: `apps/web/lib/layout.ts`
- Test: `apps/web/test/layout.test.ts`

**Interfaces:**
- Produces:
  - `LayoutColumn` gains `width: number` (`k * NODE_W + (k - 1) * GAP + (LANE_W - NODE_W)`) and `across: number` (`k`); `x` is the sum of earlier columns' widths.
  - `PositionedNode` unchanged in shape; `x`/`y` now grid positions: `x = col.x + (LANE_W - NODE_W) / 2 + (i % k) * (NODE_W + GAP)`, `y = row.y + ROW_PAD + floor(i / k) * (NODE_H + GAP)`.
  - `Slot` takes grid spot `i = cardsInCell` of its cell (same x/y formula). Slots count toward `k` and row height.
  - `edgeHandles(source, target, adjacent)` now takes `Pick<PositionedNode, 'columnIndex' | 'x' | 'y'>`.
  - `columnStackIndex(nodes)` stacks by `(columnIndex, x)` instead of `columnIndex`.

- [ ] **Step 1: Write the failing tests** (add to `describe('layoutMap')` / `describe('edgeHandles')` / `describe('columnStackIndex')`)

```ts
it('wraps a crowded cell up to 3 across and widens only that column', () => {
  const crowd = Array.from({ length: 9 }, (_, i) => node({ id: `P${i}Service`, lane: 'Service', row: 'Product' }));
  const { columns, nodes, rows } = layoutMap(mapOf([...base, ...crowd]));
  // Product/logic holds 10 cards → ceil(10/4) = 3 across
  expect(columns.map((c) => c.across)).toEqual([1, 3, 1]);
  expect(columns[1]!.width).toBe(3 * NODE_W + 2 * GAP + (LANE_W - NODE_W));
  expect(columns[2]!.x).toBe(LANE_W + columns[1]!.width);
  const first = nodes.find((n) => n.id === 'P0Service')!;
  const second = nodes.find((n) => n.id === 'P1Service')!;
  expect(second.x - first.x).toBe(NODE_W + GAP);
  expect(second.y).toBe(first.y);
  expect(rows.find((r) => r.name === 'Product')!.height).toBe(ROW_PAD * 2 + 4 * (NODE_H + GAP) - GAP);
});

it('caps a cell at 3 across', () => {
  const crowd = Array.from({ length: 30 }, (_, i) => node({ id: `P${String(i).padStart(2, '0')}Service`, lane: 'Service', row: 'Product' }));
  const { columns, rows } = layoutMap(mapOf([...base, ...crowd]));
  expect(columns[1]!.across).toBe(3);
  expect(rows.find((r) => r.name === 'Product')!.height).toBe(ROW_PAD * 2 + 11 * (NODE_H + GAP) - GAP);
});

// edgeHandles
it('joins cards side by side in one cell from the facing sides', () => {
  const p = (x: number, y: number) => ({ columnIndex: 1, x, y });
  expect(edgeHandles(p(0, 100), p(300, 100), false)).toEqual({ sourceHandle: 's-right', targetHandle: 't-left' });
  expect(edgeHandles(p(300, 100), p(0, 166), false)).toEqual({ sourceHandle: 's-left', targetHandle: 't-right' });
});

// columnStackIndex
it('stacks each grid column of a cell separately', () => {
  const p = (id: string, x: number, y: number) => ({ id, x, y, columnIndex: 0, rowIndex: 0 });
  const idx = columnStackIndex([p('a', 0, 100), p('b', 300, 100), p('c', 0, 166)]);
  expect([idx.get('a'), idx.get('c'), idx.get('b')]).toEqual([0, 1, 0]);
});
```

Update the existing `'grows row bands to fit the fullest cell'` test: it is superseded by `'caps a cell at 3 across'` (delete it). Existing `edgeHandles` tests keep passing unchanged: their `at` helper already sets `x: 0`, so same-column cases still hit the vertical/bracket branches.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run --root apps/web test/layout.test.ts`
Expected: FAIL (`across` undefined, cards stacked in one column, side-by-side handles wrong).

- [ ] **Step 3: Implement in `apps/web/lib/layout.ts`**

Compute cells first (as today), then per column `k` from card + slot counts, then cumulative column x, then row heights from `ceil((cards + slot) / k)`, then grid positions for nodes and slots. In `edgeHandles`, after the two cross-column branches: if `source.x !== target.x` join side to side by x (`source.x < target.x` → `s-right`/`t-left`, else `s-left`/`t-right`); otherwise keep today's adjacent/bracket logic.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run --root apps/web test/layout.test.ts`
Expected: PASS, including the existing never-overlap and slot tests.

- [ ] **Step 5: Commit**

```bash
git add apps/web/lib/layout.ts apps/web/test/layout.test.ts
git commit -m "feat(web): map cells wrap cards up to 3 across"
```

---

### Task 2: Data types as chips in the layout

**Files:**
- Modify: `apps/web/lib/layout.ts`
- Test: `apps/web/test/layout.test.ts`

**Interfaces:**
- Consumes: Task 1's `LayoutColumn.width/across` and grid formulas.
- Produces:
  - `export const CHIP_H = 22; export const CHIP_GAP = 6;`
  - `export function chipWidth(name: string, max: number): number` — `Math.min(max, 28 + 7 * displayName(name).length)`.
  - `export function chipIdsOf(nodes: PlanningNode[] | MapNode[], violations: { from: string; to: string }[], originOf?: Map<string, string>): Set<string>` — card ids that are chips, per the Global Constraints rule (checks `real = originOf?.get(id) ?? id` against violations; treats missing `planned`/`folded`/`missing` fields as falsy so plain `MapNode`s work).
  - `layoutMap(map, chips?: Set<string>)` returns `{ nodes, chips, rows, columns, slots }` where `chips: PositionedChip[]` and `export interface PositionedChip { id: string; x: number; y: number; width: number; columnIndex: number; rowIndex: number }`. Chip ids are excluded from `nodes` and from `k`.
  - Chip strip: starts at `GAP` below the cell's last card/slot line (or at `row.y + ROW_PAD` if the cell has none); chips flow left to right from the cell's left inset, wrapping when the next chip would pass the cell's inner width (`k * NODE_W + (k - 1) * GAP`); lines are `CHIP_H + CHIP_GAP` apart. Chip order: lane order, then name. Row height includes the strip.

- [ ] **Step 1: Write the failing tests**

```ts
const dto = (id: string, row = 'User', column = 'logic') => node({ id, row, column, typeKind: 'record', lane: null });

it('chipIdsOf picks method-less non-interfaces, not violated, mapped through copies', () => {
  const nodes = [
    dto('UserDto'), dto('OrderStatus'), node({ id: 'IUserService', typeKind: 'interface' }),
    node({ id: 'UserService', methods: [{ name: 'Get' } as MapNode['methods'][number]] }), dto('BadDto'), dto('UserDto@Product'),
  ];
  const chips = chipIdsOf(nodes, [{ from: 'BadDto', to: 'UserService' }], new Map([['UserDto@Product', 'UserDto']]));
  expect([...chips].sort()).toEqual(['OrderStatus', 'UserDto', 'UserDto@Product']);
});

it('lays chips in a strip under the cell cards, not as cards', () => {
  const m = mapOf([...base, dto('UserDto'), dto('UserQuery')]);
  const { nodes, chips, rows } = layoutMap(m, chipIdsOf(m.nodes, []));
  expect(nodes.map((n) => n.id)).not.toContain('UserDto');
  const impl = nodes.find((n) => n.id === 'UserService')!;
  const a = chips.find((c) => c.id === 'UserDto')!;
  const b = chips.find((c) => c.id === 'UserQuery')!;
  expect(a).toMatchObject({ x: impl.x, y: impl.y + NODE_H + GAP, columnIndex: 1 });
  expect(b.y).toBe(a.y);
  expect(b.x).toBe(a.x + a.width + CHIP_GAP);
  expect(rows.find((r) => r.name === 'User')!.height).toBe(ROW_PAD * 2 + 2 * (NODE_H + GAP) + CHIP_H);
});

it('gives a cell of only chips a band tall enough for them', () => {
  const m = mapOf([dto('ADto', 'Product', 'data')], ['Product']);
  const { chips, rows } = layoutMap(m, chipIdsOf(m.nodes, []));
  expect(chips[0]!.y).toBe(rows[0]!.y + ROW_PAD);
  expect(rows[0]!.height).toBe(ROW_PAD * 2 + CHIP_H);
});

it('caps a chip at its cell width and wraps the strip', () => {
  expect(chipWidth('X'.repeat(200), NODE_W)).toBe(NODE_W);
  const many = Array.from({ length: 12 }, (_, i) => dto(`Dto${i}Long`));
  const m = mapOf(many, ['User']);
  const { chips } = layoutMap(m, chipIdsOf(m.nodes, []));
  const lines = new Set(chips.map((c) => c.y));
  expect(lines.size).toBeGreaterThan(1);
  for (const c of chips) expect(c.x + c.width).toBeLessThanOrEqual(LANE_W + (LANE_W - NODE_W) / 2 + NODE_W);
});
```

Extend the existing `'never overlaps nodes'` test: mark every third crowd node as a record with no methods, pass `chipIdsOf(...)`, and check that no two boxes among cards (`NODE_W × NODE_H`), chips (`width × CHIP_H`) and slots overlap.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run --root apps/web test/layout.test.ts`
Expected: FAIL (`chipIdsOf`, `CHIP_H`, `chips` not exported).

- [ ] **Step 3: Implement `chipIdsOf`, `chipWidth`, constants, and chip placement in `layoutMap`**

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run --root apps/web test/layout.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/lib/layout.ts apps/web/test/layout.test.ts
git commit -m "feat(web): data types laid out as chips under each map cell"
```

---

### Task 3: Render chips and wide columns in the map

**Files:**
- Modify: `apps/web/components/MapView.tsx`
- Modify: `apps/web/app/globals.css` (next to `.type-node` rules, ~line 90)

**Interfaces:**
- Consumes: `layoutMap(map, chips)`, `chipIdsOf(nodes, violations, originOf)`, `CHIP_H`, `PositionedChip`, `LayoutColumn.width` from Tasks 1–2.
- Produces: no new exports.

- [ ] **Step 1: Wire the layout**

In `MapView`: `const chipIds = useMemo(() => chipIdsOf(map.nodes, map.violations, originOf), [map, originOf]);` and `layoutMap(map, chipIds)`. Band width = sum of `layout.columns[i].width`; `ColumnNode` takes `width` in its data instead of `LANE_W`.

- [ ] **Step 2: Add a `ChipNode` (node type `chip`)**

Data `{ node: PlanningNode; role: string }`; renders `<div className="chip-node" title={node.id}>` with the display name and a small kind tag (`node.kind ?? node.typeKind`), border colour `var(--node-color)` from the role (same lookup as cards). No handles. React Flow node: `width: chip.width, height: CHIP_H, draggable: false, connectable: false`.

- [ ] **Step 3: Selection and links**

`onNodeClick` / `onNodeDoubleClick` accept `n.type === 'type' || n.type === 'chip'`. Selection classes (`is-selected`, `is-dimmed`, neighbours stay normal) apply to chip nodes too, so selecting a card highlights the chips it uses. Drop edges whose `from` or `to` is in `chipIds` before building `edges`. MiniMap colours chips by role like cards.

- [ ] **Step 4: CSS**

`.chip-node`: full size, panel background, 1px border, 3px left border in `--node-color`, radius 11px, 11px font, single line with ellipsis, kind tag muted. Reuse `.react-flow__node.is-selected` / `.is-dimmed` rules for `.chip-node`.

- [ ] **Step 5: Build and run web tests**

Run: `npm run build -w apps/web && npx vitest run --root apps/web`
Expected: build succeeds; all web tests pass.

- [ ] **Step 6: Verify in the preview**

Start the `keel-fixture` preview (CleanApi). Check: Order row Application column shows cards 2–3 across and a chip strip (OrderDto, OrderItemDto, OrderReceiptDto, PlaceOrderDto, PriceQuote); clicking a chip opens the inspector; selecting `OrderSupervisor` keeps its chips undimmed; no console errors. Take a screenshot.

- [ ] **Step 7: Commit**

```bash
git add apps/web/components/MapView.tsx apps/web/app/globals.css
git commit -m "feat(web): draw data-type chips and wide columns on the map"
```
