import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFacts, type FactsDocument } from '@slice-planner/core';

export class DotnetNotFoundError extends Error {
  constructor(detail?: string) {
    super(`The .NET SDK (8.0 or newer) is required: https://dot.net${detail ? `\n${detail}` : ''}`);
    this.name = 'DotnetNotFoundError';
  }
}

export class AnalyzerFailedError extends Error {
  constructor(
    public readonly exitCode: number,
    public readonly stderr: string,
  ) {
    super(`The .NET analyzer failed (exit ${exitCode}):\n${stderr.trim()}`.trim());
    this.name = 'AnalyzerFailedError';
  }
}

export interface RunAnalyzerOptions {
  solutionPath: string;
  repoRoot: string;
  analyzerProject?: string;
  dotnetCommand?: string;
  /** Default 10 minutes: a hung dotnet (NuGet auth prompt, stuck MSBuild node) must not block forever. */
  timeoutMs?: number;
}

/** Monorepo-relative default; same depth from src/ and dist/. */
const defaultAnalyzerProject = fileURLToPath(
  new URL('../../../analyzers/dotnet/SlicePlanner.Analyzer', import.meta.url),
);

interface ExecResult { code: number; stdout: string; stderr: string; spawnError?: NodeJS.ErrnoException; timedOut?: boolean }

/** Runs in `cwd` so the analyzed repo's global.json never picks the SDK used to build the analyzer. */
function exec(cmd: string, args: string[], cwd: string, timeout = 0): Promise<ExecResult> {
  return new Promise((res) => {
    execFile(cmd, args, { cwd, timeout, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      const err = error as (NodeJS.ErrnoException & { code?: unknown; killed?: boolean }) | null;
      if (err?.killed) return res({ code: -1, stdout, stderr, timedOut: true });
      if (err && typeof err.code === 'string') res({ code: -1, stdout, stderr, spawnError: err });
      else res({ code: err ? Number(err.code ?? 1) : 0, stdout, stderr });
    });
  });
}

/** dotnet prints build errors on stdout; keep the useful tail of both streams. */
function tail(r: ExecResult, lines = 30): string {
  const all = `${r.stdout}\n${r.stderr}`.split('\n').map((l) => l.trimEnd()).filter(Boolean);
  const errors = all.filter((l) => /error|exception|could not/i.test(l));
  return (errors.length > 0 ? errors : all).slice(-lines).join('\n');
}

export async function runDotnetAnalyzer(o: RunAnalyzerOptions): Promise<FactsDocument> {
  const dotnet = o.dotnetCommand ?? 'dotnet';
  const project = o.analyzerProject ?? defaultAnalyzerProject;
  const cwd = existsSync(project) ? project : process.cwd();
  const probe = await exec(dotnet, ['--version'], cwd);
  if (probe.spawnError) throw new DotnetNotFoundError();
  if (probe.code !== 0) throw new DotnetNotFoundError(tail(probe));

  const dir = await mkdtemp(join(tmpdir(), 'slice-planner-'));
  const out = join(dir, 'facts.json');
  try {
    const run = await exec(dotnet, [
      'run', '--project', project, '-c', 'Release', '--',
      '--solution', resolve(o.solutionPath), '--repo-root', resolve(o.repoRoot), '--out', out,
    ], cwd, o.timeoutMs ?? 10 * 60_000);
    if (run.timedOut) {
      throw new AnalyzerFailedError(-1, `The analysis timed out after ${Math.round((o.timeoutMs ?? 600_000) / 1000)}s. Is dotnet waiting for input (NuGet credentials)?`);
    }
    if (run.code !== 0) throw new AnalyzerFailedError(run.code, tail(run));
    return parseFacts(JSON.parse(await readFile(out, 'utf8')));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
