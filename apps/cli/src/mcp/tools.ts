import {
  buildBrief, planDetails, profileOf, resolveStatusTarget, setStatus, sliceSlug, statusCounts, targetFiles,
  type Conventions, type PlanStatus, type StoredPlan,
} from '@slice-planner/core';
import {
  conventionsPath, existingFiles, listPlans, readConventions, readMap, readPlan, updatePlan,
} from '@slice-planner/adapters';

/** A tool reply: one text item; `isError` marks a message the agent should act on. */
export interface ToolReply {
  text: string;
  isError?: boolean;
}

/** An error whose message is already written for the agent. */
class ToolError extends Error {}

const SLUG = /^[a-z0-9-]+$/;
const json = (value: unknown): ToolReply => ({ text: JSON.stringify(value, null, 2) });

/** Runs a handler; every failure becomes an `isError` reply instead of an exception. */
async function guard(fn: () => Promise<ToolReply>): Promise<ToolReply> {
  try {
    return await fn();
  } catch (e) {
    return { text: e instanceof Error ? e.message : String(e), isError: true };
  }
}

function checkSlug(slug: string): string {
  if (!SLUG.test(slug)) {
    throw new ToolError(`Invalid plan slug "${slug}": use the slug from list_plans (lowercase letters, digits and dashes).`);
  }
  return slug;
}

async function loadConventions(repoRoot: string): Promise<Conventions> {
  const conventions = await readConventions(repoRoot);
  if (!conventions) {
    throw new ToolError(
      `${conventionsPath(repoRoot)} is missing, so the repo's conventions are unknown. ` +
      'Ask the user to run `slice-planner analyze` in this repository, then try again.',
    );
  }
  return conventions;
}

async function loadPlan(repoRoot: string, slug: string): Promise<StoredPlan> {
  checkSlug(slug);
  let stored: StoredPlan | null;
  try {
    stored = await readPlan(repoRoot, slug);
  } catch (e) {
    throw new ToolError(`The plan file ${slug}.json is invalid: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (stored) return stored;
  const known = (await listPlans(repoRoot)).plans.map((p) => sliceSlug(p.plan.slice));
  throw new ToolError(`No plan "${slug}". Known plans: ${known.join(', ') || 'none'}.`);
}

/** Plan, conventions and map read fresh, plus which target files already exist on disk. */
async function loadDetails(repoRoot: string, slug: string) {
  const { plan } = await loadPlan(repoRoot, slug);
  const conventions = await loadConventions(repoRoot);
  const map = await readMap(repoRoot);
  const existing = await existingFiles(repoRoot, targetFiles(plan, conventions));
  return { details: planDetails(plan, conventions, map, existing), conventions };
}

export function listPlansTool(repoRoot: string): Promise<ToolReply> {
  return guard(async () => {
    const { plans, errors } = await listPlans(repoRoot);
    return json({
      plans: plans.map(({ plan }) => ({
        slug: sliceSlug(plan.slice), slice: plan.slice, updatedAt: plan.updatedAt, counts: statusCounts(plan),
      })),
      errors,
    });
  });
}

export function getPlanTool(repoRoot: string, a: { slug: string }): Promise<ToolReply> {
  return guard(async () => json((await loadDetails(repoRoot, a.slug)).details));
}

export function getBriefTool(repoRoot: string, a: { slug: string }): Promise<ToolReply> {
  return guard(async () => {
    const { details, conventions } = await loadDetails(repoRoot, a.slug);
    return { text: buildBrief(details, profileOf(conventions)) };
  });
}

export interface UpdateStatusArgs {
  slug: string;
  component: string;
  method?: string;
  status: PlanStatus;
  note?: string;
}

export function updateStatusTool(repoRoot: string, a: UpdateStatusArgs): Promise<ToolReply> {
  return guard(async () => {
    const { plan } = await loadPlan(repoRoot, a.slug);
    // Ids resolve against the plan alone; conventions are only needed to match names.
    const byId = plan.components.find((c) => c.id === a.component);
    const idsOnly = byId !== undefined && (!a.method || byId.methods.some((m) => m.id === a.method));
    const target = idsOnly
      ? { componentId: byId.id, methodId: a.method || null }
      : resolveStatusTarget(plan, await loadConventions(repoRoot), a.component, a.method);
    const saved = await updatePlan(repoRoot, a.slug, (current) =>
      setStatus(current, { ...target, status: a.status, note: a.note, by: 'agent', at: new Date() }));
    return json({
      slug: a.slug, componentId: target.componentId, methodId: target.methodId ?? null, status: a.status,
      counts: statusCounts(saved.plan),
    });
  });
}
