import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFacts } from '@keel/adapters';
import { typeFlows } from '@keel/core';

/** Handles `GET /api/flow?type=<id>`: a type's constructor and method flows from the cached facts. */
export async function handleFlowRoute(
  req: IncomingMessage,
  res: ServerResponse,
  o: { repoRoot: string; json: (res: ServerResponse, status: number, body: unknown) => void },
): Promise<void> {
  const { json, repoRoot } = o;
  if (req.method !== 'GET') return json(res, 404, { error: 'Not found' });
  const typeId = new URL(req.url ?? '/', 'http://localhost').searchParams.get('type');
  if (!typeId) return json(res, 400, { error: 'Missing type' });
  const facts = await readFacts(repoRoot);
  if (!facts) return json(res, 404, { error: 'No analysis yet; run an analysis first.' });
  const flows = typeFlows(facts, typeId);
  if (!flows) return json(res, 404, { error: 'No such type' });
  json(res, 200, flows);
}
