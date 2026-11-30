import { describe, expect, it } from 'vitest';
import type { ArchitectureMap, MapNode, Step, Tag, TypeFlows } from '@keel/core';
import { canOpenFlow, drillReducer, flowLayout, resolveCall, type DrillFrame } from '../lib/flow';
import { LANE_W } from '../lib/layout';

const A: DrillFrame = { typeId: 'A' };
const B: DrillFrame = { typeId: 'B', signature: 'Run()' };
const C: DrillFrame = { typeId: 'C' };

describe('drillReducer', () => {
  it('open pushes', () => expect(drillReducer([A], { type: 'open', frame: B })).toEqual([A, B]));
  it('back pops', () => expect(drillReducer([A, B], { type: 'back' })).toEqual([A]));
  it('back on one frame empties', () => expect(drillReducer([A], { type: 'back' })).toEqual([]));
  it('to truncates to index inclusive', () => expect(drillReducer([A, B, C], { type: 'to', index: 1 })).toEqual([A, B]));
  it('close empties', () => expect(drillReducer([A, B], { type: 'close' })).toEqual([]));
});

const node = (p: Partial<MapNode> & { id: string }): MapNode => ({
  name: p.id, kind: null, lane: null, row: 'R', column: 'logic', columnReason: '', columnOverridden: false,
  typeKind: 'class', file: 'f.cs', methods: [], properties: [], dependencies: [], hasConstructorFlow: false, ...p,
} as MapNode);
const method = (signature: string, hasFlow: boolean) => ({ signature, name: signature.split('(')[0], hasFlow }) as unknown as MapNode['methods'][number];
const mapOf = (nodes: MapNode[]) => ({ nodes, edges: [] }) as unknown as ArchitectureMap;

describe('canOpenFlow', () => {
  const n = node({ id: 'X', methods: [method('Run()', true)] });
  it('planned', () => expect(canOpenFlow(n, true, false)).toEqual({ ok: false, reason: 'Planned components have no code yet' }));
  it('interface', () => expect(canOpenFlow(n, false, true)).toEqual({ ok: false, reason: 'Interfaces have no code' }));
  it('no bodies', () => expect(canOpenFlow(node({ id: 'Y', methods: [method('Run()', false)] }), false, false)).toEqual({ ok: false, reason: 'No method bodies' }));
  it('ok', () => expect(canOpenFlow(n, false, false)).toEqual({ ok: true }));
  it('ok with constructor flow only', () => expect(canOpenFlow(node({ id: 'Z', hasConstructorFlow: true }), false, false)).toEqual({ ok: true }));
});

const call = (typeId: string, signature: string, impls: { typeId: string; signature: string }[] = []): Step => ({
  kind: 'call', target: { typeId, signature }, implementations: impls, awaited: false, span: 0, context: [], notImplemented: false,
});

describe('resolveCall', () => {
  const map = mapOf([
    node({ id: 'Svc', methods: [method('Do()', true), method('NoBody()', false)] }),
    node({ id: 'Impl1', methods: [method('Do()', true)] }),
    node({ id: 'Impl2', methods: [method('Do()', true)] }),
    node({ id: 'ImplNo', methods: [method('Do()', false)] }),
  ]);
  const none = new Map<string, string>();
  it('concrete openable', () =>
    expect(resolveCall(call('Svc', 'Do()'), map, none)).toEqual({ kind: 'open', frame: { typeId: 'Svc', signature: 'Do()' } }));
  it('not on map', () => expect(resolveCall(call('Ghost', 'Do()'), map, none)).toEqual({ kind: 'none' }));
  it('no flow', () => expect(resolveCall(call('Svc', 'NoBody()'), map, none)).toEqual({ kind: 'none' }));
  it('code step', () => {
    const s: Step = { ...call('Svc', 'Do()'), kind: 'code', target: null };
    expect(resolveCall(s, map, none)).toEqual({ kind: 'none' });
  });
  it('several implementations', () =>
    expect(resolveCall(call('Abs', 'Do()', [{ typeId: 'Impl1', signature: 'Do()' }, { typeId: 'Impl2', signature: 'Do()' }, { typeId: 'ImplNo', signature: 'Do()' }]), map, none))
      .toEqual({ kind: 'choose', options: [{ typeId: 'Impl1', signature: 'Do()' }, { typeId: 'Impl2', signature: 'Do()' }] }));
  it('one implementation', () =>
    expect(resolveCall(call('Abs', 'Do()', [{ typeId: 'Impl1', signature: 'Do()' }]), map, none))
      .toEqual({ kind: 'open', frame: { typeId: 'Impl1', signature: 'Do()' } }));
  it('implementations take precedence over target', () =>
    expect(resolveCall(call('Svc', 'Do()', [{ typeId: 'Impl1', signature: 'Do()' }]), map, none))
      .toEqual({ kind: 'open', frame: { typeId: 'Impl1', signature: 'Do()' } }));
  it('interface remapped via classOf', () =>
    expect(resolveCall(call('ISvc', 'Do()'), map, new Map([['ISvc', 'Svc']])))
      .toEqual({ kind: 'open', frame: { typeId: 'Svc', signature: 'Do()' } }));
  it('no openable implementation', () =>
    expect(resolveCall(call('Abs', 'Do()', [{ typeId: 'ImplNo', signature: 'Do()' }]), map, none)).toEqual({ kind: 'none' }));
});

const step = (tags: Tag[] = []): Step => ({
  kind: 'code', target: null, implementations: [], awaited: false, span: 0, context: tags, notImplemented: false,
});
const flow = (n: number, tags: Tag[][] = []) => ({ spans: [], steps: Array.from({ length: n }, (_, i) => step(tags[i] ?? [])) });
const flows: TypeFlows = {
  typeId: 'T',
  constructorFlow: flow(1),
  methods: [
    { signature: 'A()', name: 'A', flow: flow(3, [[], [{ kind: 'if', label: 'x' }], []]) },
    { signature: 'B()', name: 'B', flow: null },
    { signature: 'C()', name: 'C', flow: flow(2) },
  ],
};

describe('flowLayout', () => {
  it('orders columns: constructor first, skipping methods without flow', () => {
    const { nodes } = flowLayout(flows);
    const headers = nodes.filter((n) => n.kind === 'header');
    expect(headers.map((h) => h.column)).toEqual(['.ctor', 'A()', 'C()']);
    expect(headers.map((h) => h.x)).toEqual([0, LANE_W, 2 * LANE_W]);
    expect(headers.every((h) => h.y === 0)).toBe(true);
  });
  it('indents by context depth and stacks downward', () => {
    const a = flowLayout(flows).nodes.filter((n) => n.column === 'A()' && n.kind !== 'header');
    expect(a.map((n) => n.x - LANE_W)).toEqual([0, 16, 0]);
    expect(a[0].y).toBeGreaterThan(0);
    expect(a[1].y).toBeGreaterThan(a[0].y);
  });
  it('edges: n steps give n edges, unique ids', () => {
    const { nodes, edges } = flowLayout(flows);
    expect(edges.filter((e) => e.source.startsWith('A()')).length).toBe(3);
    expect(edges.length).toBe(1 + 3 + 2);
    expect(new Set(nodes.map((n) => n.id)).size).toBe(nodes.length);
    expect(new Set(edges.map((e) => e.id)).size).toBe(edges.length);
  });
  it('flags focused column', () => {
    const { nodes } = flowLayout(flows, 'C()');
    expect(nodes.filter((n) => n.focused).every((n) => n.column === 'C()')).toBe(true);
    expect(nodes.some((n) => n.focused)).toBe(true);
  });
});
