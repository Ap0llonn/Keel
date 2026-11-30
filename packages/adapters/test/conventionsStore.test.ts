import { mkdtemp, readdir } from 'node:fs/promises';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Conventions } from '@slice-planner/core';
import { readConventions, writeConventions } from '../src/index.js';

const sample: Conventions = {
  schemaVersion: 1, generatedAt: '2026-11-29T00:00:00.000Z', solutionPath: 'A.sln',
  layers: [], components: [], sliceTemplate: null,
};

describe('conventionsStore', () => {
  it('round-trips through .planner/conventions.json', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sp-'));
    const path = await writeConventions(dir, sample);
    expect(path).toBe(join(dir, '.planner', 'conventions.json'));
    expect(await readConventions(dir)).toEqual(sample);
    expect((await readFile(path, 'utf8')).endsWith('}\n')).toBe(true);
  });

  it('writes atomically, leaving no temp files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sp-'));
    await writeConventions(dir, sample);
    await writeConventions(dir, sample);
    expect((await readdir(join(dir, '.planner'))).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('returns null when nothing was written', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sp-'));
    expect(await readConventions(dir)).toBeNull();
  });
});

describe('conventionsStore validation', () => {
  it('names the file when it is not valid JSON', async () => {
    const { mkdir, writeFile } = await import('node:fs/promises');
    const dir = await mkdtemp(join(tmpdir(), 'sp-'));
    await mkdir(join(dir, '.planner'));
    await writeFile(join(dir, '.planner', 'conventions.json'), '{ "components": [ , ] }');
    await expect(readConventions(dir)).rejects.toThrow(/conventions\.json is not valid JSON/);
  });

  it('names the file when its shape is wrong', async () => {
    const { mkdir, writeFile } = await import('node:fs/promises');
    const dir = await mkdtemp(join(tmpdir(), 'sp-'));
    await mkdir(join(dir, '.planner'));
    await writeFile(join(dir, '.planner', 'conventions.json'), '{}');
    await expect(readConventions(dir)).rejects.toThrow(/conventions\.json: components/);
  });
});
