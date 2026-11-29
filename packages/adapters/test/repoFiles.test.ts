import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { existingFiles } from '../src/index.js';

describe('existingFiles', () => {
  it('returns only existing regular files inside the repo', async () => {
    const base = await mkdtemp(join(tmpdir(), 'sp-files-'));
    const dir = join(base, 'repo');
    await mkdir(join(dir, 'src', 'dir'), { recursive: true });
    await writeFile(join(dir, 'src', 'A.cs'), '');
    await writeFile(join(base, 'outside.cs'), '');
    const found = await existingFiles(dir, ['src/A.cs', 'src/B.cs', 'src/dir', '../outside.cs', '/etc/hosts', 'src/../../x']);
    expect([...found]).toEqual(['src/A.cs']);
  });

  it('is empty for no files', async () => {
    expect((await existingFiles(await mkdtemp(join(tmpdir(), 'sp-files-')), [])).size).toBe(0);
  });
});
