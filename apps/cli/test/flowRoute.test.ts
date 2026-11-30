import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { typeFlows, type ArchitectureMap, type FactsDocument, type Flow, type TypeFact } from '@keel/core';
import { writeFacts } from '@keel/adapters';
import { AnalysisController } from '../src/server/analysisController.js';
import { createAppServer } from '../src/server/httpServer.js';

const flow: Flow = {
  spans: [{ file: 'A.cs', startLine: 3, endLine: 3, text: 'return 1;' }],
  steps: [{ kind: 'code', target: null, implementations: [], awaited: false, span: 0, context: [], notImplemented: false }],
};
const t = (id: string, name: string, p: Partial<TypeFact> = {}): TypeFact => ({
  id, name, namespace: 'App', project: 'App', file: `${name}.cs`, kind: 'class', baseType: null,
  interfaces: [], attributes: [], constructorDependencies: [], constructorFlow: null, methods: [], properties: [], references: [],
  isAbstract: false, isStatic: false, ...p,
});
const facts: FactsDocument = {
  schemaVersion: 2, language: 'csharp', solutionPath: 'A.sln', projects: [], registrations: [], endpoints: [], diagnostics: [],
  types: [
    t('App.Svc', 'Svc', {
      methods: [{ name: 'Run', signature: 'Run()', returnType: 'int', parameters: [], isAsync: false, accessibility: 'public', attributes: [], bodyKind: 'implemented', flow }],
    }),
    t('App.Repository`1', 'Repository', {
      methods: [{ name: 'Get', signature: 'Get()', returnType: 'int', parameters: [], isAsync: false, accessibility: 'public', attributes: [], bodyKind: 'implemented', flow }],
    }),
  ],
};

describe('GET /api/flow', () => {
  let base: string;
  let emptyBase: string;
  let repoRoot: string;
  let emptyRoot: string;
  const closers: (() => void)[] = [];
  const staticDirs: string[] = [];

  const start = async (root: string) => {
    const dir = await mkdtemp(join(tmpdir(), 'sp-static-'));
    staticDirs.push(dir);
    await writeFile(join(dir, 'index.html'), 'x');
    const map = {} as ArchitectureMap;
    const s = createAppServer({ controller: new AnalysisController(async () => map, map), staticDir: dir, repoRoot: root });
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    closers.push(() => s.close());
    return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  };

  beforeAll(async () => {
    repoRoot = await mkdtemp(join(tmpdir(), 'sp-flow-'));
    await writeFacts(repoRoot, facts);
    base = await start(repoRoot);
    emptyRoot = await mkdtemp(join(tmpdir(), 'sp-flow-empty-'));
    emptyBase = await start(emptyRoot);
  });
  afterAll(async () => {
    closers.forEach((c) => c());
    await rm(repoRoot, { recursive: true, force: true });
    await rm(emptyRoot, { recursive: true, force: true });
    await Promise.all(staticDirs.map((d) => rm(d, { recursive: true, force: true })));
  });

  const get = (q: string, url = base) => fetch(`${url}/api/flow${q}`);

  it('serves a type\'s flows without the app header', async () => {
    const r = await get(`?type=${encodeURIComponent('App.Svc')}`);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual(typeFlows(facts, 'App.Svc'));
  });

  it('round-trips a type id with a backtick and generic arity', async () => {
    const r = await get(`?type=${encodeURIComponent('App.Repository`1')}`);
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.typeId).toBe('App.Repository`1');
    expect(body.methods[0].signature).toBe('Get()');
  });

  it('answers 400 without a type', async () => {
    for (const q of ['', '?type=']) {
      const r = await get(q);
      expect(r.status).toBe(400);
      expect(await r.json()).toEqual({ error: 'Missing type' });
    }
  });

  it('answers 404 for an unknown type', async () => {
    const r = await get('?type=App.Nope');
    expect(r.status).toBe(404);
    expect(await r.json()).toEqual({ error: 'No such type' });
  });

  it('answers 404 when there are no cached facts', async () => {
    const r = await get('?type=App.Svc', emptyBase);
    expect(r.status).toBe(404);
    expect(await r.json()).toEqual({ error: 'No analysis yet; run an analysis first.' });
  });
});
