import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CSHARP_PROFILE } from '@slice-planner/core';
import { profileShow } from '../src/profileCommand.js';

const tmp = () => mkdtemp(join(tmpdir(), 'sp-prof-'));
async function put(dir: string, rel: string, text: string) {
  const path = join(dir, rel);
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, text, 'utf8');
}
const conventions = (language: string) =>
  JSON.stringify({ schemaVersion: 1, generatedAt: '', solutionPath: '', language, layers: [], components: [], sliceTemplate: null });

describe('profileShow', () => {
  it('prints the built-in C# profile when there is no repo file', async () => {
    const r = await profileShow(await tmp());
    expect(r.ok).toBe(true);
    expect(r.text.startsWith(JSON.stringify(CSHARP_PROFILE, null, 2))).toBe(true);
    expect(r.text.trimEnd().split('\n').at(-1)).toBe('Sources: built-in');
  });

  it('lists the repo file after built-in', async () => {
    const dir = await tmp();
    await put(dir, '.planner/profiles/csharp.json', JSON.stringify({ templates: { file: '{Name}.cs.txt' } }));
    const r = await profileShow(dir);
    expect(r.ok).toBe(true);
    expect(r.text.trimEnd().split('\n').at(-1)).toBe('Sources: built-in, .planner/profiles/csharp.json');
  });

  it('defaults to the language in conventions.json and fails without a profile for it', async () => {
    const dir = await tmp();
    await put(dir, '.planner/conventions.json', conventions('kotlin'));
    const r = await profileShow(dir);
    expect(r.ok).toBe(false);
    expect(r.text).toContain('No profile for "kotlin"');
    expect(r.text).not.toContain('{');
    expect((await profileShow(dir, 'csharp')).ok).toBe(true);
  });
});
