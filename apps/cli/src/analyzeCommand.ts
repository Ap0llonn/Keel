import { resolve } from 'node:path';
import { inferConventions, mergeConventions, type Conventions } from '@slice-planner/core';
import { readConventions, runDotnetAnalyzer, writeConventions } from '@slice-planner/adapters';
import { resolveSolution } from './resolveSolution.js';

export interface AnalyzeResult {
  conventions: Conventions;
  writtenPath: string;
  diagnostics: string[];
}

export async function analyze(repoRoot: string, opts: { solution?: string; now?: Date }): Promise<AnalyzeResult> {
  const root = resolve(repoRoot);
  const solutionPath = await resolveSolution(root, opts.solution);
  const facts = await runDotnetAnalyzer({ solutionPath, repoRoot: root });
  const fresh = inferConventions(facts, opts.now ?? new Date());
  const conventions = mergeConventions(await readConventions(root), fresh);
  const writtenPath = await writeConventions(root, conventions);
  return { conventions, writtenPath, diagnostics: facts.diagnostics };
}
