import { describe, expect, it } from 'vitest';
import type { Conventions } from '@slice-planner/core';
import { planningBlockedReason } from '../lib/profile';

const conv: Conventions = {
  schemaVersion: 1, generatedAt: '', solutionPath: '', layers: [], components: [], sliceTemplate: null,
};
const warning = 'No profile for "kotlin": add .planner/profiles/kotlin.json';

describe('planningBlockedReason', () => {
  it('is null without conventions', () => {
    expect(planningBlockedReason(null)).toBeNull();
  });
  it('is null when the profile is missing or has a value', () => {
    expect(planningBlockedReason(conv)).toBeNull();
    const value = { language: 'csharp' } as never;
    expect(planningBlockedReason({ ...conv, profile: { value, sources: [], warnings: [] } })).toBeNull();
  });
  it('returns the no-profile warning when the profile value is null', () => {
    expect(planningBlockedReason({
      ...conv, profile: { value: null, sources: [], warnings: ['Other', warning] },
    })).toBe(warning);
  });
  it('falls back to a generic reason when no warning matches', () => {
    expect(planningBlockedReason({
      ...conv, profile: { value: null, sources: [], warnings: [] },
    })).toBe('No language profile for this repo');
  });
});
