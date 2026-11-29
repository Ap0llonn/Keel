/** Split a PascalCase type name into stem + last-word suffix. */
export function splitSuffix(
  typeName: string,
  isInterface: boolean,
): { stem: string; suffix: string } | null {
  if (typeName.includes('`')) return null;
  let name = typeName;
  if (isInterface && /^I[A-Z]/.test(name)) name = name.slice(1);
  const words = name.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z0-9]+/g) ?? [];
  if (words.length < 2) return null;
  const suffix = words[words.length - 1]!;
  return { stem: name.slice(0, name.length - suffix.length), suffix };
}

/** Singular, lowercase form used to match stems across kinds. */
export function normalizeStem(stem: string): string {
  const s = stem.toLowerCase();
  if (s.endsWith('ies')) return `${s.slice(0, -3)}y`;
  if (s.endsWith('s') && !s.endsWith('ss')) return s.slice(0, -1);
  return s;
}

export function isPluralStem(stem: string): boolean {
  return normalizeStem(stem) !== stem.toLowerCase();
}
