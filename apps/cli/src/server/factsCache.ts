import { stat } from 'node:fs/promises';
import { factsPath, readFacts } from '@keel/adapters';
import type { FactsDocument } from '@keel/core';

export type FactsSource = () => Promise<FactsDocument | null>;

/**
 * The cached analyzer facts, parsed once and re-read only when `.keel/facts.json` changes (by mtime and size),
 * which covers a finished analysis and hand edits alike.
 */
export function cachedFacts(repoRoot: string): FactsSource {
  let cached: { mtimeMs: number; size: number; facts: FactsDocument } | null = null;
  return async () => {
    let s;
    try {
      s = await stat(factsPath(repoRoot));
    } catch {
      cached = null;
      return null;
    }
    if (cached && cached.mtimeMs === s.mtimeMs && cached.size === s.size) return cached.facts;
    // Stat before reading: a write in between leaves a newer mtime, so the next call reads again.
    const facts = await readFacts(repoRoot);
    cached = facts ? { mtimeMs: s.mtimeMs, size: s.size, facts } : null;
    return facts;
  };
}
