import { CSHARP_PROFILE, type Profile } from './profiles/schema.js';

/** Strip the profile's interface prefix/suffix (e.g. the `I` of `I{Name}`) from an interface name. */
function stripInterfaceAffixes(name: string, template: string | null): string {
  const m = template === null ? null : /^(.*)\{Name\}(.*)$/.exec(template);
  if (!m) return name;
  const [, prefix = '', suffix = ''] = m;
  let out = name;
  if (prefix && out.startsWith(prefix) && /[A-Z]/.test(out.charAt(prefix.length))) out = out.slice(prefix.length);
  if (suffix && out.endsWith(suffix)) out = out.slice(0, out.length - suffix.length);
  return out;
}

/** The words of a name, by the profile's word style. */
export function splitWords(name: string, profile: Profile = CSHARP_PROFILE): string[] {
  if (profile.naming.wordStyle === 'snake') return name.split('_').filter(Boolean);
  return name.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z0-9]+/g) ?? [];
}

/** Split a type name into stem + last-word suffix, by the profile's word style. */
export function splitSuffix(
  typeName: string,
  isInterface: boolean,
  profile: Profile = CSHARP_PROFILE,
): { stem: string; suffix: string } | null {
  if (typeName.includes('`')) return null;
  const name = isInterface ? stripInterfaceAffixes(typeName, profile.templates.interface) : typeName;
  if (profile.naming.wordStyle === 'snake') {
    const words = name.split('_').filter(Boolean);
    if (words.length < 2) return null;
    const suffix = words[words.length - 1]!;
    return { stem: words.slice(0, -1).join('_'), suffix };
  }
  const words = splitWords(name, profile);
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
