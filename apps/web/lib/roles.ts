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

export type ColumnOverride = { kind: 'none' } | { kind: 'id' } | { kind: 'name'; key: string };

/**
 * Which `conventions.columns` key set a node's column: its type id (the inspector can reset it) or a
 * type name written by hand (only editing conventions.json clears it). A map without the key is
 * treated as set by id.
 */
export function columnOverride(node: { id: string; columnOverridden: boolean; columnOverrideKey?: string }): ColumnOverride {
  if (!node.columnOverridden) return { kind: 'none' };
  const key = node.columnOverrideKey;
  return key === undefined || key === node.id ? { kind: 'id' } : { kind: 'name', key };
}
