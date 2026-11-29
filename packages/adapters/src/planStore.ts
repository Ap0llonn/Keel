import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parsePlan, serializePlan, sliceSlug, type Plan, type StoredPlan } from '@slice-planner/core';

export const plansDir = (repoRoot: string) => join(repoRoot, '.planner', 'plans');
const SLUG = /^[a-z0-9-]+$/;
const hashOf = (bytes: string) => createHash('sha256').update(bytes).digest('hex');

export class PlanConflictError extends Error {
  constructor(public readonly current: StoredPlan | null) {
    super('The plan changed on disk since it was loaded.');
    this.name = 'PlanConflictError';
  }
}

function assertSlug(slug: string) {
  if (!SLUG.test(slug)) throw new Error(`Invalid plan slug "${slug}".`);
  return slug;
}

async function readStored(repoRoot: string, slug: string): Promise<StoredPlan | null> {
  let bytes: string;
  try {
    bytes = await readFile(join(plansDir(repoRoot), `${slug}.json`), 'utf8');
  } catch {
    return null;
  }
  return { plan: parsePlan(JSON.parse(bytes)), hash: hashOf(bytes) };
}

/** Every `.planner/plans/*.json`; files that fail to parse are reported, never thrown. */
export async function listPlans(repoRoot: string) {
  const plans: StoredPlan[] = [];
  const errors: { file: string; message: string }[] = [];
  let names: string[];
  try {
    names = (await readdir(plansDir(repoRoot))).filter((n) => n.endsWith('.json')).sort();
  } catch {
    return { plans, errors };
  }
  for (const file of names) {
    try {
      const bytes = await readFile(join(plansDir(repoRoot), file), 'utf8');
      plans.push({ plan: parsePlan(JSON.parse(bytes)), hash: hashOf(bytes) });
    } catch (e) {
      errors.push({ file, message: e instanceof Error ? e.message : String(e) });
    }
  }
  return { plans, errors };
}

export async function savePlan(
  repoRoot: string,
  plan: Plan,
  o: { baseHash: string | null; previousSlug?: string; force?: boolean },
): Promise<StoredPlan> {
  const slug = assertSlug(sliceSlug(plan.slice));
  const previous = o.previousSlug !== undefined && o.previousSlug !== slug ? assertSlug(o.previousSlug) : null;
  const existing = await readStored(repoRoot, slug).catch(() => null);
  const fileExists = existing !== null || (await readFile(join(plansDir(repoRoot), `${slug}.json`)).then(() => true, () => false));

  if (!o.force) {
    if (previous) {
      // baseHash describes the old file; the new slug must be free.
      if (fileExists) throw new PlanConflictError(existing);
      const old = await readStored(repoRoot, previous).catch(() => null);
      if (old && old.hash !== o.baseHash) throw new PlanConflictError(old);
    } else if (fileExists && (o.baseHash === null || existing?.hash !== o.baseHash)) {
      throw new PlanConflictError(existing);
    }
  }

  const bytes = serializePlan(plan);
  const dir = plansDir(repoRoot);
  await mkdir(dir, { recursive: true });
  const tmp = join(dir, `.${slug}.${randomUUID()}.tmp`);
  await writeFile(tmp, bytes, 'utf8');
  await rename(tmp, join(dir, `${slug}.json`));
  if (previous) await rm(join(dir, `${previous}.json`), { force: true });
  return { plan, hash: hashOf(bytes) };
}

/** Deleting a plan that is already gone succeeds. */
export async function deletePlan(repoRoot: string, slug: string): Promise<void> {
  await rm(join(plansDir(repoRoot), `${assertSlug(slug)}.json`), { force: true });
}
