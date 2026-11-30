import { describe, expect, it } from 'vitest';
import { STYLES, DEFAULT_STYLE_ID, styleById, parseStyle } from '../src/styles/schema.js';

describe('styles', () => {
  it('lists the built-in styles in detection order', () => {
    expect(STYLES.map((s) => s.id)).toEqual(['clean', 'vertical-slices', 'layered']);
    expect(DEFAULT_STYLE_ID).toBe('layered');
  });

  it('defines Clean Architecture columns and rules', () => {
    const clean = styleById('clean')!;
    expect(clean.columns.map((c) => c.id)).toEqual(['presentation', 'application', 'domain', 'infrastructure']);
    expect(clean.rules.columns!.domain).toEqual([]);
    expect(clean.columns.find((c) => c.id === 'domain')!.role).toBe('model');
  });

  it('makes layered check nothing and have no detection', () => {
    const layered = styleById('layered')!;
    expect(layered.rules).toEqual({ columns: null, rowsIndependent: false });
    expect(layered.detect).toBeNull();
  });

  it('returns undefined for an unknown style', () => {
    expect(styleById('nope')).toBeUndefined();
  });

  const base = () => structuredClone(styleById('clean')!);

  it('rejects a rule naming an undefined column', () => {
    const s = base();
    s.rules.columns!.presentation = ['ui'];
    expect(() => parseStyle(s)).toThrow(/ui/);
  });

  it('rejects an invalid regex in a matcher', () => {
    const s = base();
    s.columns[0]!.place = [{ project: '(' }];
    expect(() => parseStyle(s)).toThrow(/regular expression/);
  });
});

import { detectStyle, overridesByStyle, withOverride } from '../src/index.js';
import { chainFacts as chainFactsX } from './fixtures.js';
import { folderAppFacts as folderAppFactsX } from './folderAppFixture.js';
import { makeFacts as makeFactsX, makeType as makeTypeX } from './helpers.js';
import { inferConventions as inferX } from '../src/index.js';

describe('detectStyle', () => {
  it('detects clean, vertical-slices and the layered fallback', () => {
    expect(detectStyle(chainFactsX())).toBe('clean');
    expect(detectStyle(folderAppFactsX())).toBe('vertical-slices');
    const flat = makeFactsX({ types: [makeTypeX({ name: 'A', id: 'App.A', project: 'App', file: 'A.cs' })] });
    expect(detectStyle(flat)).toBe('layered');
  });
});

describe('column overrides', () => {
  const base = inferX(chainFactsX(), new Date('2026-11-29T12:00:00Z'));
  const legacy = { ...base, columns: { OrderDto: 'entry' } } as never;
  it('normalises legacy flat, nested and broken forms', () => {
    expect(overridesByStyle(legacy)).toEqual({ layered: { OrderDto: 'entry' } });
    const nested = { ...base, columns: { clean: { T: 'domain' } } } as never;
    expect(overridesByStyle(nested)).toEqual({ clean: { T: 'domain' } });
    expect(overridesByStyle({ ...base, columns: 'x' } as never)).toEqual({});
    expect(overridesByStyle(base)).toEqual({});
  });
  it('writes the normalised form and removes keys', () => {
    const next = withOverride(legacy, 'clean', 'T', 'domain');
    expect(next.columns).toEqual({ layered: { OrderDto: 'entry' }, clean: { T: 'domain' } });
    const cleared = withOverride(next, 'clean', 'T', null);
    expect(cleared.columns).toEqual({ layered: { OrderDto: 'entry' } });
    expect(withOverride(cleared, 'layered', 'OrderDto', null).columns).toBeUndefined();
  });
});
