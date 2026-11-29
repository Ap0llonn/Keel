import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isLanguageId, type ProfileLayer } from '@slice-planner/core';

export const profilePath = (repoRoot: string, language: string) =>
  join(repoRoot, '.planner', 'profiles', `${language}.json`);

/**
 * Reads the repo's profile override for a language as profile layers.
 * Missing file → no layers. A bad file never throws: it becomes a layer carrying an error,
 * so analysis can continue and report it as a warning.
 */
export async function readProfileLayers(repoRoot: string, language: string): Promise<ProfileLayer[]> {
  const relPath = `.planner/profiles/${language}.json`;
  if (!isLanguageId(language)) return [{ path: relPath, error: `invalid language id "${language}"` }];
  let text: string;
  try {
    text = await readFile(profilePath(repoRoot, language), 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    return [{ path: relPath, error: `${relPath} could not be read: ${(e as Error).message}` }];
  }
  try {
    return [{ path: relPath, json: JSON.parse(text) as unknown }];
  } catch (e) {
    return [{ path: relPath, error: `${relPath} is not valid JSON: ${(e as Error).message}` }];
  }
}
