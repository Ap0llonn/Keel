import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Conventions } from '@slice-planner/core';

export const conventionsPath = (repoRoot: string) => join(repoRoot, '.planner', 'conventions.json');

export class ConventionsFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConventionsFileError';
  }
}

/** Reads the saved conventions; null when absent. Throws a readable error naming the file if it is broken. */
export async function readConventions(repoRoot: string): Promise<Conventions | null> {
  const path = conventionsPath(repoRoot);
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    throw new ConventionsFileError(`${path} is not valid JSON: ${(e as Error).message}`);
  }
  const c = json as Partial<Conventions> | null;
  const problem =
    typeof c !== 'object' || c === null ? 'must be an object'
    : !Array.isArray(c.components) ? 'components must be an array'
    : !Array.isArray(c.layers) ? 'layers must be an array'
    : c.components.some((x) => typeof x?.kind !== 'string' || typeof x?.source !== 'string')
      ? 'components[].kind and components[].source must be strings'
      : null;
  if (problem) throw new ConventionsFileError(`${path}: ${problem}`);
  return c as Conventions;
}

export async function writeConventions(repoRoot: string, c: Conventions): Promise<string> {
  const path = conventionsPath(repoRoot);
  await mkdir(join(repoRoot, '.planner'), { recursive: true });
  const tmp = `${path}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(tmp, `${JSON.stringify(c, null, 2)}\n`, 'utf8');
  await rename(tmp, path);
  return path;
}
