import type { ArchitectureMap } from '../map/buildMap.js';
import { PlanEditError } from './errors.js';
import { isIdentifier, type Plan } from './schema.js';

/** Throws unless `slice` can name a new plan: a valid identifier, not clashing with a map row or another plan. */
export function assertSliceNameAvailable(slice: string, map: ArchitectureMap, otherPlans: Plan[]): void {
  if (!isIdentifier(slice) || !/[A-Za-z0-9]/.test(slice)) {
    throw new PlanEditError(`"${slice}" is not a valid slice name; use letters, digits and underscores, not starting with a digit.`);
  }
  const lower = slice.toLowerCase();
  if (map.rows.some((r) => r.name.toLowerCase() === lower)) {
    throw new PlanEditError(`A slice named "${slice}" already exists in the map.`);
  }
  if (otherPlans.some((p) => p.slice.toLowerCase() === lower)) {
    throw new PlanEditError(`A plan for "${slice}" already exists.`);
  }
}
