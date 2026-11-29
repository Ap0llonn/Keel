import { describe, expect, it } from 'vitest';
import { isPluralStem, normalizeStem, splitSuffix } from '../src/index.js';

describe('splitSuffix', () => {
  it('splits a class name', () => {
    expect(splitSuffix('UserSupervisor', false)).toEqual({ stem: 'User', suffix: 'Supervisor' });
  });
  it('strips the interface I prefix', () => {
    expect(splitSuffix('IUserRepository', true)).toEqual({ stem: 'User', suffix: 'Repository' });
  });
  it('keeps multi-word stems', () => {
    expect(splitSuffix('IOrderLineSupervisor', true)).toEqual({ stem: 'OrderLine', suffix: 'Supervisor' });
  });
  it('returns null for generic names', () => {
    expect(splitSuffix('Repository`1', false)).toBeNull();
  });
  it('returns null for single-word names', () => {
    expect(splitSuffix('Program', false)).toBeNull();
  });
});

describe('normalizeStem / isPluralStem', () => {
  it('singularizes and lowercases', () => {
    expect(normalizeStem('Users')).toBe('user');
    expect(normalizeStem('Categories')).toBe('category');
    expect(normalizeStem('Address')).toBe('address');
  });
  it('detects plural stems', () => {
    expect(isPluralStem('Users')).toBe(true);
    expect(isPluralStem('User')).toBe(false);
  });
});
