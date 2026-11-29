import type { Plan, StoredPlan } from '@slice-planner/core';

export interface PlanFileError { file: string; message: string }
export interface PlansListing { plans: StoredPlan[]; errors: PlanFileError[] }

export type SaveResult =
  | { kind: 'ok'; stored: StoredPlan }
  | { kind: 'conflict'; current: StoredPlan | null; message: string }
  | { kind: 'error'; message: string };

// The server only accepts plan writes carrying this header (blocks other web pages).
const HEADERS = { 'x-slice-planner': '1' };

async function messageOf(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown };
    if (typeof body.error === 'string') return body.error;
  } catch { /* not JSON */ }
  return `Server answered ${res.status}`;
}

export async function fetchPlans(): Promise<PlansListing> {
  const res = await fetch('/api/plans', { cache: 'no-store' });
  if (!res.ok) throw new Error(`Server answered ${res.status}`);
  return (await res.json()) as PlansListing;
}

export async function savePlanRequest(
  slug: string,
  body: { plan: Plan; baseHash: string | null; previousSlug?: string },
  force: boolean,
): Promise<SaveResult> {
  try {
    const res = await fetch(`/api/plans/${encodeURIComponent(slug)}${force ? '?force=1' : ''}`, {
      method: 'PUT',
      headers: { ...HEADERS, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.ok) return { kind: 'ok', stored: (await res.json()) as StoredPlan };
    if (res.status === 409) {
      const b = (await res.json().catch(() => ({}))) as { error?: string; current?: StoredPlan | null };
      return { kind: 'conflict', current: b.current ?? null, message: b.error ?? 'Conflict' };
    }
    return { kind: 'error', message: await messageOf(res) };
  } catch (e) {
    return { kind: 'error', message: e instanceof Error ? e.message : 'Network error' };
  }
}

export async function deletePlanRequest(slug: string): Promise<void> {
  const res = await fetch(`/api/plans/${encodeURIComponent(slug)}`, { method: 'DELETE', headers: HEADERS });
  if (!res.ok) throw new Error(await messageOf(res));
}
