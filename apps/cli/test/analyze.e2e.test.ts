import { cp, mkdir, mkdtemp, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Conventions } from '@keel/core';
import { analyze, type AnalyzeResult } from '../src/analyzeCommand.js';
import { printSummary } from '../src/printSummary.js';
import { hasDotnet } from './hasDotnet.js';

const source = fileURLToPath(new URL('../../../fixtures/dotnet/CleanApi', import.meta.url));
const skipDirs = new Set(['bin', 'obj', '.keel']);

async function snapshot(root: string, dir = root, out = new Map<string, number>()) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (skipDirs.has(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) await snapshot(root, p, out);
    else out.set(relative(root, p), (await stat(p)).mtimeMs);
  }
  return out;
}

describe.skipIf(!hasDotnet)('keel analyze (CleanApi)', () => {
  let repo: string;
  let before: Map<string, number>;
  let result: AnalyzeResult;

  beforeAll(async () => {
    repo = join(await mkdtemp(join(tmpdir(), 'sp-e2e-')), 'CleanApi');
    await cp(source, repo, { recursive: true, filter: (s) => !skipDirs.has(s.split('/').pop()!) });
    before = await snapshot(repo);
    result = await analyze(repo, { now: new Date('2026-11-29T12:00:00Z') });
  }, 180_000);

  const comp = (c: Conventions, k: string) => c.components.find((x) => x.kind === k)!;

  it('infers the layers', () => {
    expect(result.conventions.layers.map((l) => [l.kind, l.role, l.depth])).toEqual([
      ['Controller', 'entry', 0],
      ['Supervisor', 'orchestration', 1],
      ['Service', 'orchestration', 2],
      ['Repository', 'data-access', 3],
      ['Rule', 'orchestration', 3],
      ['Dto', 'model', 4],
      ['Model', 'model', 4],
    ]);
  });

  it('infers the slice template', () => {
    expect(result.conventions.sliceTemplate?.steps).toEqual([
      { kind: 'Controller', paired: false },
      { kind: 'Supervisor', paired: true },
      { kind: 'Repository', paired: true },
      { kind: 'Dto', paired: false },
    ]);
  });

  it('infers registration and base type conventions', () => {
    expect(comp(result.conventions, 'Supervisor').registration?.callPattern).toBe('AddScoped<I{Name}Supervisor, {Name}Supervisor>()');
    expect(comp(result.conventions, 'Repository').shape.baseType).toBe('CleanApi.Infrastructure.Repositories.Repository`1');
  });

  it('writes only .keel/conventions.json', async () => {
    expect(result.writtenPath).toBe(join(repo, '.keel', 'conventions.json'));
    expect(await snapshot(repo)).toEqual(before);
  });

  it('prints a summary with the template chain', () => {
    const text = printSummary(result);
    expect(text).toContain('Controller → Supervisor (I+impl) → Repository (I+impl) → Dto');
    expect(text).toContain(`Wrote ${result.writtenPath}`);
  });

  it('keeps user edits on re-run', async () => {
    const saved = JSON.parse(await readFile(result.writtenPath, 'utf8')) as Conventions;
    const sup = comp(saved, 'Supervisor');
    sup.source = 'user-edited';
    sup.naming.classPattern = '{Name}Orchestrator';
    await writeFile(result.writtenPath, JSON.stringify(saved));
    const again = await analyze(repo, {});
    expect(comp(again.conventions, 'Supervisor').naming.classPattern).toBe('{Name}Orchestrator');
  }, 180_000);
});

describe.skipIf(!hasDotnet)('keel analyze with a repo profile', () => {
  async function analyzeWithProfile(profile: unknown) {
    const repo = join(await mkdtemp(join(tmpdir(), 'sp-e2e-')), 'CleanApi');
    await cp(source, repo, { recursive: true, filter: (s) => !skipDirs.has(s.split('/').pop()!) });
    await mkdir(join(repo, '.keel', 'profiles'), { recursive: true });
    await writeFile(join(repo, '.keel', 'profiles', 'csharp.json'), JSON.stringify(profile));
    return analyze(repo, { now: new Date('2026-11-29T12:00:00Z') });
  }

  it('applies the repo profile to the conventions', async () => {
    const r = await analyzeWithProfile({ templates: { file: '{Name}.cs.txt' } });
    expect(r.conventions.components.length).toBeGreaterThan(0);
    for (const c of r.conventions.components) expect(c.naming.filePattern.endsWith('.cs.txt')).toBe(true);
    expect(r.conventions.profile.sources).toEqual(['.keel/profiles/csharp.json']);
  }, 180_000);

  it('survives a broken profile with a warning', async () => {
    const r = await analyzeWithProfile({ templates: { fiel: 1 } });
    for (const c of r.conventions.components) expect(c.naming.filePattern.endsWith('.cs')).toBe(true);
    expect(r.conventions.profile.warnings).toHaveLength(1);
    expect(r.conventions.profile.warnings[0]).toContain('.keel/profiles/csharp.json');
  }, 180_000);
});

describe('printSummary', () => {
  it('lists diagnostics as warnings', () => {
    const text = printSummary({
      conventions: { schemaVersion: 1, generatedAt: '', solutionPath: 'A.sln', layers: [], components: [], sliceTemplate: null },
      writtenPath: '/r/.keel/conventions.json',
      diagnostics: ['Failure: project X could not be loaded'],
    });
    expect(text).toContain('Warnings:\n  Failure: project X could not be loaded');
    expect(text).toContain('Slice template: (none detected)');
  });
});
