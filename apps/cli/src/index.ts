#!/usr/bin/env node
import { Command } from 'commander';
import { resolve } from 'node:path';
import { analyze } from './analyzeCommand.js';
import { runMcp } from './mcp/server.js';
import { profileShow } from './profileCommand.js';
import { printSummary } from './printSummary.js';
import { serve } from './serveCommand.js';

const program = new Command()
  .name('slice-planner')
  .description('Map a codebase architecture and plan new slices inside it');

program
  .command('serve', { isDefault: true })
  .description('Start the local web app (default)')
  .argument('[repoPath]', 'repository root', '.')
  .option('--port <n>', 'port to listen on', '4400')
  .option('--no-open', 'do not open the browser')
  .option('--solution <path>', 'solution or project to analyze')
  .action(async (repoPath: string, opts: { port: string; open: boolean; solution?: string }) => {
    try {
      const { url } = await serve({ repoRoot: repoPath, port: Number(opts.port), open: opts.open, solution: opts.solution });
      console.log(`Slice Planner running at ${url}`);
      console.log('Press Ctrl+C to stop.');
    } catch (e) {
      console.error(e instanceof Error ? e.message : String(e));
      process.exitCode = 1;
    }
  });

program
  .command('analyze')
  .description('Analyze a .NET solution and write .planner/conventions.json (no UI)')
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

program
  .command('mcp')
  .description('Run the MCP server over stdio so an AI agent can read plans and report progress')
  .argument('[repoPath]', 'repository root', '.')
  .action(async (repoPath: string) => {
    try {
      await runMcp(resolve(repoPath));
    } catch (e) {
      // stdout carries the protocol: errors go to stderr only.
      console.error(e instanceof Error ? e.message : String(e));
      process.exitCode = 1;
    }
  });

program
  .command('profile')
  .description('Inspect language profiles')
  .command('show')
  .description('Print the resolved profile for a language and where it came from')
  .argument('[repoPath]', 'repository root', '.')
  .option('--language <id>', 'language id (default: from conventions.json, else csharp)')
  .action(async (repoPath: string, opts: { language?: string }) => {
    try {
      const { text, ok } = await profileShow(repoPath, opts.language);
      console.log(text);
      if (!ok) process.exitCode = 1;
    } catch (e) {
      console.error(e instanceof Error ? e.message : String(e));
      process.exitCode = 1;
    }
  });

await program.parseAsync();
