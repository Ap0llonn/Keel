import { stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';

/** The repo-relative paths that exist as regular files; paths resolving outside `repoRoot` are left out. */
export async function existingFiles(repoRoot: string, files: string[]): Promise<Set<string>> {
  const root = resolve(repoRoot);
  const found = new Set<string>();
  await Promise.all(
    files.map(async (file) => {
      const rel = relative(root, resolve(root, file));
      if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return;
      if ((await stat(resolve(root, file)).catch(() => null))?.isFile()) found.add(file);
    }),
  );
  return found;
}
