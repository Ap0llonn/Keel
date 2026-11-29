import type { Conventions } from '../conventions/schema.js';
import { CSHARP_PROFILE, type Profile } from './schema.js';

/** The profile a conventions file was inferred with; older files without one read as C#. */
export function profileOf(conventions: Pick<Conventions, 'profile'>): Profile {
  return conventions.profile?.value ?? CSHARP_PROFILE;
}
