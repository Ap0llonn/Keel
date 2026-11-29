import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ArchitectureMap } from '@slice-planner/core';
import { readMap, writeMap } from '../src/index.js';

const map: ArchitectureMap = {
  schemaVersion: 1, generatedAt: '2026-11-29T00:00:00.000Z', solutionPath: 'A.sln', diagnostics: [],
  lanes: [], rows: [], nodes: [], edges: [],
};

async function repoWith(content?: string) {
  const dir = await mkdtemp(join(tmpdir(), 'sp-map-'));
  if (content !== undefined) {
    await mkdir(join(dir, '.planner'));
    await writeFile(join(dir, '.planner', 'map.json'), content);
  }
  return dir;
}

describe('mapStore', () => {
  it('round-trips through .planner/map.json', async () => {
    const dir = await repoWith();
    expect(await writeMap(dir, map)).toBe(join(dir, '.planner', 'map.json'));
    expect(await readMap(dir)).toEqual(map);
  });
  it('returns null when missing', async () => expect(await readMap(await repoWith())).toBeNull());
  it('returns null for corrupt JSON', async () => expect(await readMap(await repoWith('{not json'))).toBeNull());
  it('returns null for another schema version', async () =>
    expect(await readMap(await repoWith('{"schemaVersion":2}'))).toBeNull());
});
