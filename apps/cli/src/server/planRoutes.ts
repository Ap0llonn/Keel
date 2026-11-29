import type { IncomingMessage, ServerResponse } from 'node:http';
import { PlanConflictError, deletePlan, listPlans, readConventions, savePlan } from '@slice-planner/adapters';
import { PlanValidationError, checkPlanIdentifiers, parsePlan, profileOf, sliceSlug } from '@slice-planner/core';

const MAX_BODY = 1024 * 1024;
const SLUG = /^[a-z0-9-]+$/;

class BodyError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY) throw new BodyError(413, 'Request body too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Handles `/api/plans` and `/api/plans/:slug`. `json` and `appHeaderOk` come from the server. */
export async function handlePlanRoute(
  req: IncomingMessage,
  res: ServerResponse,
  o: {
    repoRoot: string;
    json: (res: ServerResponse, status: number, body: unknown) => void;
    appHeaderOk: boolean;
  },
): Promise<void> {
  const { json, repoRoot } = o;
  const [path = '', query = ''] = (req.url ?? '').split('?');
  const rest = path.slice('/api/plans'.length);

  if (rest === '' || rest === '/') {
    if (req.method !== 'GET') return json(res, 404, { error: 'Not found' });
    return json(res, 200, await listPlans(repoRoot));
  }

  let slug: string;
  try {
    slug = decodeURIComponent(rest.slice(1));
  } catch {
    return json(res, 400, { error: 'Invalid slug' });
  }

  if (req.method !== 'PUT' && req.method !== 'DELETE') return json(res, 404, { error: 'Not found' });
  if (!o.appHeaderOk) return json(res, 403, { error: 'Forbidden' });
  if (!SLUG.test(slug)) return json(res, 400, { error: 'Invalid slug' });

  if (req.method === 'DELETE') {
    await deletePlan(repoRoot, slug); // idempotent: a missing plan is still 204
    res.writeHead(204, { 'cache-control': 'no-store' });
    return void res.end();
  }

  let body: unknown;
  try {
    body = JSON.parse(await readBody(req));
  } catch (e) {
    if (e instanceof BodyError) {
      res.once('finish', () => req.destroy());
      return json(res, e.status, { error: e.message });
    }
    return json(res, 400, { error: 'Invalid JSON body' });
  }
  const b = body as { plan?: unknown; baseHash?: unknown; previousSlug?: unknown } | null;
  if (!b || typeof b !== 'object' || !('baseHash' in b) || (b.baseHash !== null && typeof b.baseHash !== 'string')) {
    return json(res, 400, { error: 'Body must be { plan, baseHash, previousSlug? }' });
  }
  if (b.previousSlug !== undefined && (typeof b.previousSlug !== 'string' || !SLUG.test(b.previousSlug))) {
    return json(res, 400, { error: 'Invalid previousSlug' });
  }
  let plan;
  try {
    plan = parsePlan(b.plan);
  } catch (e) {
    if (e instanceof PlanValidationError) return json(res, 400, { error: e.message, problems: e.problems });
    throw e;
  }
  // A broken conventions file is reported elsewhere; here it just means the default (C#) profile.
  const conventions = await readConventions(repoRoot).catch(() => null);
  const problems = checkPlanIdentifiers(plan, profileOf(conventions ?? {}));
  if (problems.length > 0) return json(res, 400, { error: 'Invalid names for this language', problems });
  if (sliceSlug(plan.slice) !== slug) return json(res, 400, { error: 'Slug does not match the slice name' });

  try {
    const stored = await savePlan(repoRoot, plan, {
      baseHash: b.baseHash,
      previousSlug: b.previousSlug,
      force: new URLSearchParams(query).get('force') === '1',
    });
    return json(res, 200, stored);
  } catch (e) {
    if (e instanceof PlanConflictError) return json(res, 409, { error: e.message, current: e.current, reason: e.reason });
    throw e;
  }
}
