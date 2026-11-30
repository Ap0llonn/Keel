import { mkdtemp, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ArchitectureMap } from '@slice-planner/core';
import { AnalysisController } from '../src/server/analysisController.js';
import { createAppServer } from '../src/server/httpServer.js';

const map: ArchitectureMap = {
  schemaVersion: 4, generatedAt: '', solutionPath: 'A.sln', diagnostics: [], lanes: [], rows: [], columns: ['entry', 'logic', 'data'], nodes: [], edges: [],
};

describe('createAppServer', () => {
  let base: string;
  let runs = 0;
  let staticDir = '';
  const server = { close: () => {} } as { close: () => void };

  beforeAll(async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sp-static-'));
    staticDir = dir;
    await writeFile(join(dir, 'index.html'), '<html>index</html>');
    await writeFile(join(dir, 'app.js'), 'console.log(1)');
    const controller = new AnalysisController(async () => { runs++; return map; }, map);
    const s = createAppServer({ controller, staticDir: dir, repoRoot: dir });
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
    const res = await fetch(`${base}/api/analyze`, { method: 'POST', headers: { 'x-slice-planner': '1' } });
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
          sock.write(`GET ${path} HTTP/1.1\r\nHost: ${new URL(base).host}\r\nConnection: close\r\n\r\n`));
        let data = '';
        sock.on('data', (d) => (data += d));
        sock.on('end', () => resolve(data));
      });
    expect(await raw('/../package.json')).toMatch(/^HTTP\/1.1 404/);
    expect(await raw('/%2e%2e/package.json')).toMatch(/^HTTP\/1.1 404/);
  });

  it('serves the saved conventions, 404 when missing and 500 when broken', async () => {
    const missing = await fetch(`${base}/api/conventions`);
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: expect.stringMatching(/analysis/) });
    const { mkdir } = await import('node:fs/promises');
    await mkdir(join(staticDir, '.planner'), { recursive: true });
    await writeFile(join(staticDir, '.planner', 'conventions.json'), '{nope');
    const broken = await fetch(`${base}/api/conventions`);
    expect(broken.status).toBe(500);
    expect((await broken.json()).error).toMatch(/conventions\.json is not valid JSON/);
    const conventions = { schemaVersion: 1, generatedAt: '', solutionPath: 'A.sln', layers: [], components: [], sliceTemplate: null };
    await writeFile(join(staticDir, '.planner', 'conventions.json'), JSON.stringify(conventions));
    const ok = await fetch(`${base}/api/conventions`);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual(conventions);
  });

  it('returns 404 for unknown API routes', async () => {
    expect((await fetch(`${base}/api/nope`)).status).toBe(404);
  });
});

describe('createAppServer request guards', () => {
  let base: string;
  let port: number;
  let runs = 0;
  let close = () => {};

  beforeAll(async () => {
    const { chmod } = await import('node:fs/promises');
    const dir = await mkdtemp(join(tmpdir(), 'sp-static-'));
    await writeFile(join(dir, 'index.html'), '<html>index</html>');
    await writeFile(join(dir, 'locked.js'), 'secret');
    await chmod(join(dir, 'locked.js'), 0o000);
    const controller = new AnalysisController(async () => { runs++; return map; }, map);
    const s = createAppServer({ controller, staticDir: dir, repoRoot: dir });
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    port = (s.address() as AddressInfo).port;
    base = `http://127.0.0.1:${port}`;
    close = () => s.close();
  });
  afterAll(() => close());

  const raw = async (lines: string[]) => {
    const net = await import('node:net');
    return new Promise<string>((resolve) => {
      const sock = net.connect(port, '127.0.0.1', () => sock.write(`${lines.join('\r\n')}\r\nConnection: close\r\n\r\n`));
      let data = '';
      sock.on('data', (d) => (data += d));
      sock.on('end', () => resolve(data));
      sock.on('error', () => resolve(data));
    });
  };

  it('rejects requests for a foreign Host (DNS rebinding)', async () => {
    expect(await raw(['GET /api/map HTTP/1.1', 'Host: evil.example:4400'])).toMatch(/^HTTP\/1.1 403/);
    expect(await raw(['GET /api/map HTTP/1.1', `Host: localhost:${port}`])).toMatch(/^HTTP\/1.1 200/);
  });

  it('only starts an analysis when the app header is present', async () => {
    const before = runs;
    expect((await fetch(`${base}/api/analyze`, { method: 'POST' })).status).toBe(403);
    expect((await fetch(`${base}/api/analyze`, { method: 'POST', headers: { 'x-slice-planner': '1' } })).status).toBe(202);
    await new Promise((r) => setTimeout(r, 20));
    expect(runs).toBe(before + 1);
  });

  it('survives a file that cannot be read', async () => {
    await fetch(`${base}/locked.js`).catch(() => undefined);
    expect((await fetch(`${base}/api/map`)).status).toBe(200);
  });
});
