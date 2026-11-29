import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { profilePath, readProfileLayers } from '../src/index.js';

const tmp = () => mkdtemp(join(tmpdir(), 'sp-'));

async function put(dir: string, rel: string, text: string) {
  const path = join(dir, rel);
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, text, 'utf8');
}

describe('profileStore', () => {
  it('builds the path under .planner/profiles', () => {
    expect(profilePath('/r', 'csharp')).toBe(join('/r', '.planner', 'profiles', 'csharp.json'));
  });

  it('returns no layers when the file is missing', async () => {
    expect(await readProfileLayers(await tmp(), 'csharp')).toEqual([]);
  });

  it('returns the parsed file as a repo-relative layer', async () => {
    const dir = await tmp();
    const json = { templates: { file: '{Name}.cs.txt' } };
    await put(dir, '.planner/profiles/csharp.json', JSON.stringify(json));
    expect(await readProfileLayers(dir, 'csharp')).toEqual([{ path: '.planner/profiles/csharp.json', json }]);
  });

  it('reports invalid JSON as a layer error naming the file', async () => {
    const dir = await tmp();
    await put(dir, '.planner/profiles/csharp.json', '{nope');
    const layers = await readProfileLayers(dir, 'csharp');
    expect(layers).toHaveLength(1);
    expect(layers[0]).toMatchObject({ path: '.planner/profiles/csharp.json' });
    expect((layers[0] as { error: string }).error).toContain('not valid JSON');
  });

  it('rejects a language id that could escape the profiles folder, reading nothing', async () => {
    const dir = await tmp();
    await put(dir, 'x.json', '{"templates":{}}');
    const layers = await readProfileLayers(dir, '../x');
    expect(layers).toEqual([{ path: '.planner/profiles/../x.json', error: 'invalid language id "../x"' }]);
    expect(layers[0]).not.toHaveProperty('json');
  });
});
