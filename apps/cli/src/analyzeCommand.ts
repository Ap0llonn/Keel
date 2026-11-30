import { resolve } from 'node:path';
import { inferConventions, mergeConventions, resolveProfile, type Conventions, type FactsDocument } from '@keel/core';
import { migrateLegacyFolder, readConventions, readProfileLayers, runDotnetAnalyzer, writeConventions } from '@keel/adapters';
import { resolveSolution } from './resolveSolution.js';

export interface AnalyzeResult {
  conventions: Conventions;
  writtenPath: string;
  diagnostics: string[];
  facts: FactsDocument;
}

export async function analyze(repoRoot: string, opts: { solution?: string; now?: Date }): Promise<AnalyzeResult> {
  const root = resolve(repoRoot);
  await migrateLegacyFolder(root);
  const solutionPath = await resolveSolution(root, opts.solution);
  const previous = await readConventions(root); // fail fast on a broken file, before the slow analysis
  const facts = await runDotnetAnalyzer({ solutionPath, repoRoot: root });
  const resolved = resolveProfile(facts.language, await readProfileLayers(root, facts.language));
  const fresh = inferConventions(facts, opts.now ?? new Date(), resolved);
  const conventions = mergeConventions(previous, fresh);
  const writtenPath = await writeConventions(root, conventions);
  return { conventions, writtenPath, diagnostics: facts.diagnostics, facts };
}
