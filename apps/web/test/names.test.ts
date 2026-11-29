import { describe, expect, it } from 'vitest';
import { displayName } from '../lib/names';

describe('displayName', () => {
  it('shows generic arity as type parameters', () => {
    expect(displayName('Repository`1')).toBe('Repository<T>');
    expect(displayName('Map`2')).toBe('Map<T1, T2>');
  });
  it('keeps plain names and takes the last segment of ids', () => {
    expect(displayName('UserSupervisor')).toBe('UserSupervisor');
    expect(displayName('CleanApi.Infrastructure.Repositories.Repository`1')).toBe('Repository<T>');
  });
});
