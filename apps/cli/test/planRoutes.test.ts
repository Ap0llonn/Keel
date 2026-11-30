import { mkdtemp, readdir } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ArchitectureMap, Plan } from '@slice-planner/core';
import { AnalysisController } from '../src/server/analysisController.js';
import { createAppServer } from '../src/server/httpServer.js';

const map: ArchitectureMap = {
  schemaVersion: 4, generatedAt: '', solutionPath: 'A.sln', diagnostics: [], lanes: [], rows: [], columns: ['entry', 'logic', 'data'], nodes: [], edges: [],
};
const plan = (slice: string, updatedAt = 'a'): Plan => ({
  schemaVersion: 1, slice, createdAt: 'a', updatedAt, components: [], connections: [],
});
const H = { 'x-slice-planner': '1', 'content-type': 'application/json' };

describe('/api/plans', () => {
  let base: string;
  let port: number;
  let repoRoot: string;
  let close = () => {};

  beforeAll(async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sp-static-'));
    repoRoot = await mkdtemp(join(tmpdir(), 'sp-repo-'));
    const { writeFile } = await import('node:fs/promises');
    await writeFile(join(dir, 'index.html'), 'x');
    const s = createAppServer({ controller: new AnalysisController(async () => map, map), staticDir: dir, repoRoot });
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    port = (s.address() as AddressInfo).port;
    base = `http://127.0.0.1:${port}`;
    close = () => s.close();
  });
  afterAll(() => close());

  const put = (slug: string, body: unknown, query = '', headers: Record<string, string> = H) =>
    fetch(`${base}/api/plans/${slug}${query}`, { method: 'PUT', headers, body: JSON.stringify(body) });
  const raw = async (lines: string[], body = '') => {
    const net = await import('node:net');
    return new Promise<string>((resolve) => {
      const sock = net.connect(port, '127.0.0.1', () =>
        sock.write(`${lines.join('\r\n')}\r\nConnection: close\r\n\r\n${body}`));
      let data = '';
      sock.on('data', (d) => (data += d));
      sock.on('end', () => resolve(data));
      sock.on('error', () => resolve(data));
    });
  };

  it('requires the app header on PUT and DELETE', async () => {
    expect((await put('order', { plan: plan('Order'), baseHash: null }, '', {})).status).toBe(403);
    expect((await fetch(`${base}/api/plans/order`, { method: 'DELETE' })).status).toBe(403);
  });

  it('rejects bad slugs and mismatches with 400', async () => {
    const body = { plan: plan('Order'), baseHash: null };
    for (const slug of ['..%2Fx', 'Order', 'a%2Fb', 'invoice']) {
      const res = await raw([`PUT /api/plans/${slug} HTTP/1.1`, `Host: 127.0.0.1:${port}`, 'x-slice-planner: 1',
        `content-length: ${JSON.stringify(body).length}`], JSON.stringify(body));
      expect(res, slug).toMatch(/^HTTP\/1.1 400/);
    }
  });

  it('rejects bad JSON and invalid plans with 400', async () => {
    const bad = await fetch(`${base}/api/plans/order`, { method: 'PUT', headers: H, body: '{nope' });
    expect(bad.status).toBe(400);
    expect((await put('order', { plan: { schemaVersion: 1 }, baseHash: null })).status).toBe(400);
    expect((await put('order', { plan: plan('Order') })).status).toBe(400);
  });

  it('rejects bodies over 1 MB with 413', async () => {
    const res = await fetch(`${base}/api/plans/order`, { method: 'PUT', headers: H, body: 'x'.repeat(1024 * 1024 + 10) });
    expect(res.status).toBe(413);
  });

  it('saves, lists, conflicts, forces and deletes', async () => {
    const saved = await put('order', { plan: plan('Order'), baseHash: null });
    expect(saved.status).toBe(200);
    const stored = await saved.json();
    expect(stored.hash).toMatch(/^[0-9a-f]{64}$/);

    const list = await (await fetch(`${base}/api/plans`)).json();
    expect(list).toEqual({ plans: [stored], errors: [] });

    const conflict = await put('order', { plan: plan('Order', 'b'), baseHash: 'stale' });
    expect(conflict.status).toBe(409);
    const cbody = await conflict.json();
    expect(cbody.current).toEqual(stored);
    expect(cbody.reason).toBe('changed');
    expect(cbody.error).toBeTruthy();

    const { writeFile } = await import('node:fs/promises');
    await writeFile(join(repoRoot, '.planner', 'plans', 'order.json'), '{broken');
    const invalid = await put('order', { plan: plan('Order', 'b'), baseHash: stored.hash });
    expect(invalid.status).toBe(409);
    expect(await invalid.json()).toMatchObject({ current: null, reason: 'invalid' });

    expect((await put('order', { plan: plan('Order', 'b'), baseHash: 'stale' }, '?force=1')).status).toBe(200);

    expect((await fetch(`${base}/api/plans/order`, { method: 'DELETE', headers: { 'x-slice-planner': '1' } })).status).toBe(204);
    expect(await readdir(join(repoRoot, '.planner', 'plans'))).toEqual([]);
    // deleting a missing plan is idempotent
    expect((await fetch(`${base}/api/plans/order`, { method: 'DELETE', headers: { 'x-slice-planner': '1' } })).status).toBe(204);
  });

  it('renames with previousSlug', async () => {
    const a = await (await put('cart', { plan: plan('Cart'), baseHash: null })).json();
    const r = await put('basket', { plan: plan('Basket'), baseHash: a.hash, previousSlug: 'cart' });
    expect(r.status).toBe(200);
    expect(await readdir(join(repoRoot, '.planner', 'plans'))).toEqual(['basket.json']);
  });

  it('checks names against the language profile before saving', async () => {
    const { mkdir, writeFile, rm, readdir: rd } = await import('node:fs/promises');
    const bad: Plan = {
      ...plan('Dollar'),
      components: [{ id: 'c1', origin: 'new', kind: 'service', name: '$Order', stem: 'Order', methods: [], properties: [], status: 'planned' }],
    };
    const conv = (profile?: unknown) => JSON.stringify({
      schemaVersion: 1, generatedAt: '', solutionPath: '', layers: [], components: [], sliceTemplate: null, profile,
    });
    const path = join(repoRoot, '.planner', 'conventions.json');
    await mkdir(join(repoRoot, '.planner'), { recursive: true });
    try {
      await writeFile(path, conv());
      const res = await put('dollar', { plan: bad, baseHash: null });
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error).toBe('Invalid names for this language');
      expect(body.problems.join('\n')).toContain('$Order');
      expect(await rd(join(repoRoot, '.planner', 'plans'))).not.toContain('dollar.json');

      const { CSHARP_PROFILE } = await import('@slice-planner/core');
      const lax = { ...CSHARP_PROFILE, naming: { ...CSHARP_PROFILE.naming, identifier: '^[$A-Za-z_][$A-Za-z0-9_]*$' } };
      await writeFile(path, conv({ value: lax, sources: [], warnings: [] }));
      expect((await put('dollar', { plan: bad, baseHash: null })).status).toBe(200);
    } finally {
      await rm(path, { force: true });
    }
  });
});
