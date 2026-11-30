import { describe, expect, it } from 'vitest';
import { FactsValidationError, parseFacts } from '../src/index.js';
import { m } from './fixtures.js';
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

  describe('flows', () => {
    const flow = {
      spans: [{ file: 'A.cs', startLine: 3, endLine: 4, text: 'x();' }],
      steps: [
        { kind: 'call', target: { typeId: 'Test.B', signature: 'Go()' }, implementations: [], awaited: true, span: 0, context: [{ kind: 'if', label: 'x > 1' }], notImplemented: false },
        { kind: 'code', target: null, implementations: [], awaited: false, span: 0, context: [], notImplemented: false },
      ],
    };
    const withFlow = (f: unknown) =>
      makeFacts({ types: [makeType({ name: 'A', methods: [{ ...m('Run'), flow: f } as never] })] });

    it('parses a schema-2 document with call and code steps', () => {
      expect(parseFacts(withFlow(flow)).types[0]!.methods[0]!.flow).toEqual(flow);
    });

    it('rejects an unknown tag kind', () => {
      const bad = structuredClone(flow);
      (bad.steps[0]!.context[0] as { kind: string }).kind = 'whatever';
      expect(() => parseFacts(withFlow(bad))).toThrow(FactsValidationError);
    });

    it('rejects a negative or fractional span', () => {
      for (const span of [-1, 0.5]) {
        const bad = structuredClone(flow);
        bad.steps[0]!.span = span;
        expect(() => parseFacts(withFlow(bad))).toThrow(FactsValidationError);
      }
    });
  });

  describe('step dispatched', () => {
    const withStep = (extra: Record<string, unknown>) => {
      const step = { kind: 'call', target: null, implementations: [], awaited: false, span: 0, context: [], notImplemented: false, ...extra };
      const method = { ...m('Run'), flow: { spans: [{ file: 'A.cs', startLine: 1, endLine: 1, text: 'x' }], steps: [step] } };
      return makeFacts({ types: [makeType({ name: 'A', methods: [method] })] });
    };

    it('accepts a call step with dispatched: true', () => {
      expect(() => parseFacts(withStep({ dispatched: true }))).not.toThrow();
    });

    it('accepts a step without dispatched', () => {
      expect(() => parseFacts(withStep({}))).not.toThrow();
    });

    it('rejects dispatched: false', () => {
      expect(() => parseFacts(withStep({ dispatched: false }))).toThrow(FactsValidationError);
    });
  });
});
