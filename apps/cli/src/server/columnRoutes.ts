import type { IncomingMessage, ServerResponse } from 'node:http';
import { ConventionsFileError, readConventions, writeConventions, writeMap } from '@keel/adapters';
import { buildArchitectureMap, resolveStyle, withOverride } from '@keel/core';
import type { AnalysisController } from './analysisController.js';
import { readBody } from './body.js';
import type { FactsSource } from './factsCache.js';

const BAD_BODY = 'Body must be { typeId, column }';

/** Handles `PUT /api/columns` `{ typeId, column | null }`. */
export async function handleColumnRoute(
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

  let typeId: string;
  let column: unknown;
  try {
    const raw = await readBody(req);
    const body = raw === null ? null : (JSON.parse(raw) as { typeId?: unknown; column?: unknown } | null);
    if (!body || typeof body !== 'object' || typeof body.typeId !== 'string') throw new Error('bad body');
    typeId = body.typeId;
    column = body.column;
  } catch {
    return json(res, 400, { error: BAD_BODY });
  }
  const busy = () => json(res, 409, { error: 'Analysis in progress; try again when it finishes' });
  if (controller.isRunning()) return busy();
  // Under the controller's lock: one move at a time, and a Re-analyze clicked meanwhile waits for it.
  await controller.exclusive(async () => {
    if (controller.isRunning()) return busy();
    const facts = await o.facts();
    let conventions;
    try {
      conventions = await readConventions(repoRoot);
    } catch (e) {
      return json(res, 500, { error: e instanceof ConventionsFileError ? e.message : 'Could not read the conventions' });
    }
    if (!facts || !conventions) return json(res, 409, { error: 'Re-analyze once to enable moving types' });
    const { style } = resolveStyle(conventions, facts);
    const ids = style.columns.map((c) => c.id);
    if (column !== null && (typeof column !== 'string' || !ids.includes(column))) {
      return json(res, 400, { error: `column must be one of ${ids.join(', ')} or null` });
    }
    if (!facts.types.some((t) => t.id === typeId)) return json(res, 404, { error: `No type ${typeId} in the last analysis` });

    const next = withOverride(conventions, style.id, typeId, column as string | null);

    await writeConventions(repoRoot, next);
    const map = buildArchitectureMap(facts, next);
    await writeMap(repoRoot, map);
    controller.replace(map);
    json(res, 200, controller.state());
  });
}
