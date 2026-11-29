import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Conventions } from '@slice-planner/core';

export const conventionsPath = (repoRoot: string) => join(repoRoot, '.planner', 'conventions.json');

export async function readConventions(repoRoot: string): Promise<Conventions | null> {
  try {
    return JSON.parse(await readFile(conventionsPath(repoRoot), 'utf8')) as Conventions;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
}

export async function writeConventions(repoRoot: string, c: Conventions): Promise<string> {
  const path = conventionsPath(repoRoot);
  await mkdir(join(repoRoot, '.planner'), { recursive: true });
  await writeFile(path, `${JSON.stringify(c, null, 2)}\n`, 'utf8');
  return path;
}
