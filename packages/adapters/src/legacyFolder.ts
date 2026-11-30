import { rename, stat } from 'node:fs/promises';
import { join } from 'node:path';

const isDir = (p: string) => stat(p).then((s) => s.isDirectory(), () => false);

/**
 * Keel was called Slice Planner and kept its files in `.planner/`. Renames that folder to `.keel/` once, so a repo
 * analyzed before the rename keeps its plans and conventions. Never touches a repo that already has `.keel/`.
 */
export async function migrateLegacyFolder(repoRoot: string): Promise<boolean> {
  const legacy = join(repoRoot, '.planner');
  const current = join(repoRoot, '.keel');
  if (!(await isDir(legacy)) || (await isDir(current))) return false;
  await rename(legacy, current);
  return true;
}
