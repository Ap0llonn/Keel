import { existsSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readMap } from '@slice-planner/adapters';
import { openBrowser } from './openBrowser.js';
import { runAnalysis } from './runAnalysis.js';
import { AnalysisController } from './server/analysisController.js';
import { createAppServer } from './server/httpServer.js';

export interface ServeOptions {
  repoRoot: string;
  port: number;
  open: boolean;
  solution?: string;
  staticDir?: string;
}

/** apps/web/out, resolved from apps/cli/{src,dist}/serveCommand.* */
const defaultStaticDir = fileURLToPath(new URL('../../web/out', import.meta.url));

export async function serve(o: ServeOptions): Promise<{ url: string; close(): Promise<void> }> {
  const staticDir = o.staticDir ?? defaultStaticDir;
  if (!existsSync(join(staticDir, 'index.html'))) throw new Error('UI not built. Run npm run build.');

  const repoRoot = resolve(o.repoRoot);
  const cached = await readMap(repoRoot);
  const controller = new AnalysisController(() => runAnalysis(repoRoot, { solution: o.solution }), cached);
  const server = createAppServer({ controller, staticDir, repoRoot });

  await new Promise<void>((res, rej) => {
    server.once('error', (e: NodeJS.ErrnoException) =>
      rej(e.code === 'EADDRINUSE' ? new Error(`Port ${o.port} is already in use. Pass --port <n>.`) : e));
    server.listen(o.port, '127.0.0.1', () => res());
  });

  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  if (!cached) void controller.start(); // first launch: analyze right away
  if (o.open) openBrowser(url);

  return {
    url,
    close: () =>
      new Promise<void>((res) => {
        server.closeAllConnections();
        server.close(() => res());
      }),
  };
}
