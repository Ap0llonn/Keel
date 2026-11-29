import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArchitectureMap, type ArchitectureMap } from '@slice-planner/core';

export const mapPath = (repoRoot: string) => join(repoRoot, '.planner', 'map.json');

/** Cached map; null when missing, unreadable or from another schema version (a fresh analysis replaces it). */
export async function readMap(repoRoot: string): Promise<ArchitectureMap | null> {
  try {
    return parseArchitectureMap(JSON.parse(await readFile(mapPath(repoRoot), 'utf8')));
  } catch {
    return null;
  }
}

export async function writeMap(repoRoot: string, map: ArchitectureMap): Promise<string> {
  const path = mapPath(repoRoot);
  await mkdir(join(repoRoot, '.planner'), { recursive: true });
  await ensureGitignore(repoRoot);
  await writeFile(path, `${JSON.stringify(map, null, 2)}\n`, 'utf8');
  return path;
}

/** map.json is a cache: keep it out of the user's git history (conventions.json stays tracked). */
async function ensureGitignore(repoRoot: string) {
  const path = join(repoRoot, '.planner', '.gitignore');
  let current = '';
  try {
    current = await readFile(path, 'utf8');
  } catch {
    // absent
  }
  if (!current.split('\n').includes('map.json')) {
    await writeFile(path, `${current}${current && !current.endsWith('\n') ? '\n' : ''}map.json\n`, 'utf8');
  }
}
