import { buildArchitectureMap, type ArchitectureMap } from '@slice-planner/core';
import { writeMap } from '@slice-planner/adapters';
import { analyze } from './analyzeCommand.js';

/** Full pipeline used by the web app: analyze → conventions → architecture map → .planner/map.json. */
export async function runAnalysis(repoRoot: string, opts: { solution?: string }): Promise<ArchitectureMap> {
  const result = await analyze(repoRoot, opts);
  const map = buildArchitectureMap(result.facts, result.conventions);
  await writeMap(repoRoot, map);
  return map;
}
