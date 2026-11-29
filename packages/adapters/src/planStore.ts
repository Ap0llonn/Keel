import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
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

const locks = new Map<string, Promise<void>>();

/** In-process mutex per slug; several slugs are taken in sorted order so renames cannot deadlock. */
async function withSlugs<T>(slugs: string[], fn: () => Promise<T>): Promise<T> {
  const releases: (() => void)[] = [];
  try {
    for (const slug of [...new Set(slugs)].sort()) {
      const prev = locks.get(slug) ?? Promise.resolve();
      let release!: () => void;
      const mine = new Promise<void>((r) => (release = r));
      locks.set(slug, prev.then(() => mine));
      await prev;
      releases.push(release);
    }
    return await fn();
  } finally {
    releases.forEach((r) => r());
  }
}

/** The file's state: whether it exists, and its parsed plan when it is valid. */
async function inspect(repoRoot: string, slug: string): Promise<{ exists: boolean; stored: StoredPlan | null }> {
  const exists = await stat(join(plansDir(repoRoot), `${slug}.json`)).then(() => true, () => false);
  if (!exists) return { exists, stored: null };
  return { exists, stored: await readStored(repoRoot, slug).catch(() => null) };
}

export async function savePlan(
  repoRoot: string,
  plan: Plan,
  o: { baseHash: string | null; previousSlug?: string; force?: boolean },
): Promise<StoredPlan> {
  const slug = assertSlug(sliceSlug(plan.slice));
  const previous = o.previousSlug !== undefined && o.previousSlug !== slug ? assertSlug(o.previousSlug) : null;
  return withSlugs(previous ? [slug, previous] : [slug], async () => {
    if (previous) {
      // The new slug must be free, even with force: force only overrides the plan's own files.
      const target = await inspect(repoRoot, slug);
      if (target.exists) throw new PlanConflictError(target.stored);
      const old = await inspect(repoRoot, previous);
      if (!o.force && old.exists && old.stored?.hash !== o.baseHash) throw new PlanConflictError(old.stored);
    } else if (!o.force) {
      const cur = await inspect(repoRoot, slug);
      if (cur.exists && (o.baseHash === null || cur.stored?.hash !== o.baseHash)) throw new PlanConflictError(cur.stored);
    }

    const bytes = serializePlan(plan);
    const dir = plansDir(repoRoot);
    await mkdir(dir, { recursive: true });
    const tmp = join(dir, `.${slug}.${randomUUID()}.tmp`);
    await writeFile(tmp, bytes, 'utf8');
    await rename(tmp, join(dir, `${slug}.json`));
    if (previous) await rm(join(dir, `${previous}.json`), { force: true });
    return { plan, hash: hashOf(bytes) };
  });
}

/** Deleting a plan that is already gone succeeds. */
export async function deletePlan(repoRoot: string, slug: string): Promise<void> {
  assertSlug(slug);
  await withSlugs([slug], () => rm(join(plansDir(repoRoot), `${slug}.json`), { force: true }));
}
