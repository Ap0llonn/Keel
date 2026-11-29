import { describe, expect, it } from 'vitest';
import { CSHARP_PROFILE, formatSignature, isLanguageId, resolveProfile } from '../src/index.js';

const P = '.planner/profiles/csharp.json';

describe('resolveProfile', () => {
  it('returns the built-in profile with no layers', () => {
    expect(resolveProfile('csharp', [])).toEqual({ value: CSHARP_PROFILE, sources: [], warnings: [] });
    expect(CSHARP_PROFILE.templates.interface).toBe('I{Name}');
    expect(CSHARP_PROFILE.templates.file).toBe('{Name}.cs');
    expect(CSHARP_PROFILE.templates.async).toEqual({ wrapper: 'Task<{T}>', voidWrapper: 'Task', suffix: 'Async' });
  });

  it('deep-merges a partial async override', () => {
    const r = resolveProfile('csharp', [{ path: P, json: { templates: { async: { suffix: '' } } } }]);
    expect(r.value?.templates.async).toEqual({ wrapper: 'Task<{T}>', voidWrapper: 'Task', suffix: '' });
    expect(r.sources).toEqual([P]);
  });

  it('lets explicit null replace', () => {
    const r = resolveProfile('csharp', [{ path: P, json: { templates: { interface: null } } }]);
    expect(r.value?.templates.interface).toBeNull();
  });

  it('replaces arrays', () => {
    const r = resolveProfile('csharp', [{ path: P, json: { detection: { entryAttributes: ['Controller'] } } }]);
    expect(r.value?.detection.entryAttributes).toEqual(['Controller']);
  });

  it('skips a layer with an unknown key and warns', () => {
    const r = resolveProfile('csharp', [{ path: P, json: { templates: { fiel: 'x' } } }]);
    expect(r.value).toEqual(CSHARP_PROFILE);
    expect(r.sources).toEqual([]);
    expect(r.warnings[0]).toContain(P);
    expect(r.warnings[0]).toContain('templates');
  });

  it('warns on a parse error and keeps the built-in', () => {
    const r = resolveProfile('csharp', [{ path: 'p.json', error: 'Unexpected token' }]);
    expect(r.warnings.some((w) => w.includes('p.json: Unexpected token'))).toBe(true);
    expect(r.value).toEqual(CSHARP_PROFILE);
  });

  it('skips a layer for another language', () => {
    const r = resolveProfile('csharp', [{ path: P, json: { language: 'kotlin' } }]);
    expect(r.warnings.some((w) => w.includes('"kotlin"'))).toBe(true);
    expect(r.sources).toEqual([]);
    expect(r.value).toEqual(CSHARP_PROFILE);
  });

  it('returns null for an unknown language', () => {
    const r = resolveProfile('kotlin', []);
    expect(r.value).toBeNull();
    expect(r.warnings.join('\n')).toContain('No profile for "kotlin"');
    expect(r.warnings.join('\n')).toContain('.planner/profiles/kotlin.json');
  });

  it('names the root when a file is not an object', () => {
    const r = resolveProfile('csharp', [{ path: P, json: [] }]);
    expect(r.warnings.some((w) => w.includes('(root)'))).toBe(true);
    expect(r.warnings.some((w) => /: : /.test(w))).toBe(false);
  });

  it('omits "Missing or invalid" when no layer contributed', () => {
    const w = resolveProfile('kotlin', []).warnings.join('\n');
    expect(w).toContain('for the format).');
    expect(w).not.toContain('Missing or invalid');
  });

  it('returns null for an incomplete new language, listing missing fields', () => {
    const r = resolveProfile('kotlin', [{ path: 'k.json', json: { templates: { file: '{Name}.kt' } } }]);
    expect(r.value).toBeNull();
    expect(r.warnings.join('\n')).toContain('Missing or invalid');
    expect(r.warnings.join('\n')).toContain('naming');
  });

  it('accepts a complete new language', () => {
    const json = { ...structuredClone(CSHARP_PROFILE), language: 'kotlin' } as any;
    json.templates.file = '{Name}.kt';
    const r = resolveProfile('kotlin', [{ path: 'k.json', json }]);
    expect(r.value?.templates.file).toBe('{Name}.kt');
  });

  it('rejects an identifier regex that does not compile', () => {
    const r = resolveProfile('csharp', [{ path: P, json: { naming: { identifier: '(' } } }]);
    expect(r.value).toEqual(CSHARP_PROFILE);
    expect(r.warnings[0]).toContain(P);
  });
});

describe('isLanguageId', () => {
  it('validates ids', () => {
    expect(isLanguageId('csharp')).toBe(true);
    for (const s of ['../x', 'CSharp', 'c#']) expect(isLanguageId(s)).toBe(false);
  });
});

describe('formatSignature', () => {
  const m = { name: 'GetAsync', params: [{ name: 'id', type: 'int' }], returnType: 'Task<OrderDto?>' };

  it('formats with the default order', () => {
    expect(CSHARP_PROFILE.templates.methodSignature).toBeUndefined();
    expect(formatSignature(m, CSHARP_PROFILE)).toBe('Task<OrderDto?> GetAsync(int id)');
    expect(formatSignature({ ...m, params: [...m.params, { name: 'ct', type: 'CancellationToken' }] }, CSHARP_PROFILE))
      .toBe('Task<OrderDto?> GetAsync(int id, CancellationToken ct)');
  });

  it('honours a param template override', () => {
    const r = resolveProfile('csharp', [{ path: P, json: { templates: { param: '{Name}: {Type}' } } }]);
    expect(r.value?.templates.param).toBe('{Name}: {Type}');
    expect(formatSignature(m, r.value!)).toBe('Task<OrderDto?> GetAsync(id: int)');
  });

  it('honours a methodSignature template override', () => {
    const r = resolveProfile('csharp', [{
      path: P, json: { templates: { methodSignature: '{Name}({Params}): {Return}', param: '{Name}: {Type}' } },
    }]);
    expect(formatSignature(m, r.value!)).toBe('GetAsync(id: int): Task<OrderDto?>');
  });
});
