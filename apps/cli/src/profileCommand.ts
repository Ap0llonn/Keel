import { readConventions, readProfileLayers } from '@slice-planner/adapters';
import { builtinProfile, resolveProfile } from '@slice-planner/core';

/** Shows the profile a language resolves to (built-in plus the repo's `.planner/profiles/<language>.json`). */
export async function profileShow(repoRoot: string, language?: string): Promise<{ text: string; ok: boolean }> {
  const lang = language ?? (await readConventions(repoRoot))?.language ?? 'csharp';
  const resolved = resolveProfile(lang, await readProfileLayers(repoRoot, lang));
  if (!resolved.value) return { ok: false, text: resolved.warnings.join('\n') };
  const sources = [...(builtinProfile(lang) ? ['built-in'] : []), ...resolved.sources];
  const lines = [JSON.stringify(resolved.value, null, 2), '', `Sources: ${sources.join(', ')}`];
  if (resolved.warnings.length) lines.push('', ...resolved.warnings.map((w) => `Warning: ${w}`));
  return { ok: true, text: lines.join('\n') };
}
