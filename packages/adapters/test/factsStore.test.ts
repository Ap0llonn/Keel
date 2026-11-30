import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ArchitectureMap, FactsDocument } from '@keel/core';
import { factsPath, readFacts, writeFacts, writeMap } from '../src/index.js';

const facts: FactsDocument = {
  schemaVersion: 2, language: 'csharp', solutionPath: 'A.sln',
  projects: [], types: [], registrations: [], endpoints: [], diagnostics: [],
};

describe('factsStore', () => {
  it('round-trips through .keel/facts.json', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sp-'));
    const path = await writeFacts(dir, facts);
    expect(path).toBe(factsPath(dir));
    expect(path).toBe(join(dir, '.keel', 'facts.json'));
    expect(await readFacts(dir)).toEqual(facts);
    // Compact: the server parses this file on every analysis; indentation only costs bytes.
    expect(await readFile(path, 'utf8')).toBe(`${JSON.stringify(facts)}\n`);
  });

  it('returns null when missing or invalid', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sp-'));
    expect(await readFacts(dir)).toBeNull();
    await mkdir(join(dir, '.keel'));
    await writeFile(factsPath(dir), '{}', 'utf8');
    expect(await readFacts(dir)).toBeNull();
  });

  it('reads a schema-1 file as null', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sp-'));
    await mkdir(join(dir, '.keel'));
    await writeFile(factsPath(dir), JSON.stringify({ ...facts, schemaVersion: 1 }), 'utf8');
    expect(await readFacts(dir)).toBeNull();
  });

  it('lists map.json and facts.json in .gitignore once each', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sp-'));
    await writeFacts(dir, facts);
    await writeMap(dir, { schemaVersion: 1 } as unknown as ArchitectureMap);
    await writeFacts(dir, facts);
    const lines = (await readFile(join(dir, '.keel', '.gitignore'), 'utf8')).split('\n');
    expect(lines.filter((l) => l === 'map.json')).toHaveLength(1);
    expect(lines.filter((l) => l === 'facts.json')).toHaveLength(1);
  });
});
