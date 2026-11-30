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
