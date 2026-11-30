import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAP_SCHEMA_VERSION, type ArchitectureMap } from '@keel/core';
import { readMap, writeMap } from '../src/index.js';

const node = (id: string, column: string): ArchitectureMap['nodes'][number] => ({
  id, name: id, kind: null, lane: null, row: 'Orders', column, columnReason: 'test', columnOverridden: false,
  typeKind: 'class', file: `${id}.cs`, methods: [], hasConstructorFlow: false, properties: [], dependencies: [],
});
const map: ArchitectureMap = {
  schemaVersion: MAP_SCHEMA_VERSION, generatedAt: '2026-11-29T00:00:00.000Z', solutionPath: 'A.sln', diagnostics: [],
  lanes: [],
  style: { id: 'clean', displayName: 'Clean Architecture', source: 'detected' },
  styles: [{ id: 'clean', displayName: 'Clean Architecture' }, { id: 'layered', displayName: 'Layered' }],
  columns: [
    { id: 'application', label: 'Application', subtitle: 'use cases', role: 'orchestration' },
    { id: 'domain', label: 'Domain', subtitle: null, role: 'model' },
  ],
  rows: [{ name: 'Orders' }],
  nodes: [node('Order', 'domain'), node('OrderService', 'application')],
  edges: [{ from: 'Order', to: 'OrderService', kind: 'uses' }],
  violations: [{ from: 'Order', to: 'OrderService', edgeKind: 'uses', rule: 'column', message: 'Domain must not depend on Application' }],
};

async function repoWith(content?: string) {
  const dir = await mkdtemp(join(tmpdir(), 'sp-map-'));
  if (content !== undefined) {
    await mkdir(join(dir, '.keel'));
    await writeFile(join(dir, '.keel', 'map.json'), content);
  }
  return dir;
}

describe('mapStore', () => {
  it('round-trips through .keel/map.json', async () => {
    const dir = await repoWith();
    expect(await writeMap(dir, map)).toBe(join(dir, '.keel', 'map.json'));
    expect(await readMap(dir)).toEqual(map);
  });
  it('returns null when missing', async () => expect(await readMap(await repoWith())).toBeNull());
  it('returns null for corrupt JSON', async () => expect(await readMap(await repoWith('{not json'))).toBeNull());
  it('returns null for another schema version', async () =>
    expect(await readMap(await repoWith('{"schemaVersion":2}'))).toBeNull());
});

describe('mapStore validation', () => {
  it('returns null for a map with the wrong shape', async () => {
    const broken = { ...map, edges: undefined };
    expect(await readMap(await repoWith(JSON.stringify(broken)))).toBeNull();
  });
  it('returns null for a map from an older format version', async () => {
    expect(await readMap(await repoWith(JSON.stringify({ ...map, schemaVersion: 1 })))).toBeNull();
  });
  it('keeps map.json out of git with a .keel/.gitignore', async () => {
    const { readFile } = await import('node:fs/promises');
    const dir = await repoWith();
    await writeMap(dir, map);
    expect(await readFile(join(dir, '.keel', '.gitignore'), 'utf8')).toContain('map.json');
  });
});
