import type { Profile } from '../profiles/schema.js';
import { isIdentifier, type Plan } from './schema.js';

/**
 * The names in `plan` that are not valid identifiers in the profile's language, checking the same names the
 * edit operations check. Empty when the plan is valid.
 */
export function checkPlanIdentifiers(plan: Plan, profile: Profile): string[] {
  const problems: string[] = [];
  const check = (what: string, name: string) => {
    if (!isIdentifier(name, profile)) problems.push(`${what} "${name}" is not a valid identifier in ${profile.displayName}`);
  };
  check('slice name', plan.slice);
  for (const c of plan.components) {
    if (c.origin === 'new') check('component name', c.name);
    for (const m of c.methods) {
      check('method name', m.name);
      for (const p of m.params) check('parameter name', p.name);
    }
    for (const p of c.properties) check('property name', p.name);
  }
  return problems;
}
