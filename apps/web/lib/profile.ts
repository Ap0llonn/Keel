import type { Conventions } from '@slice-planner/core';

/** Why planning is unavailable for lack of a language profile, or null when it is available. */
export function planningBlockedReason(conventions: Conventions | null): string | null {
  const profile = conventions?.profile;
  if (!profile || profile.value) return null;
  return profile.warnings.find((w) => w.startsWith('No profile for')) ?? 'No language profile for this repo';
}
