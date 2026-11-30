import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream';
import { stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import type { AnalysisController } from './analysisController.js';
import { ConventionsFileError, readConventions } from '@keel/adapters';
import { handleColumnRoute } from './columnRoutes.js';
import { handleStyleRoute } from './styleRoute.js';
import { cachedFacts } from './factsCache.js';
import { handleFlowRoute } from './flowRoute.js';
import { handlePlanRoute } from './planRoutes.js';

/** The UI sends this header on state-changing calls. */
export const APP_HEADER = 'x-keel';
const ALLOWED_HOSTS = ['127.0.0.1', 'localhost'];

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': TYPES['.json']!, 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

function notFound(res: ServerResponse) {
  res.writeHead(404, { 'content-type': TYPES['.txt']! });
  res.end('Not found');
}

async function isFile(p: string) {
  try {
    return (await stat(p)).isFile();
  } catch {
    return false;
  }
}

async function serveStatic(req: IncomingMessage, res: ServerResponse, root: string) {
  let path: string;
  try {
    path = decodeURIComponent((req.url ?? '/').split('?')[0]!);
  } catch {
    return notFound(res);
  }
  if (path.split(/[\\/]/).includes('..')) return notFound(res);

  let file = resolve(root, `.${path}`);
  if (file !== root && !file.startsWith(root + sep)) return notFound(res);
  if (!(await isFile(file))) {
    if (await isFile(join(file, 'index.html'))) file = join(file, 'index.html');
    else if (await isFile(`${file}.html`)) file = `${file}.html`;
    else if (extname(path) === '') file = join(root, 'index.html'); // client-side route
    else return notFound(res);
  }
  const stream = createReadStream(file);
  stream.once('open', () => {
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    if (req.method === 'HEAD') {
      stream.destroy();
      res.end();
      return;
    }
    pipeline(stream, res, () => {});
  });
  // Unreadable or vanished file: answer 404 instead of crashing the server.
  stream.once('error', () => (res.headersSent ? res.destroy() : notFound(res)));
}

export function createAppServer(o: { controller: AnalysisController; staticDir: string; repoRoot: string }): Server {
  const root = resolve(o.staticDir);
  const facts = cachedFacts(o.repoRoot);
  return createServer((req, res) => {
    // DNS rebinding: a foreign site resolving to 127.0.0.1 still sends its own Host.
    const port = req.socket.localPort;
    if (!ALLOWED_HOSTS.some((h) => req.headers.host === `${h}:${port}`)) {
      res.writeHead(403, { 'content-type': TYPES['.txt']! });
      return res.end('Forbidden host');
    }
    const url = (req.url ?? '/').split('?')[0]!;
    if (url === '/api/map' && req.method === 'GET') return json(res, 200, o.controller.state());
    if (url === '/api/analyze' && req.method === 'POST') {
      // A custom header forces a CORS preflight, which this server never approves,
      // so other web pages cannot trigger analyses.
      if (req.headers[APP_HEADER] !== '1') return json(res, 403, { error: 'Forbidden' });
      void o.controller.start();
      return json(res, 202, o.controller.state());
    }
    if (url === '/api/columns') {
      handleColumnRoute(req, res, { repoRoot: o.repoRoot, facts, controller: o.controller, json, appHeaderOk: req.headers[APP_HEADER] === '1' }).catch(() => {
        if (!res.headersSent) json(res, 500, { error: 'Internal error' });
        else res.destroy();
      });
      return;
    }
    if (url === '/api/style') {
      handleStyleRoute(req, res, { repoRoot: o.repoRoot, facts, controller: o.controller, json, appHeaderOk: req.headers[APP_HEADER] === '1' }).catch(() => {
        if (!res.headersSent) json(res, 500, { error: 'Internal error' });
        else res.destroy();
      });
      return;
    }
    if (url === '/api/flow') {
      handleFlowRoute(req, res, { facts, json }).catch(() => {
        if (!res.headersSent) json(res, 500, { error: 'Internal error' });
        else res.destroy();
      });
      return;
    }
    if (url === '/api/conventions' && req.method === 'GET') {
      readConventions(o.repoRoot).then(
        (c) => (c ? json(res, 200, c) : json(res, 404, { error: 'No conventions yet; run an analysis first.' })),
        (e: unknown) => json(res, 500, { error: e instanceof ConventionsFileError ? e.message : 'Could not read the conventions' }),
      );
      return;
    }
    if (url === '/api/plans' || url.startsWith('/api/plans/')) {
      handlePlanRoute(req, res, { repoRoot: o.repoRoot, json, appHeaderOk: req.headers[APP_HEADER] === '1' }).catch(() => {
        if (!res.headersSent) json(res, 500, { error: 'Internal error' });
        else res.destroy();
      });
      return;
    }
    if (url.startsWith('/api/')) return json(res, 404, { error: 'Not found' });
    if (req.method !== 'GET' && req.method !== 'HEAD') return notFound(res);
    serveStatic(req, res, root).catch(() => notFound(res));
  });
}
