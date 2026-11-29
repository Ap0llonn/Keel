import { describe, expect, it } from 'vitest';
import { CSHARP_PROFILE, isPluralStem, normalizeStem, splitSuffix, type Profile } from '../src/index.js';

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

  it('keeps the I prefix when the profile has no interface template', () => {
    const p: Profile = { ...CSHARP_PROFILE, templates: { ...CSHARP_PROFILE.templates, interface: null } };
    expect(splitSuffix('IUserRepository', true, p)).toEqual({ stem: 'IUser', suffix: 'Repository' });
  });
  it('drops stray underscores from the snake_case stem', () => {
    const p: Profile = { ...CSHARP_PROFILE, naming: { ...CSHARP_PROFILE.naming, wordStyle: 'snake' } };
    expect(splitSuffix('order_service_', false, p)).toEqual({ stem: 'order', suffix: 'service' });
    expect(splitSuffix('order__service', false, p)).toEqual({ stem: 'order', suffix: 'service' });
  });
  it('splits snake_case names', () => {
    const p: Profile = { ...CSHARP_PROFILE, naming: { ...CSHARP_PROFILE.naming, wordStyle: 'snake' } };
    expect(splitSuffix('order_repository', false, p)).toEqual({ stem: 'order', suffix: 'repository' });
  });
});
