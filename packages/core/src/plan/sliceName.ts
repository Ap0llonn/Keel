import { OTHER_ROW, type ArchitectureMap } from '../map/buildMap.js';
import { normalizeStem } from '../naming.js';
import { SHARED_ROW } from '../styles/rows.js';
import { PlanEditError } from './errors.js';
import type { Profile } from '../profiles/schema.js';
import { CSHARP_PROFILE } from '../profiles/schema.js';
import { isIdentifier, sliceSlug, type Plan } from './schema.js';

/**
 * Throws unless `slice` can name a new plan: a valid identifier whose slug (its file name) clashes with no
 * map row and no other plan, and that would not land in the Shared or Other row.
 */
export function assertSliceNameAvailable(
  slice: string, map: ArchitectureMap, otherPlans: Plan[], profile: Profile = CSHARP_PROFILE,
): void {
  if (!isIdentifier(slice, profile) || !/[A-Za-z0-9]/.test(slice)) {
    throw new PlanEditError(`"${slice}" is not a valid slice name in ${profile.displayName}.`);
  }
  const slug = sliceSlug(slice);
  if (!/^[a-z0-9-]+$/.test(slug)) {
    throw new PlanEditError(`"${slice}" can't be used as a slice name: its file name would be "${slug}.json"; use letters and digits.`);
  }
  const reserved = [SHARED_ROW, OTHER_ROW].find((r) => normalizeStem(r) === normalizeStem(slice));
  if (reserved) throw new PlanEditError(`"${slice}" is reserved for ${reserved} types`);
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
