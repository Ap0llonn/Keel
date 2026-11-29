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

  it('rejects unknown lifetime with field path', () => {
    const bad = makeFacts({
      registrations: [
        { service: 'A', implementation: 'A', lifetime: 'Weird' as never, file: 'Program.cs', line: 1 },
      ],
    });
    try {
      parseFacts(bad);
      expect.fail('should throw');
    } catch (e) {
      expect((e as FactsValidationError).issues[0]).toMatch(/^registrations\.0\.lifetime/);
    }
  });
});
