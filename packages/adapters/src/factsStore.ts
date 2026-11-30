import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseFacts, type FactsDocument } from '@slice-planner/core';
import { ensurePlannerGitignore } from './mapStore.js';

export const factsPath = (repoRoot: string) => join(repoRoot, '.planner', 'facts.json');

/** Cached analyzer facts; null when missing, unreadable or invalid (a fresh analysis replaces it). */
export async function readFacts(repoRoot: string): Promise<FactsDocument | null> {
  try {
    return parseFacts(JSON.parse(await readFile(factsPath(repoRoot), 'utf8')));
  } catch {
    return null;
  }
}

export async function writeFacts(repoRoot: string, facts: FactsDocument): Promise<string> {
  const path = factsPath(repoRoot);
  await mkdir(join(repoRoot, '.planner'), { recursive: true });
  await ensurePlannerGitignore(repoRoot, ['facts.json']);
  const tmp = `${path}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(tmp, `${JSON.stringify(facts, null, 2)}\n`, 'utf8');
  await rename(tmp, path);
  return path;
}
