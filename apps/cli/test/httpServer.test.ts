import { mkdtemp, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ArchitectureMap } from '@slice-planner/core';
import { AnalysisController } from '../src/server/analysisController.js';
import { createAppServer } from '../src/server/httpServer.js';

const map: ArchitectureMap = {
  schemaVersion: 1, generatedAt: '', solutionPath: 'A.sln', diagnostics: [], lanes: [], rows: [], nodes: [], edges: [],
};

describe('createAppServer', () => {
  let base: string;
  let runs = 0;
  const server = { close: () => {} } as { close: () => void };

  beforeAll(async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sp-static-'));
    await writeFile(join(dir, 'index.html'), '<html>index</html>');
    await writeFile(join(dir, 'app.js'), 'console.log(1)');
    const controller = new AnalysisController(async () => { runs++; return map; }, map);
    const s = createAppServer({ controller, staticDir: dir });
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
    server.close = () => s.close();
  });
  afterAll(() => server.close());

  it('serves the map state as JSON', async () => {
    const res = await fetch(`${base}/api/map`);
    expect(res.headers.get('content-type')).toMatch(/application\/json/);
    expect(await res.json()).toEqual({ status: 'ready', map });
  });

  it('starts an analysis on POST /api/analyze', async () => {
    const res = await fetch(`${base}/api/analyze`, { method: 'POST' });
    expect(res.status).toBe(202);
    await new Promise((r) => setTimeout(r, 20));
    expect(runs).toBe(1);
  });

  it('serves static files and falls back to index.html', async () => {
    expect(await (await fetch(`${base}/`)).text()).toBe('<html>index</html>');
    const js = await fetch(`${base}/app.js`);
    expect(js.headers.get('content-type')).toMatch(/text\/javascript/);
    expect(await (await fetch(`${base}/some/route`)).text()).toBe('<html>index</html>');
  });

  it('never serves files outside the UI folder', async () => {
    const net = await import('node:net');
    // fetch normalizes "..", so send raw requests.
    const raw = (path: string) =>
      new Promise<string>((resolve) => {
        const sock = net.connect(Number(new URL(base).port), '127.0.0.1', () =>
          sock.write(`GET ${path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`));
        let data = '';
        sock.on('data', (d) => (data += d));
        sock.on('end', () => resolve(data));
      });
    expect(await raw('/../package.json')).toMatch(/^HTTP\/1.1 404/);
    expect(await raw('/%2e%2e/package.json')).toMatch(/^HTTP\/1.1 404/);
  });

  it('returns 404 for unknown API routes', async () => {
    expect((await fetch(`${base}/api/nope`)).status).toBe(404);
  });
});
