import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AnalyzerFailedError, DotnetNotFoundError, runDotnetAnalyzer } from '../src/index.js';
import { hasDotnet } from './hasDotnet.js';

const fixture = fileURLToPath(new URL('../../../fixtures/dotnet/CleanApi/', import.meta.url));

describe('runDotnetAnalyzer', () => {
  it('reports a missing .NET SDK clearly', async () => {
    const run = runDotnetAnalyzer({ solutionPath: 'x.sln', repoRoot: '.', dotnetCommand: 'definitely-not-dotnet-xyz' });
    await expect(run).rejects.toBeInstanceOf(DotnetNotFoundError);
    await expect(run).rejects.toThrow('The .NET SDK (8.0 or newer) is required: https://dot.net');
  });

  it.skipIf(!hasDotnet)('analyzes the CleanApi fixture', async () => {
    const facts = await runDotnetAnalyzer({ solutionPath: `${fixture}CleanApi.sln`, repoRoot: fixture });
    expect(facts.types.length).toBeGreaterThan(0);
    expect(facts.registrations).toHaveLength(4);
    expect(facts.solutionPath).toBe('CleanApi.sln');
  }, 120_000);
});

describe('runDotnetAnalyzer environment', () => {
  it.skipIf(!hasDotnet)('ignores a global.json pin in the analyzed repo', async () => {
    const { cp, mkdtemp, writeFile } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const repo = join(await mkdtemp(join(tmpdir(), 'sp-pin-')), 'CleanApi');
    await cp(fixture, repo, { recursive: true });
    await writeFile(join(repo, 'global.json'), '{ "sdk": { "version": "1.0.100" } }');
    const previous = process.cwd();
    process.chdir(repo); // users run slice-planner from inside their repo
    try {
      const error = await runDotnetAnalyzer({ solutionPath: join(repo, "CleanApi.sln"), repoRoot: repo }).then(
        () => null,
        (e: unknown) => e,
      );
      expect(error).not.toBeInstanceOf(DotnetNotFoundError);
    } finally {
      process.chdir(previous);
    }
  }, 120_000);

  it.skipIf(!hasDotnet)('includes build errors in AnalyzerFailedError', async () => {
    const { mkdtemp, writeFile } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const proj = await mkdtemp(join(tmpdir(), 'sp-broken-'));
    await writeFile(join(proj, 'Broken.csproj'),
      '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework></PropertyGroup></Project>');
    await writeFile(join(proj, 'Program.cs'), 'this is not C#');
    const run = runDotnetAnalyzer({ solutionPath: 'x.sln', repoRoot: '.', analyzerProject: proj });
    await expect(run).rejects.toBeInstanceOf(AnalyzerFailedError);
    await expect(run).rejects.toThrow(/error CS/);
  }, 120_000);
});

describe('runDotnetAnalyzer timeout', () => {
  it('fails with a clear message when the analyzer hangs', async () => {
    const { chmod, mkdtemp, writeFile } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = await mkdtemp(join(tmpdir(), 'sp-hang-'));
    const fake = join(dir, 'fake-dotnet');
    await writeFile(fake, '#!/bin/sh\nif [ "$1" = "--version" ]; then echo 10.0.100; exit 0; fi\nsleep 30\n');
    await chmod(fake, 0o755);
    const run = runDotnetAnalyzer({ solutionPath: 'x.sln', repoRoot: dir, dotnetCommand: fake, timeoutMs: 500 });
    await expect(run).rejects.toThrow(/timed out after/);
  }, 10_000);
});
