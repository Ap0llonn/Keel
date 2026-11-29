import { access, readdir } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';

export class SolutionResolutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SolutionResolutionError';
  }
}

const SKIP = new Set(['bin', 'obj', 'node_modules', '.git']);
const MAX_DEPTH = 3;

async function find(dir: string, match: (name: string) => boolean, depth = 0): Promise<string[]> {
  const found: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIP.has(e.name) && depth < MAX_DEPTH) found.push(...(await find(p, match, depth + 1)));
    } else if (match(e.name)) found.push(p);
  }
  return found.sort();
}

/** Picks the solution (or single project) to analyze; returns an absolute path. */
export async function resolveSolution(repoRoot: string, explicit?: string): Promise<string> {
  const root = resolve(repoRoot);
  if (explicit) {
    const p = resolve(root, explicit);
    try {
      await access(p);
    } catch {
      throw new SolutionResolutionError(`Solution not found: ${p}`);
    }
    return p;
  }

  const solutions = await find(root, (n) => n.endsWith('.sln') || n.endsWith('.slnx'));
  if (solutions.length === 1) return solutions[0]!;
  if (solutions.length > 1) {
    const list = solutions.map((s) => `  ${relative(root, s)}`).join('\n');
    throw new SolutionResolutionError(`Several solutions found:\n${list}\nPass one with --solution <path>`);
  }

  const projects = await find(root, (n) => n.endsWith('.csproj'));
  if (projects.length === 1) return projects[0]!;
  if (projects.length > 1) {
    const list = projects.map((s) => `  ${relative(root, s)}`).join('\n');
    throw new SolutionResolutionError(`Several projects found:\n${list}\nPass one with --solution <path>`);
  }
  throw new SolutionResolutionError(`No .NET solution or project found in ${repoRoot}`);
}
