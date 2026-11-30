import { cp, mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { MapState } from '@keel/core';
import { serve } from '../src/serveCommand.js';
import { hasDotnet } from './hasDotnet.js';

const source = fileURLToPath(new URL('../../../fixtures/dotnet/CleanApi', import.meta.url));

async function staticDir() {
  const dir = await mkdtemp(join(tmpdir(), 'sp-ui-'));
  await writeFile(join(dir, 'index.html'), '<html>ui</html>');
  return dir;
}

async function copyRepo() {
  const repo = join(await mkdtemp(join(tmpdir(), 'sp-serve-')), 'CleanApi');
  await cp(source, repo, { recursive: true, filter: (s) => !['bin', '.keel'].includes(s.split('/').pop()!) });
  return repo;
}

async function waitReady(url: string, timeoutMs = 180_000): Promise<MapState> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const s = (await (await fetch(`${url}/api/map`)).json()) as MapState;
    if (s.status === 'ready' || s.status === 'error' || Date.now() > end) return s;
    await new Promise((r) => setTimeout(r, 500));
  }
}

describe('serve', () => {
  it('reports a busy port clearly', async () => {
    const blocker = createServer();
    await new Promise<void>((r) => blocker.listen(0, '127.0.0.1', r));
    const port = (blocker.address() as AddressInfo).port;
    try {
      await expect(serve({ repoRoot: await mkdtemp(join(tmpdir(), 'sp-')), port, open: false, staticDir: await staticDir() }))
        .rejects.toThrow(`Port ${port} is already in use. Pass --port <n>.`);
    } finally {
      blocker.close();
    }
  });

  it('refuses to start without a built UI', async () => {
    const missing = join(tmpdir(), 'sp-no-ui-does-not-exist');
    await expect(serve({ repoRoot: tmpdir(), port: 0, open: false, staticDir: missing }))
      .rejects.toThrow('UI not built. Run npm run build.');
  });

  it.skipIf(!hasDotnet)('analyzes on first launch, then serves the cached map instantly', async () => {
    const repo = await copyRepo();
    const ui = await staticDir();
    const first = await serve({ repoRoot: repo, port: 0, open: false, staticDir: ui });
    try {
      const s = await waitReady(first.url);
      expect(s.status).toBe('ready');
      if (s.status !== 'ready') return;
      expect(s.map.lanes.map((l) => l.kind)).toEqual(['Controller', 'Supervisor', 'Service', 'Repository', 'Rule', 'Dto', 'Model']);
      expect(s.map.nodes.map((n) => n.id)).toContain('CleanApi.Application.Supervisors.UserSupervisor');
      expect(await (await fetch(first.url)).text()).toBe('<html>ui</html>');
    } finally {
      await first.close();
    }

    const second = await serve({ repoRoot: repo, port: 0, open: false, staticDir: ui });
    try {
      const s = (await (await fetch(`${second.url}/api/map`)).json()) as MapState;
      expect(s.status).toBe('ready');
    } finally {
      await second.close();
    }
  }, 240_000);
});
