import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ArchitectureMap } from '@slice-planner/core';

export const mapPath = (repoRoot: string) => join(repoRoot, '.planner', 'map.json');

/** Cached map; null when missing, unreadable or from another schema version (a fresh analysis replaces it). */
export async function readMap(repoRoot: string): Promise<ArchitectureMap | null> {
  try {
    const json = JSON.parse(await readFile(mapPath(repoRoot), 'utf8')) as Partial<ArchitectureMap>;
    return json?.schemaVersion === 1 && Array.isArray(json.nodes) ? (json as ArchitectureMap) : null;
  } catch {
    return null;
  }
}

export async function writeMap(repoRoot: string, map: ArchitectureMap): Promise<string> {
  const path = mapPath(repoRoot);
  await mkdir(join(repoRoot, '.planner'), { recursive: true });
  await writeFile(path, `${JSON.stringify(map, null, 2)}\n`, 'utf8');
  return path;
}
