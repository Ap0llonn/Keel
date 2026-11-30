import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildArchitectureMap, inferConventions, type ArchitectureMap, type FactsDocument, type TypeFact } from '@keel/core';
import { writeConventions, writeFacts, writeMap } from '@keel/adapters';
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

describe('PUT /api/style', () => {
  let base: string;
  let repoRoot: string;
  let emptyRoot: string;
  let emptyBase: string;
  let baseMap: ArchitectureMap;
  const closers: Array<() => void> = [];

  const start = async (root: string, c: AnalysisController) => {
    const dir = await mkdtemp(join(tmpdir(), 'sp-static-'));
    await writeFile(join(dir, 'index.html'), 'x');
    const s = createAppServer({ controller: c, staticDir: dir, repoRoot: root });
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    closers.push(() => s.close());
    return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  };

  beforeAll(async () => {
    repoRoot = await mkdtemp(join(tmpdir(), 'sp-style-'));
    const conventions = inferConventions(facts, new Date('2026-11-29T00:00:00Z'));
    await writeFacts(repoRoot, facts);
    await writeConventions(repoRoot, conventions);
    baseMap = buildArchitectureMap(facts, conventions);
    await writeMap(repoRoot, baseMap);
    base = await start(repoRoot, new AnalysisController(async () => baseMap, baseMap));
    emptyRoot = await mkdtemp(join(tmpdir(), 'sp-style-empty-'));
    await writeConventions(emptyRoot, conventions);
    emptyBase = await start(emptyRoot, new AnalysisController(async () => baseMap, baseMap));
  });
  afterAll(async () => {
    closers.forEach((c) => c());
    await rm(repoRoot, { recursive: true, force: true });
    await rm(emptyRoot, { recursive: true, force: true });
  });

  const put = (body: unknown, headers: Record<string, string> = H, url = base) =>
    fetch(`${url}/api/style`, { method: 'PUT', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });

  it('switches the style, marks it user-edited and rebuilds the map', async () => {
    const res = await put({ style: 'clean' });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe('ready');
    expect(body.map.style.id).toBe('clean');
    const written = JSON.parse(await readFile(join(repoRoot, '.keel', 'conventions.json'), 'utf8'));
    expect(written.architecture).toEqual({ style: 'clean', source: 'user-edited' });
    expect(JSON.parse(await readFile(join(repoRoot, '.keel', 'map.json'), 'utf8')).style.id).toBe('clean');
  });

  it('rejects an unknown style and a bad body', async () => {
    const bad = await put({ style: 'nope' });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: 'style must be one of clean, vertical-slices, layered' });
    const r = await put('not json');
    expect(r.status).toBe(400);
  });

  it('rejects other methods and calls without the app header', async () => {
    expect((await fetch(`${base}/api/style`)).status).toBe(404);
    expect((await put({ style: 'clean' }, { 'content-type': 'application/json' })).status).toBe(403);
  });

  it('answers 409 when there are no cached facts', async () => {
    const r = await put({ style: 'clean' }, H, emptyBase);
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: 'Re-analyze once to enable switching styles' });
  });

  it('answers 409 while an analysis is running', async () => {
    let release!: (m: ArchitectureMap) => void;
    const c = new AnalysisController(() => new Promise<ArchitectureMap>((r) => (release = r)), baseMap);
    const url = await start(repoRoot, c);
    void c.start();
    const r = await put({ style: 'clean' }, H, url);
    expect(r.status).toBe(409);
    release(baseMap);
  });
});
