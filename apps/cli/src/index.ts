#!/usr/bin/env node
import { Command } from 'commander';
import { analyze } from './analyzeCommand.js';
import { printSummary } from './printSummary.js';

const program = new Command()
  .name('slice-planner')
  .description('Map a codebase architecture and plan new slices inside it');

program
  .command('analyze')
  .description('Analyze a .NET solution and write .planner/conventions.json')
  .argument('[repoPath]', 'repository root', '.')
  .option('--solution <path>', 'solution or project to analyze')
  .option('--json', 'print the conventions JSON instead of a summary')
  .action(async (repoPath: string, opts: { solution?: string; json?: boolean }) => {
    try {
      const result = await analyze(repoPath, { solution: opts.solution });
      console.log(opts.json ? JSON.stringify(result.conventions, null, 2) : printSummary(result));
    } catch (e) {
      console.error(e instanceof Error ? e.message : String(e));
      process.exitCode = 1;
    }
  });

await program.parseAsync();
