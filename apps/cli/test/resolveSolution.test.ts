import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { resolveSolution, SolutionResolutionError } from '../src/resolveSolution.js';

const fixtures = fileURLToPath(new URL('../../../fixtures/dotnet/', import.meta.url));

describe('resolveSolution', () => {
  it('finds the single solution', async () => {
    expect(await resolveSolution(join(fixtures, 'CleanApi'))).toMatch(/CleanApi\.sln$/);
  });

  it('lists every candidate when there are several', async () => {
    const run = resolveSolution(join(fixtures, 'TwoSolutions'));
    await expect(run).rejects.toBeInstanceOf(SolutionResolutionError);
    await expect(run).rejects.toThrow(/A\.sln[\s\S]*B\.sln[\s\S]*--solution/);
  });

  it('honours an explicit solution and rejects a missing one', async () => {
    const dir = join(fixtures, 'TwoSolutions');
    expect(await resolveSolution(dir, join(dir, 'B.sln'))).toBe(join(dir, 'B.sln'));
    await expect(resolveSolution(dir, join(dir, 'nope.sln'))).rejects.toThrow(/^Solution not found: /);
  });

  it('falls back to a single .csproj', async () => {
    const dir = join(fixtures, 'CleanApi', 'src', 'CleanApi.Domain');
    expect(await resolveSolution(dir)).toMatch(/CleanApi\.Domain\.csproj$/);
  });

  it('fails clearly when nothing is found', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sp-empty-'));
    await expect(resolveSolution(dir)).rejects.toThrow(`No .NET solution or project found in ${dir}`);
  });
});

describe('resolveSolution with several projects', () => {
  it('lists the projects instead of claiming none exist', async () => {
    const { mkdir, writeFile } = await import('node:fs/promises');
    const dir = await mkdtemp(join(tmpdir(), 'sp-two-'));
    for (const p of ['Api', 'Api.Tests']) {
      await mkdir(join(dir, p));
      await writeFile(join(dir, p, `${p}.csproj`), '<Project />');
    }
    const message = await resolveSolution(dir).then(() => "", (e: Error) => e.message);
    expect(message).toMatch(/^Several projects found:/);
    expect(message).toContain("Api.csproj");
    expect(message).toContain("Api.Tests.csproj");
    expect(message).toContain("--solution");
  });
});
