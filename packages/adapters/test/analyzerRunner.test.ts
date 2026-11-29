import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DotnetNotFoundError, runDotnetAnalyzer } from '../src/index.js';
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
