import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ArchitectureMap, FactsDocument, TypeFact } from '@keel/core';
import { factsPath, writeFacts } from '@keel/adapters';
import { AnalysisController } from '../src/server/analysisController.js';
import { createAppServer } from '../src/server/httpServer.js';

const reads = vi.hoisted(() => ({ n: 0 }));
vi.mock('@keel/adapters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@keel/adapters')>();
  return {
    ...actual,
    readFacts: async (root: string) => {
      reads.n++;
      return actual.readFacts(root);
    },
  };
});

const t = (id: string): TypeFact => ({
  id, name: id, namespace: 'App', project: 'App', file: `${id}.cs`, kind: 'class', baseType: null,
  interfaces: [], attributes: [], constructorDependencies: [], constructorFlow: null, methods: [], properties: [], references: [],
  isAbstract: false, isStatic: false,
});
const facts = (...ids: string[]): FactsDocument => ({
  schemaVersion: 3, language: 'csharp', solutionPath: 'A.sln', projects: [], registrations: [], endpoints: [], diagnostics: [],
  types: ids.map(t),
});

describe('facts cache behind /api/flow', () => {
  let repoRoot: string;
  let staticDir: string;
  let base: string;
  let close: () => void;

  beforeAll(async () => {
    repoRoot = await mkdtemp(join(tmpdir(), 'sp-facts-cache-'));
    staticDir = await mkdtemp(join(tmpdir(), 'sp-static-'));
    await writeFile(join(staticDir, 'index.html'), 'x');
    await writeFacts(repoRoot, facts('A'));
    const map = {} as ArchitectureMap;
    const s = createAppServer({ controller: new AnalysisController(async () => map, map), staticDir, repoRoot });
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    close = () => s.close();
    base = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    close();
    await rm(repoRoot, { recursive: true, force: true });
    await rm(staticDir, { recursive: true, force: true });
  });

  const get = (type: string) => fetch(`${base}/api/flow?type=${encodeURIComponent(type)}`);

  it('reads facts.json once while its mtime is unchanged', async () => {
    reads.n = 0;
    expect((await get('A')).status).toBe(200);
    expect((await get('A')).status).toBe(200);
    expect((await get('Nope')).status).toBe(404);
    expect(reads.n).toBe(1);
  });

  it('re-reads facts.json when it changes', async () => {
    reads.n = 0;
    expect((await get('B')).status).toBe(404);
    await writeFacts(repoRoot, facts('A', 'B'));
    const later = new Date(Date.now() + 10_000);
    await utimes(factsPath(repoRoot), later, later);
    expect((await get('B')).status).toBe(200);
    expect(reads.n).toBe(1); // the first B was answered from the cache
  });
});
