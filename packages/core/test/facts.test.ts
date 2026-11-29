import { describe, expect, it } from 'vitest';
import { FactsValidationError, parseFacts } from '../src/index.js';
import { makeFacts, makeType } from './helpers.js';

describe('parseFacts', () => {
  it('parses a minimal valid document', () => {
    const doc = makeFacts({ types: [makeType({ name: 'UserSupervisor' })] });
    expect(parseFacts(doc)).toEqual(doc);
  });

  it('rejects wrong schemaVersion', () => {
    const bad = { ...makeFacts({}), schemaVersion: 2 };
    try {
      parseFacts(bad);
      expect.fail('should throw');
    } catch (e) {
      expect(e).toBeInstanceOf(FactsValidationError);
      expect((e as FactsValidationError).issues[0]).toMatch(/^schemaVersion/);
    }
  });

  it('rejects empty lifetime with field path', () => {
    const bad = makeFacts({
      registrations: [
        { service: 'A', implementation: 'A', lifetime: '', file: 'Program.cs', line: 1 },
      ],
    });
    try {
      parseFacts(bad);
      expect.fail('should throw');
    } catch (e) {
      expect((e as FactsValidationError).issues[0]).toMatch(/^registrations\.0\.lifetime/);
    }
  });

  it('defaults language to csharp when absent', () => {
    const { language: _l, ...rest } = makeFacts({});
    expect(parseFacts(rest).language).toBe('csharp');
  });

  it('rejects a language id that is not lowercase alphanumeric/hyphen', () => {
    expect(() => parseFacts(makeFacts({ language: 'C#' }))).toThrow(FactsValidationError);
    expect(() => parseFacts(makeFacts({ language: '../x' }))).toThrow(FactsValidationError);
  });

  it('keeps an explicit language', () => {
    expect(parseFacts(makeFacts({ language: 'kotlin' })).language).toBe('kotlin');
  });

  it('accepts free-string lifetime and endpoint kind', () => {
    const doc = makeFacts({
      registrations: [
        { service: 'A', implementation: 'A', lifetime: 'PerRequest', file: 'a.kt', line: 1 },
      ],
      endpoints: [
        { kind: 'route', typeId: null, method: null, httpMethod: 'GET', route: '/', file: 'a.kt', line: 1 },
      ],
    });
    expect(parseFacts(doc)).toEqual(doc);
  });
});
