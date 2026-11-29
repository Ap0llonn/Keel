export function pluralize(word: string): string {
  if (/[^aeiou]y$/i.test(word)) return `${word.slice(0, -1)}ies`;
  if (/(s|x|z|ch|sh)$/i.test(word)) return `${word}es`;
  return `${word}s`;
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Replaces the plural, then the singular, of `from` with those of `to`, only where the stem starts an
 * identifier and is followed by an uppercase letter, a non-identifier character or the end.
 */
export function substituteStem(text: string, from: string, to: string): string {
  if (!from) return text;
  const re = new RegExp(
    `(?<![A-Za-z0-9_])(${escapeRegExp(pluralize(from))}|${escapeRegExp(from)})(?![a-z0-9_])`, 'g',
  );
  return text.replace(re, (match) => (match === from ? to : pluralize(to)));
}

/** Fills a `{Name}` / `{Names}` pattern with a stem. */
export function applyPattern(pattern: string, stem: string): string {
  return pattern.replace('{Names}', pluralize(stem)).replace('{Name}', stem);
}
