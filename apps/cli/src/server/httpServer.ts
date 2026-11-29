import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import type { AnalysisController } from './analysisController.js';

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
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(res);
}

export function createAppServer(o: { controller: AnalysisController; staticDir: string }): Server {
  const root = resolve(o.staticDir);
  return createServer((req, res) => {
    const url = (req.url ?? '/').split('?')[0]!;
    if (url === '/api/map' && req.method === 'GET') return json(res, 200, o.controller.state());
    if (url === '/api/analyze' && req.method === 'POST') {
      void o.controller.start();
      return json(res, 202, o.controller.state());
    }
    if (url.startsWith('/api/')) return json(res, 404, { error: 'Not found' });
    if (req.method !== 'GET' && req.method !== 'HEAD') return notFound(res);
    serveStatic(req, res, root).catch(() => notFound(res));
  });
}
