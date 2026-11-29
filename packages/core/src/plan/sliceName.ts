import type { ArchitectureMap } from '../map/buildMap.js';
import { PlanEditError } from './errors.js';
import type { Profile } from '../profiles/schema.js';
import { CSHARP_PROFILE } from '../profiles/schema.js';
import { isIdentifier, sliceSlug, type Plan } from './schema.js';

/**
 * Throws unless `slice` can name a new plan: a valid identifier whose slug (its file name) clashes with no
 * map row and no other plan.
 */
export function assertSliceNameAvailable(
  slice: string, map: ArchitectureMap, otherPlans: Plan[], profile: Profile = CSHARP_PROFILE,
): void {
  if (!isIdentifier(slice, profile) || !/[A-Za-z0-9]/.test(slice)) {
    throw new PlanEditError(`"${slice}" is not a valid slice name; use letters, digits and underscores, not starting with a digit.`);
  }
  const slug = sliceSlug(slice);
  const row = map.rows.find((r) => sliceSlug(r.name) === slug);
  if (row) {
    throw new PlanEditError(row.name === slice
      ? `A slice named "${slice}" already exists in the map.`
      : `"${slice}" is too close to the slice "${row.name}" in the map (both become "${slug}").`);
  }
  const plan = otherPlans.find((p) => sliceSlug(p.slice) === slug);
  if (plan) {
    throw new PlanEditError(plan.slice === slice
      ? `A plan for "${slice}" already exists.`
      : `"${slice}" is too close to the plan "${plan.slice}" (both are saved as ${slug}.json).`);
  }
}
