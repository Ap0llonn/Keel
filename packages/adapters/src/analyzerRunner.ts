import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFacts, type FactsDocument } from '@slice-planner/core';

export class DotnetNotFoundError extends Error {
  constructor() {
    super('The .NET SDK (8.0 or newer) is required: https://dot.net');
    this.name = 'DotnetNotFoundError';
  }
}

export class AnalyzerFailedError extends Error {
  constructor(
    public readonly exitCode: number,
    public readonly stderr: string,
  ) {
    super(`The .NET analyzer failed (exit ${exitCode}):\n${stderr.trim()}`);
    this.name = 'AnalyzerFailedError';
  }
}

export interface RunAnalyzerOptions {
  solutionPath: string;
  repoRoot: string;
  analyzerProject?: string;
  dotnetCommand?: string;
}

/** Monorepo-relative default; same depth from src/ and dist/. */
const defaultAnalyzerProject = fileURLToPath(
  new URL('../../../analyzers/dotnet/SlicePlanner.Analyzer', import.meta.url),
);

function exec(cmd: string, args: string[]): Promise<{ code: number; stderr: string; spawnError?: NodeJS.ErrnoException }> {
  return new Promise((res) => {
    execFile(cmd, args, { maxBuffer: 64 * 1024 * 1024 }, (error, _stdout, stderr) => {
      const err = error as (NodeJS.ErrnoException & { code?: unknown }) | null;
      if (err && typeof err.code === 'string') res({ code: -1, stderr, spawnError: err });
      else res({ code: err ? Number(err.code ?? 1) : 0, stderr });
    });
  });
}

export async function runDotnetAnalyzer(o: RunAnalyzerOptions): Promise<FactsDocument> {
  const dotnet = o.dotnetCommand ?? 'dotnet';
  const probe = await exec(dotnet, ['--version']);
  if (probe.spawnError || probe.code !== 0) throw new DotnetNotFoundError();

  const dir = await mkdtemp(join(tmpdir(), 'slice-planner-'));
  const out = join(dir, 'facts.json');
  try {
    const run = await exec(dotnet, [
      'run', '--project', o.analyzerProject ?? defaultAnalyzerProject, '-c', 'Release', '--',
      '--solution', resolve(o.solutionPath), '--repo-root', resolve(o.repoRoot), '--out', out,
    ]);
    if (run.code !== 0) throw new AnalyzerFailedError(run.code, run.stderr);
    return parseFacts(JSON.parse(await readFile(out, 'utf8')));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
