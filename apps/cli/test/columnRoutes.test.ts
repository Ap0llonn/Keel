import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildArchitectureMap, inferConventions, mergeConventions, type ArchitectureMap, type FactsDocument, type TypeFact } from '@keel/core';
import { readConventions, writeConventions, writeFacts, writeMap } from '@keel/adapters';
import { AnalysisController } from '../src/server/analysisController.js';
import { createAppServer } from '../src/server/httpServer.js';

const t = (name: string, p: Partial<TypeFact> = {}): TypeFact => ({
  id: `App.${name}`, name, namespace: 'App', project: 'App', file: `${name}.cs`, kind: 'class', baseType: null,
  interfaces: [], attributes: [], constructorDependencies: [], constructorFlow: null, methods: [], properties: [], references: [],
  isAbstract: false, isStatic: false, ...p,
});
const facts: FactsDocument = {
  schemaVersion: 2, language: 'csharp', solutionPath: 'A.sln', projects: [], registrations: [], endpoints: [], diagnostics: [],
  types: [
    t('OrdersController', {
      baseType: 'Microsoft.AspNetCore.Mvc.ControllerBase', attributes: ['ApiController', 'Route'],
      methods: [{ name: 'Get', signature: 'Get()', returnType: 'OrderDto', parameters: [], isAsync: false, accessibility: 'public', attributes: [], bodyKind: 'implemented', flow: null }],
      constructorDependencies: ['App.OrderService'],
      references: ['App.OrderDto'],
    }),
    t('OrderService', { methods: [{ name: 'Run', signature: 'Run()', returnType: 'int', parameters: [], isAsync: false, accessibility: 'public', attributes: [], bodyKind: 'implemented', flow: null }] }),
    t('CustomersController', { baseType: 'Microsoft.AspNetCore.Mvc.ControllerBase', attributes: ['ApiController', 'Route'], methods: [{ name: 'Get', signature: 'Get()', returnType: 'OrderDto', parameters: [], isAsync: false, accessibility: 'public', attributes: [], bodyKind: 'implemented', flow: null }] }),
    t('CustomerService', { methods: [{ name: 'Get', signature: 'Get()', returnType: 'OrderDto', parameters: [], isAsync: false, accessibility: 'public', attributes: [], bodyKind: 'implemented', flow: null }] }),
    t('OrderDto', { kind: 'record', properties: [{ name: 'Id', type: 'int' }] }),
  ],
};
const H = { 'x-keel': '1', 'content-type': 'application/json' };

describe('PUT /api/columns', () => {
  let base: string;
  let repoRoot: string;
  let emptyRoot: string;
  let controller: AnalysisController;
  let baseMap: ArchitectureMap;
  let close = () => {};
  let closeEmpty = () => {};
  let emptyBase: string;

  const start = async (root: string, c: AnalysisController) => {
    const dir = await mkdtemp(join(tmpdir(), 'sp-static-'));
    await writeFile(join(dir, 'index.html'), 'x');
    const s = createAppServer({ controller: c, staticDir: dir, repoRoot: root });
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    return { url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, close: () => s.close() };
  };

  beforeAll(async () => {
    repoRoot = await mkdtemp(join(tmpdir(), 'sp-col-'));
    const conventions = inferConventions(facts, new Date('2026-11-29T00:00:00Z'));
    await writeFacts(repoRoot, facts);
    await writeConventions(repoRoot, conventions);
    baseMap = buildArchitectureMap(facts, conventions);
    await writeMap(repoRoot, baseMap);
    controller = new AnalysisController(async () => baseMap, baseMap);
    const a = await start(repoRoot, controller);
    base = a.url;
    close = a.close;
    emptyRoot = await mkdtemp(join(tmpdir(), 'sp-col-empty-'));
    await writeConventions(emptyRoot, conventions);
    const b = await start(emptyRoot, new AnalysisController(async () => baseMap, baseMap));
    emptyBase = b.url;
    closeEmpty = b.close;
  });
  afterAll(async () => {
    close();
    closeEmpty();
    await rm(repoRoot, { recursive: true, force: true });
    await rm(emptyRoot, { recursive: true, force: true });
  });

  const put = (body: unknown, headers: Record<string, string> = H, url = base) =>
    fetch(`${url}/api/columns`, { method: 'PUT', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
  const conv = async () => JSON.parse(await readFile(join(repoRoot, '.keel', 'conventions.json'), 'utf8'));
  const node = (map: ArchitectureMap, id: string) => map.nodes.find((n) => n.id === id)!;

  it('rejects a call without the app header', async () => {
    expect((await put({ typeId: 'App.OrderDto', column: 'data' }, { 'content-type': 'application/json' })).status).toBe(403);
  });

  it('moves a type, persists the override and clears it again', async () => {
    const computed = node(baseMap, 'App.OrderDto').column;
    const res = await put({ typeId: 'App.OrderDto', column: 'data' });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe('ready');
    expect(node(body.map, 'App.OrderDto')).toMatchObject({ column: 'data', columnOverridden: true });
    expect((await conv()).columns).toEqual({ layered: { 'App.OrderDto': 'data' } });
    expect(await (await fetch(`${base}/api/map`)).json()).toEqual(body);

    const back = await put({ typeId: 'App.OrderDto', column: null });
    expect(back.status).toBe(200);
    const b2 = await back.json();
    expect(node(b2.map, 'App.OrderDto').column).toBe(computed);
    expect(node(b2.map, 'App.OrderDto').columnOverridden).toBeFalsy();
    expect('columns' in (await conv())).toBe(false);
  });

  it('rejects an invalid column, a bad body and an unknown type', async () => {
    const bad = await put({ typeId: 'App.OrderDto', column: 'nope' });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: 'column must be one of entry, logic, data or null' });
    for (const body of ['not json', JSON.stringify({ column: 'data' }), JSON.stringify({ typeId: 3, column: 'data' })]) {
      const r = await put(body);
      expect(r.status).toBe(400);
      expect(await r.json()).toEqual({ error: 'Body must be { typeId, column }' });
    }
    const nope = await put({ typeId: 'App.Nope', column: 'data' });
    expect(nope.status).toBe(404);
    expect(await nope.json()).toEqual({ error: 'No type App.Nope in the last analysis' });
  });

  it('answers 409 when there are no cached facts', async () => {
    const r = await put({ typeId: 'App.OrderDto', column: 'data' }, H, emptyBase);
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: 'Re-analyze once to enable moving types' });
  });

  it('keeps a move when Re-analyze starts while the move is being written', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sp-col-race-'));
    const NOW = new Date('2026-11-29T00:00:00Z');
    await writeFacts(root, facts);
    await writeConventions(root, inferConventions(facts, NOW));
    // Like analyze(): read the conventions at the start, run the slow analyzer, write them back merged.
    const run = async () => {
      const previous = await readConventions(root);
      await new Promise((r) => setTimeout(r, 50));
      const merged = mergeConventions(previous, inferConventions(facts, NOW));
      await writeConventions(root, merged);
      return buildArchitectureMap(facts, merged);
    };
    let analysis: Promise<void> | undefined;
    let clicked = false;
    class Racy extends AnalysisController {
      // Re-analyze is clicked just after the move checked that no analysis runs.
      override isRunning(): boolean {
        const running = super.isRunning();
        if (!clicked) {
          clicked = true;
          queueMicrotask(() => { analysis = this.start(); });
        }
        return running;
      }
    }
    const c = new Racy(run, baseMap);
    const s = await start(root, c);
    try {
      const r = await put({ typeId: 'App.OrderDto', column: 'data' }, H, s.url);
      expect(r.status).toBe(200);
      expect(analysis).toBeDefined();
      await analysis;
      const written = JSON.parse(await readFile(join(root, '.keel', 'conventions.json'), 'utf8'));
      expect(written.columns).toEqual({ layered: { 'App.OrderDto': 'data' } });
      const state = c.state();
      expect(state.status).toBe('ready');
      expect(node((state as { map: ArchitectureMap }).map, 'App.OrderDto')).toMatchObject({ column: 'data', columnOverridden: true });
    } finally {
      s.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('treats a hand-edited columns value that is not an object as empty', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sp-col-bad-'));
    const c = new AnalysisController(async () => baseMap, baseMap);
    const s = await start(root, c);
    try {
      await writeFacts(root, facts);
      for (const columns of ['data', ['logic']]) {
        await writeConventions(root, { ...inferConventions(facts, new Date('2026-11-29T00:00:00Z')), columns } as never);
        const r = await put({ typeId: 'App.OrderDto', column: 'data' }, H, s.url);
        expect(r.status).toBe(200);
        const written = JSON.parse(await readFile(join(root, '.keel', 'conventions.json'), 'utf8'));
        expect(written.columns).toEqual({ layered: { 'App.OrderDto': 'data' } });
      }
    } finally {
      s.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('validates and stores moves under the current style', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sp-col-clean-'));
    const c = new AnalysisController(async () => baseMap, baseMap);
    const s = await start(root, c);
    try {
      await writeFacts(root, facts);
      await writeConventions(root, { ...inferConventions(facts, new Date('2026-11-29T00:00:00Z')), architecture: { style: 'clean', source: 'user-edited' } });
      const ok = await put({ typeId: 'App.OrderDto', column: 'domain' }, H, s.url);
      expect(ok.status).toBe(200);
      const written = JSON.parse(await readFile(join(root, '.keel', 'conventions.json'), 'utf8'));
      expect(written.columns).toEqual({ clean: { 'App.OrderDto': 'domain' } });
      const bad = await put({ typeId: 'App.OrderDto', column: 'entry' }, H, s.url);
      expect(bad.status).toBe(400);
      expect((await bad.json()).error).toMatch(/^column must be one of .*domain.* or null$/);
    } finally {
      s.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('validates against the detected style when the conventions name none', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sp-col-nostyle-'));
    const c = new AnalysisController(async () => baseMap, baseMap);
    const s = await start(root, c);
    try {
      const projects = { OrdersController: 'App.Api', CustomersController: 'App.Api', OrderService: 'App.Application', CustomerService: 'App.Application', OrderDto: 'App.Domain' };
      const cleanFacts = { ...facts, types: facts.types.map((ty) => ({ ...ty, project: projects[ty.name as keyof typeof projects] })) };
      await writeFacts(root, cleanFacts);
      const { architecture: _drop, ...conventions } = inferConventions(cleanFacts, new Date('2026-11-29T00:00:00Z'));
      await writeConventions(root, conventions);
      const bad = await put({ typeId: 'App.OrderDto', column: 'data' }, H, s.url);
      expect(bad.status).toBe(400);
      const ok = await put({ typeId: 'App.OrderDto', column: 'domain' }, H, s.url);
      expect(ok.status).toBe(200);
      expect((await ok.json()).map.style).toMatchObject({ id: 'clean', source: 'detected' });
      const written = JSON.parse(await readFile(join(root, '.keel', 'conventions.json'), 'utf8'));
      expect(written.columns).toEqual({ clean: { 'App.OrderDto': 'domain' } });
    } finally {
      s.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('validates against Layered when the conventions name an unknown style', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sp-col-unknown-'));
    const c = new AnalysisController(async () => baseMap, baseMap);
    const s = await start(root, c);
    try {
      await writeFacts(root, facts);
      await writeConventions(root, { ...inferConventions(facts, new Date('2026-11-29T00:00:00Z')), architecture: { style: 'hexagonal', source: 'user-edited' } });
      const bad = await put({ typeId: 'App.OrderDto', column: 'domain' }, H, s.url);
      expect(bad.status).toBe(400);
      expect((await bad.json()).error).toBe('column must be one of entry, logic, data or null');
      const ok = await put({ typeId: 'App.OrderDto', column: 'data' }, H, s.url);
      expect(ok.status).toBe(200);
      const body = await ok.json();
      expect(body.map.style.id).toBe('layered');
      expect(body.map.diagnostics).toContain('conventions.json: architecture.style: no style "hexagonal"; showing Layered');
      const written = JSON.parse(await readFile(join(root, '.keel', 'conventions.json'), 'utf8'));
      expect(written.columns).toEqual({ layered: { 'App.OrderDto': 'data' } });
      expect(written.architecture).toEqual({ style: 'hexagonal', source: 'user-edited' });
    } finally {
      s.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rewrites a legacy flat file as nested when moving under layered', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sp-col-legacy-'));
    const c = new AnalysisController(async () => baseMap, baseMap);
    const s = await start(root, c);
    try {
      await writeFacts(root, facts);
      await writeConventions(root, { ...inferConventions(facts, new Date('2026-11-29T00:00:00Z')), columns: { 'App.OrderService': 'logic' } } as never);
      const r = await put({ typeId: 'App.OrderDto', column: 'data' }, H, s.url);
      expect(r.status).toBe(200);
      const written = JSON.parse(await readFile(join(root, '.keel', 'conventions.json'), 'utf8'));
      expect(written.columns).toEqual({ layered: { 'App.OrderService': 'logic', 'App.OrderDto': 'data' } });
    } finally {
      s.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('answers 409 while an analysis is running', async () => {
    let release!: (m: ArchitectureMap) => void;
    const c = new AnalysisController(() => new Promise<ArchitectureMap>((r) => (release = r)), baseMap);
    const s = await start(repoRoot, c);
    void c.start();
    expect(c.isRunning()).toBe(true);
    const r = await put({ typeId: 'App.OrderDto', column: 'data' }, H, s.url);
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: 'Analysis in progress; try again when it finishes' });
    release(baseMap);
    s.close();
  });
});
