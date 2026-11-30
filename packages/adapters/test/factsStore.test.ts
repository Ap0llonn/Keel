import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ArchitectureMap, FactsDocument } from '@slice-planner/core';
import { factsPath, readFacts, writeFacts, writeMap } from '../src/index.js';

const facts: FactsDocument = {
  schemaVersion: 1, language: 'csharp', solutionPath: 'A.sln',
  projects: [], types: [], registrations: [], endpoints: [], diagnostics: [],
};

describe('factsStore', () => {
  it('round-trips through .planner/facts.json', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sp-'));
    const path = await writeFacts(dir, facts);
    expect(path).toBe(factsPath(dir));
    expect(path).toBe(join(dir, '.planner', 'facts.json'));
    expect(await readFacts(dir)).toEqual(facts);
    expect((await readFile(path, 'utf8')).endsWith('}\n')).toBe(true);
  });

  it('returns null when missing or invalid', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sp-'));
    expect(await readFacts(dir)).toBeNull();
    await mkdir(join(dir, '.planner'));
    await writeFile(factsPath(dir), '{}', 'utf8');
    expect(await readFacts(dir)).toBeNull();
  });

  it('lists map.json and facts.json in .gitignore once each', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sp-'));
    await writeFacts(dir, facts);
    await writeMap(dir, { schemaVersion: 1 } as unknown as ArchitectureMap);
    await writeFacts(dir, facts);
    const lines = (await readFile(join(dir, '.planner', '.gitignore'), 'utf8')).split('\n');
    expect(lines.filter((l) => l === 'map.json')).toHaveLength(1);
    expect(lines.filter((l) => l === 'facts.json')).toHaveLength(1);
  });
});
