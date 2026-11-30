export const ROLE_LABEL: Record<string, string> = {
  entry: 'Entry',
  orchestration: 'Orchestration',
  'data-access': 'Data access',
  model: 'Model',
  other: 'Other',
};

/** CSS variable holding each role's accent color. */
export const roleVar = (role: string | null | undefined) => `var(--role-${role ?? 'other'})`;

export const COLUMN_LABEL: Record<'entry' | 'logic' | 'data', string> = { entry: 'Entry', logic: 'Logic', data: 'Data' };
