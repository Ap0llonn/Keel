import { buildArchitectureMap, type ArchitectureMap } from '@slice-planner/core';
import { readConventions, readFacts, writeFacts, writeMap } from '@slice-planner/adapters';
import { analyze } from './analyzeCommand.js';

/** Full pipeline used by the web app: analyze → conventions → architecture map → .planner/map.json. */
export async function runAnalysis(repoRoot: string, opts: { solution?: string }): Promise<ArchitectureMap> {
  const result = await analyze(repoRoot, opts);
  await writeFacts(repoRoot, result.facts);
  const map = buildArchitectureMap(result.facts, result.conventions);
  await writeMap(repoRoot, map);
  return map;
}

/** Rebuilds the map from the cached facts and the conventions; null when either is missing. */
export async function rebuildMap(repoRoot: string): Promise<ArchitectureMap | null> {
  const [facts, conventions] = await Promise.all([readFacts(repoRoot), readConventions(repoRoot)]);
  if (!facts || !conventions) return null;
  const map = buildArchitectureMap(facts, conventions);
  await writeMap(repoRoot, map);
  return map;
}
