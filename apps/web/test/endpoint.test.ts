import { describe, expect, it } from 'vitest';
import type { MapNode, Step, TypeFlows } from '@keel/core';
import { expandEndpoint, MAX_DEPTH, type EndpointRow } from '../lib/endpoint';

const node = (id: string, column: string, signatures: string[], typeKind = 'class'): MapNode => ({
  id, name: id, kind: null, lane: null, row: 'R', column, columnReason: '', columnOverridden: false,
  typeKind, file: 'f.cs', properties: [], dependencies: [], hasConstructorFlow: false,
  methods: signatures.map((signature) => ({ signature, name: signature.split('(')[0], hasFlow: true })),
} as unknown as MapNode);

const call = (typeId: string, signature: string, impls: { typeId: string; signature: string }[] = []): Step => ({
  kind: 'call', target: { typeId, signature }, implementations: impls, awaited: false, span: 0, context: [], notImplemented: false,
});
const code = (span = 0): Step => ({
  kind: 'code', target: null, implementations: [], awaited: false, span, context: [], notImplemented: false,
});
const span = { file: 'f.cs', startLine: 1, endLine: 1, text: 'x();' };
const flows = (typeId: string, methods: Record<string, Step[]>): TypeFlows => ({
  typeId, constructorFlow: null,
  methods: Object.entries(methods).map(([signature, steps]) => ({ signature, name: signature.split('(')[0], flow: { spans: [span], steps } })),
});

// Controller.Get → ISup.Run (one implementation: Sup.Run) → Repo.Find
const map = {
  nodes: [
    node('Ctrl', 'entry', ['Get()']),
    node('ISup', 'logic', ['Run()'], 'interface'),
    node('Sup', 'logic', ['Run()']),
    node('Repo', 'data', ['Find()']),
  ],
};
const classOf = new Map([['ISup', 'Sup']]);
const all: Record<string, TypeFlows> = {
  Ctrl: flows('Ctrl', { 'Get()': [code(), call('ISup', 'Run()', [{ typeId: 'Sup', signature: 'Run()' }]), code()] }),
  Sup: flows('Sup', { 'Run()': [call('Repo', 'Find()'), code()] }),
  Repo: flows('Repo', { 'Find()': [code()] }),
};
const root = { typeId: 'Ctrl', signature: 'Get()' };
const input = (over: Partial<Parameters<typeof expandEndpoint>[1]> = {}) => ({
  flowsOf: (t: string) => all[t], map, classOf, choices: {}, folded: new Set<string>(), ...over,
});
const shape = (rows: EndpointRow[]) => rows.map((r) => [r.id, r.kind, r.depth, r.state ?? null]);

describe('expandEndpoint', () => {
  it('unfolds every call under the line that makes it', () => {
    const out = expandEndpoint(root, input());
    expect(shape(out.rows)).toEqual([
      ['root', 'header', 0, null],
      ['0', 'code', 0, null],
      ['1', 'call', 0, 'expanded'],
      ['1/0', 'call', 1, 'expanded'],
      ['1/0/0', 'code', 2, null],
      ['1/1', 'code', 1, null],
      ['2', 'code', 0, null],
    ]);
    expect(out.rows[2]!.callee).toEqual({ typeId: 'Sup', signature: 'Run()' });
    expect(out.rows[3]!.frame).toEqual({ typeId: 'Sup', signature: 'Run()' });
    expect(out.rows[4]!.span).toEqual(span);
    expect(out.missing).toEqual([]);
    expect(out.empty).toBe(false);
  });

  it('asks for flows it has not fetched yet', () => {
    const out = expandEndpoint(root, input({ flowsOf: (t) => (t === 'Sup' ? undefined : all[t]) }));
    expect(out.missing).toEqual(['Sup']);
    expect(out.rows.find((r) => r.id === '1')!.state).toBe('loading');
    expect(out.rows.map((r) => r.id)).toEqual(['root', '0', '1', '2']);

    const root2 = { typeId: 'Ctrl', signature: 'Get()' };
    const twice = { ...all, Ctrl: flows('Ctrl', { 'Get()': [call('Sup', 'Run()'), call('Sup', 'Run()')] }) };
    const out2 = expandEndpoint(root2, input({ flowsOf: (t) => (t === 'Sup' ? undefined : twice[t]) }));
    expect(out2.missing).toEqual(['Sup']);

    const notYet = expandEndpoint(root, input({ flowsOf: () => undefined }));
    expect(notYet.missing).toEqual(['Ctrl']);
    expect(notYet.empty).toBe(false);
  });

  it("folds a call's subtree", () => {
    const out = expandEndpoint(root, input({ folded: new Set(['1']) }));
    expect(shape(out.rows)).toEqual([
      ['root', 'header', 0, null],
      ['0', 'code', 0, null],
      ['1', 'call', 0, 'folded'],
      ['2', 'code', 0, null],
    ]);
    expect(out.rows[2]!.callee).toEqual({ typeId: 'Sup', signature: 'Run()' });
  });

  it('shows a chooser for several implementations, then expands the chosen one', () => {
    const m = { nodes: [...map.nodes, node('Sup2', 'logic', ['Run()'])] };
    const fl = {
      ...all,
      Ctrl: flows('Ctrl', { 'Get()': [call('ISup', 'Run()', [{ typeId: 'Sup', signature: 'Run()' }, { typeId: 'Sup2', signature: 'Run()' }])] }),
      Sup2: flows('Sup2', { 'Run()': [code()] }),
    };
    const choosing = expandEndpoint(root, input({ map: m, flowsOf: (t) => fl[t] }));
    expect(shape(choosing.rows)).toEqual([['root', 'header', 0, null], ['0', 'call', 0, 'choose']]);
    expect(choosing.rows[1]!.options).toEqual([{ typeId: 'Sup', signature: 'Run()' }, { typeId: 'Sup2', signature: 'Run()' }]);

    const chosen = expandEndpoint(root, input({ map: m, flowsOf: (t) => fl[t], choices: { '0': 'Sup2' } }));
    expect(shape(chosen.rows)).toEqual([['root', 'header', 0, null], ['0', 'call', 0, 'expanded'], ['0/0', 'code', 1, null]]);
    expect(chosen.rows[1]!.callee).toEqual({ typeId: 'Sup2', signature: 'Run()' });

    const stale = expandEndpoint(root, input({ map: m, flowsOf: (t) => fl[t], choices: { '0': 'Gone' } }));
    expect(stale.rows[1]!.state).toBe('choose');
  });

  it('marks a call already on the path as recursive', () => {
    const m = { nodes: [node('A', 'logic', ['f()']), node('B', 'logic', ['g()'])] };
    const fl: Record<string, TypeFlows> = { A: flows('A', { 'f()': [call('B', 'g()')] }), B: flows('B', { 'g()': [call('A', 'f()')] }) };
    const out = expandEndpoint({ typeId: 'A', signature: 'f()' }, input({ map: m, flowsOf: (t) => fl[t] }));
    expect(shape(out.rows)).toEqual([['root', 'header', 0, null], ['0', 'call', 0, 'expanded'], ['0/0', 'call', 1, 'recursive']]);
    expect(out.rows[2]!.callee).toEqual({ typeId: 'A', signature: 'f()' });
  });

  it('stops at depth 10', () => {
    const ids = Array.from({ length: 12 }, (_, i) => `M${i}`);
    const m = { nodes: ids.map((id) => node(id, 'logic', ['f()'])) };
    const fl: Record<string, TypeFlows> = Object.fromEntries(
      ids.map((id, i) => [id, flows(id, { 'f()': i < 11 ? [call(ids[i + 1]!, 'f()')] : [code()] })]),
    );
    const out = expandEndpoint({ typeId: 'M0', signature: 'f()' }, input({ map: m, flowsOf: (t) => fl[t] }));
    const last = out.rows[out.rows.length - 1]!;
    expect(MAX_DEPTH).toBe(10);
    expect(last.depth).toBe(10);
    expect(last.state).toBe('depth');
    expect(last.callee).toEqual({ typeId: 'M11', signature: 'f()' });
    expect(Math.max(...out.rows.map((r) => r.depth))).toBe(10);
    expect(out.rows.filter((r) => r.state === 'expanded')).toHaveLength(10);
  });

  it('leaves an unresolvable call as a leaf', () => {
    const m = { nodes: [node('Ctrl', 'entry', ['Get()']), node('IGone', 'logic', ['Run()'], 'interface')] };
    const fl = { Ctrl: flows('Ctrl', { 'Get()': [call('IGone', 'Run()')] }) } as Record<string, TypeFlows>;
    const out = expandEndpoint(root, input({ map: m, classOf: new Map(), flowsOf: (t) => fl[t] }));
    expect(shape(out.rows)).toEqual([['root', 'header', 0, null], ['0', 'call', 0, 'leaf']]);
    expect(out.rows[1]!.callee).toBeUndefined();
  });

  it('treats a failed fetch as a leaf', () => {
    const out = expandEndpoint(root, input({ flowsOf: (t) => (t === 'Sup' ? null : all[t]) }));
    expect(out.rows.find((r) => r.id === '1')!.state).toBe('leaf');
    expect(out.rows.map((r) => r.id)).toEqual(['root', '0', '1', '2']);
    expect(out.missing).toEqual([]);
  });

  it('reports an empty endpoint when the root method has no flow', () => {
    const fl = { Ctrl: { typeId: 'Ctrl', constructorFlow: null, methods: [{ signature: 'Get()', name: 'Get', flow: null }] } } as Record<string, TypeFlows>;
    const out = expandEndpoint(root, input({ flowsOf: (t) => fl[t] }));
    expect(out.empty).toBe(true);
    expect(shape(out.rows)).toEqual([['root', 'header', 0, null]]);
    expect(out.missing).toEqual([]);
  });

  it("colours each row by the map column of its method's type", () => {
    const out = expandEndpoint(root, input());
    expect(out.rows.map((r) => [r.id, r.column])).toEqual([
      ['root', 'entry'], ['0', 'entry'], ['1', 'entry'], ['1/0', 'logic'], ['1/0/0', 'data'], ['1/1', 'logic'], ['2', 'entry'],
    ]);
  });

  it('is empty, not loading, when the root method has a body with no steps', () => {
    const fl = { Ctrl: flows('Ctrl', { 'Get()': [] }) } as Record<string, TypeFlows>;
    const out = expandEndpoint(root, input({ flowsOf: (t) => fl[t] }));
    expect(out.empty).toBe(true);
    expect(out.loading).toBe(false);
    expect(out.missing).toEqual([]);
    expect(out.rows).toHaveLength(1);
  });

  it('is loading while the root type is not fetched', () => {
    const out = expandEndpoint(root, input({ flowsOf: () => undefined }));
    expect(out.loading).toBe(true);
    expect(out.empty).toBe(false);
    expect(out.missing).toEqual(['Ctrl']);
  });

  it('stops expanding at maxRows and marks the call that hits the cap', () => {
    const three = (t: string, s: string) => [call(t, s), call(t, s), call(t, s)];
    const fan = { nodes: ['M0', 'M1', 'M2', 'M3', 'Late'].map((id) => node(id, 'logic', ['f()'])) };
    const fl = {
      M0: flows('M0', { 'f()': [...three('M1', 'f()'), call('Late', 'f()')] }),
      M1: flows('M1', { 'f()': three('M2', 'f()') }),
      M2: flows('M2', { 'f()': three('M3', 'f()') }),
      M3: flows('M3', { 'f()': [code()] }),
    } as Record<string, TypeFlows>;
    const out = expandEndpoint({ typeId: 'M0', signature: 'f()' }, input({
      map: fan, classOf: new Map(), flowsOf: (t) => fl[t], maxRows: 20,
    }));
    expect(out.rows.length).toBeLessThanOrEqual(21);
    expect(out.rows.some((r) => r.state === 'limit')).toBe(true);
    expect(out.missing).toEqual([]);
  });
});
