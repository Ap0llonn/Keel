import type { Conventions } from '../conventions/schema.js';
import { CSHARP_PROFILE, ProfileSchema, type Profile } from './schema.js';

/** The profile a conventions file was inferred with; older or damaged files read as C#. */
export function profileOf(conventions: Pick<Conventions, 'profile'>): Profile {
  const value = conventions.profile?.value;
  if (value === undefined || value === null) return CSHARP_PROFILE;
  const parsed = ProfileSchema.safeParse(value);
  return parsed.success ? parsed.data : CSHARP_PROFILE;
}
