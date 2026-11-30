import { mkdtemp, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { migrateLegacyFolder } from '../src/index.js';

const exists = (p: string) => stat(p).then(() => true, () => false);

describe('migrateLegacyFolder', () => {
  it('renames a .planner folder from before the rename to .keel, keeping its files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'keel-'));
    await mkdir(join(dir, '.planner', 'plans'), { recursive: true });
    await writeFile(join(dir, '.planner', 'plans', 'order.json'), '{}\n');
    expect(await migrateLegacyFolder(dir)).toBe(true);
    expect(await exists(join(dir, '.planner'))).toBe(false);
    expect(await readFile(join(dir, '.keel', 'plans', 'order.json'), 'utf8')).toBe('{}\n');
  });

  it('leaves both folders alone when .keel already exists', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'keel-'));
    await mkdir(join(dir, '.planner'));
    await mkdir(join(dir, '.keel'));
    expect(await migrateLegacyFolder(dir)).toBe(false);
    expect(await exists(join(dir, '.planner'))).toBe(true);
  });

  it('does nothing when there is no .planner folder', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'keel-'));
    expect(await migrateLegacyFolder(dir)).toBe(false);
    expect(await exists(join(dir, '.keel'))).toBe(false);
  });
});
