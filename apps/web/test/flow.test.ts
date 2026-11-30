import { describe, expect, it } from 'vitest';
import type { ArchitectureMap, MapNode, Step, Tag, TypeFlows } from '@keel/core';
import {
  callView, canOpenFlow, drillReducer, flowLayout, needsFetch, previewLine, resolveCall, spanLines, storeFlow, trailLabel,
  type DrillFrame, type FlowCache,
} from '../lib/flow';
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
  it('folded interface without implementations: none, not its paired class', () =>
    expect(resolveCall(call('ISvc', 'Do()'), map, new Map([['ISvc', 'Svc']]))).toEqual({ kind: 'none' }));
  it('interface on the map without implementations: none', () =>
    expect(resolveCall(call('IOpen', 'Do()'), mapOf([node({ id: 'IOpen', typeKind: 'interface', methods: [method('Do()', true)] })]), none))
      .toEqual({ kind: 'none' }));
  it('3 implementations, only 1 on the map: choose with that one option', () =>
    expect(resolveCall(call('Abs', 'Do()', [{ typeId: 'Impl1', signature: 'Do()' }, { typeId: 'Gone1', signature: 'Do()' }, { typeId: 'Gone2', signature: 'Do()' }]), map, none))
      .toEqual({ kind: 'choose', options: [{ typeId: 'Impl1', signature: 'Do()' }] }));
  it('several implementations, none openable: none even when the target is', () =>
    expect(resolveCall(call('Svc', 'Do()', [{ typeId: 'ImplNo', signature: 'Do()' }, { typeId: 'Gone', signature: 'Do()' }]), map, none)).toEqual({ kind: 'none' }));
  it('1 implementation not openable, target openable: none', () =>
    expect(resolveCall(call('Svc', 'Do()', [{ typeId: 'ImplNo', signature: 'Do()' }]), map, none)).toEqual({ kind: 'none' }));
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

describe('previewLine', () => {
  it('first non-empty line, trimmed', () => expect(previewLine('\n   \n    var x = 1;  \n y();')).toBe('var x = 1;'));
  it('empty text', () => expect(previewLine('  \n')).toBe(''));
});

describe('trailLabel', () => {
  it('type only', () => expect(trailLabel({ typeId: 'Ns.OrderSupervisor' })).toBe('OrderSupervisor'));
  it('type and signature', () => expect(trailLabel({ typeId: 'Ns.Repo`1', signature: 'FindAsync(int)' })).toBe('Repo<T>.FindAsync(int)'));
});

describe('spanLines', () => {
  it('numbers lines from startLine', () =>
    expect(spanLines({ file: 'f.cs', startLine: 10, endLine: 11, text: 'a\nb' })).toEqual([{ n: 10, text: 'a' }, { n: 11, text: 'b' }]));
  it('the cap marker past 200 lines has no number', () => {
    const text = [...Array.from({ length: 200 }, (_, i) => `l${i}`), '…'].join('\n');
    const lines = spanLines({ file: 'f.cs', startLine: 1, endLine: 300, text });
    expect(lines).toHaveLength(201);
    expect(lines[199]).toEqual({ n: 200, text: 'l199' });
    expect(lines[200]).toEqual({ n: null, text: '…' });
  });
});

describe('callView', () => {
  const map = mapOf([
    node({ id: 'Ns.Repo', column: 'data', methods: [method('FindAsync(int)', true)] }),
    node({ id: 'Ns.IMany', column: 'logic', typeKind: 'interface' }),
    node({ id: 'Ns.Svc', column: 'entry', methods: [method('Do()', true)] }),
  ]);
  const classOf = new Map([['Ns.IRepo', 'Ns.Repo']]);
  it('implementation opened through an interface', () => {
    const s = call('Ns.IRepo', 'FindAsync(int)', [{ typeId: 'Ns.Repo', signature: 'FindAsync(int)' }]);
    expect(callView(s, resolveCall(s, map, classOf), map, classOf))
      .toEqual({ label: 'Repo.FindAsync', via: 'IRepo', implementations: 0, column: 'data', mediator: false });
  });
  it('concrete target', () => {
    const s = call('Ns.Svc', 'Do()');
    expect(callView(s, resolveCall(s, map, classOf), map, classOf))
      .toEqual({ label: 'Svc.Do', via: null, implementations: 0, column: 'entry', mediator: false });
  });
  it('several implementations show the interface method and the count', () => {
    const s = call('Ns.IMany', 'Run()', [{ typeId: 'A', signature: 'Run()' }, { typeId: 'B', signature: 'Run()' }]);
    expect(callView(s, resolveCall(s, map, classOf), map, classOf))
      .toEqual({ label: 'IMany.Run', via: null, implementations: 2, column: 'logic', mediator: false });
  });
  it('several implementations with one openable still show the count', () => {
    const s = call('Ns.IMany', 'Run()', [{ typeId: 'Ns.Svc', signature: 'Do()' }, { typeId: 'B', signature: 'Run()' }, { typeId: 'C', signature: 'Run()' }]);
    const res = resolveCall(s, map, classOf);
    expect(res.kind).toBe('choose');
    expect(callView(s, res, map, classOf)).toEqual({ label: 'IMany.Run', via: null, implementations: 3, column: 'logic', mediator: false });
  });
  it('paired interface not opened takes the class column', () => {
    const s = call('Ns.IRepo', 'Gone()');
    expect(callView(s, { kind: 'none' }, map, classOf).column).toBe('data');
  });
  it('callView marks a dispatched step as via mediator', () => {
    const s: Step = { ...call('Ns.Svc', 'Do()'), dispatched: true };
    expect(callView(s, resolveCall(s, map, classOf), map, classOf).mediator).toBe(true);
    expect(callView(call('Ns.Svc', 'Do()'), { kind: 'none' }, map, classOf).mediator).toBe(false);
  });
  it('off-map target has no column', () => {
    const s = call('Other.Thing', 'Go(string)');
    expect(callView(s, { kind: 'none' }, map, classOf)).toEqual({ label: 'Thing.Go', via: null, implementations: 0, column: null, mediator: false });
  });
});

describe('flow cache', () => {
  const data: TypeFlows = { typeId: 'T', constructorFlow: null, methods: [] };
  const cache: FlowCache = { T: { gen: 'g1', data } };
  it('fetches a type never fetched', () => expect(needsFetch(cache, 'U', 'g1')).toBe(true));
  it('does not refetch within the same analysis', () => expect(needsFetch(cache, 'T', 'g1')).toBe(false));
  it('refetches after a new analysis', () => expect(needsFetch(cache, 'T', 'g2')).toBe(true));
  it('stores a result of the current analysis, keeping the others', () => {
    const next = storeFlow(cache, 'U', { gen: 'g1', data: { error: 'x' } }, 'g1');
    expect(next).toEqual({ T: cache.T, U: { gen: 'g1', data: { error: 'x' } } });
  });
  it('ignores a result fetched for an older analysis', () =>
    expect(storeFlow(cache, 'T', { gen: 'g0', data: { error: 'stale' } }, 'g1')).toBe(cache));
});
