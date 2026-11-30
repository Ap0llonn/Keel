import type { IncomingMessage, ServerResponse } from 'node:http';
import { ConventionsFileError, readConventions, writeConventions, writeMap } from '@keel/adapters';
import { buildArchitectureMap, STYLES, styleById } from '@keel/core';
import type { AnalysisController } from './analysisController.js';
import { readBody } from './body.js';
import type { FactsSource } from './factsCache.js';

/** Handles `PUT /api/style` `{ style }`. */
export async function handleStyleRoute(
  req: IncomingMessage,
  res: ServerResponse,
  o: {
    repoRoot: string;
    facts: FactsSource;
    controller: AnalysisController;
    json: (res: ServerResponse, status: number, body: unknown) => void;
    appHeaderOk: boolean;
  },
): Promise<void> {
  const { json, repoRoot, controller } = o;
  if (req.method !== 'PUT') return json(res, 404, { error: 'Not found' });
  if (!o.appHeaderOk) return json(res, 403, { error: 'Forbidden' });

  let style: unknown;
  try {
    const raw = await readBody(req);
    const body = raw === null ? null : (JSON.parse(raw) as { style?: unknown } | null);
    if (!body || typeof body !== 'object') throw new Error('bad body');
    style = body.style;
  } catch {
    return json(res, 400, { error: 'Body must be { style }' });
  }
  if (typeof style !== 'string' || !styleById(style)) {
    return json(res, 400, { error: `style must be one of ${STYLES.map((s) => s.id).join(', ')}` });
  }
  const id = style;

  const busy = () => json(res, 409, { error: 'Analysis in progress; try again when it finishes' });
  if (controller.isRunning()) return busy();
  await controller.exclusive(async () => {
    if (controller.isRunning()) return busy();
    const facts = await o.facts();
    let conventions;
    try {
      conventions = await readConventions(repoRoot);
    } catch (e) {
      return json(res, 500, { error: e instanceof ConventionsFileError ? e.message : 'Could not read the conventions' });
    }
    if (!facts || !conventions) return json(res, 409, { error: 'Re-analyze once to enable switching styles' });

    const next = { ...conventions, architecture: { style: id, source: 'user-edited' as const } };
    await writeConventions(repoRoot, next);
    const map = buildArchitectureMap(facts, next);
    await writeMap(repoRoot, map);
    controller.replace(map);
    json(res, 200, controller.state());
  });
}
