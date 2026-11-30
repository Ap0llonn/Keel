import { describe, expect, it } from 'vitest';
import { typeFlows } from '../src/index.js';
import { m } from './fixtures.js';
import { makeFacts, makeType } from './helpers.js';

const flow = { spans: [], steps: [] };

describe('typeFlows', () => {
  const facts = makeFacts({
    types: [makeType({ name: 'A', methods: [{ ...m('Run'), flow }, m('Stop')], constructorFlow: flow })],
  });

  it('lists the methods in facts order with their flows', () => {
    expect(typeFlows(facts, 'Test.A')).toEqual({
      typeId: 'Test.A',
      constructorFlow: flow,
      methods: [
        { signature: 'Run()', name: 'Run', flow },
        { signature: 'Stop()', name: 'Stop', flow: null },
      ],
    });
  });

  it('is null for an unknown id', () => {
    expect(typeFlows(facts, 'Test.Nope')).toBeNull();
  });
});
