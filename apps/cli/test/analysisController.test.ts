import { describe, expect, it } from 'vitest';
import type { ArchitectureMap } from '@slice-planner/core';
import { AnalysisController } from '../src/server/analysisController.js';

const map = (solutionPath: string): ArchitectureMap => ({
  schemaVersion: 4, generatedAt: '', solutionPath, diagnostics: [], lanes: [], rows: [], columns: ['entry', 'logic', 'data'], nodes: [], edges: [],
});

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

describe('AnalysisController', () => {
  it('starts empty or ready', () => {
    expect(new AnalysisController(async () => map('a'), null).state()).toEqual({ status: 'empty' });
    expect(new AnalysisController(async () => map('a'), map('old')).state()).toEqual({ status: 'ready', map: map('old') });
  });

  it('runs one analysis at a time and keeps the previous map visible', async () => {
    const d = deferred<ArchitectureMap>();
    let calls = 0;
    const c = new AnalysisController(() => { calls++; return d.promise; }, map('old'));
    const first = c.start();
    const second = c.start();
    expect(calls).toBe(1);
    expect(c.state()).toEqual({ status: 'analyzing', map: map('old') });
    d.resolve(map('new'));
    await Promise.all([first, second]);
    expect(c.state()).toEqual({ status: 'ready', map: map('new') });
  });

  it('reports failures with the message and keeps the previous map', async () => {
    const c = new AnalysisController(async () => { throw new Error('boom'); }, map('old'));
    await c.start();
    expect(c.state()).toEqual({ status: 'error', message: 'boom', map: map('old') });
  });
});

describe('AnalysisController.replace', () => {
  it('sets the map and clears a previous error', async () => {
    const c = new AnalysisController(async () => { throw new Error('boom'); }, map('old'));
    await c.start();
    expect(c.state().status).toBe('error');
    expect(c.isRunning()).toBe(false);
    c.replace(map('new'));
    expect(c.state()).toEqual({ status: 'ready', map: map('new') });
  });
});

describe('AnalysisController.exclusive', () => {
  it('makes start() wait for an in-flight exclusive task, and later tasks wait for the analysis', async () => {
    const order: string[] = [];
    const move = deferred<void>();
    const c = new AnalysisController(async () => { order.push('analyze'); return map('new'); }, map('old'));
    const first = c.exclusive(async () => { order.push('move'); await move.promise; order.push('move done'); });
    const analysis = c.start();
    expect(c.state().status).toBe('analyzing');
    const after = c.exclusive(async () => { order.push('after'); });
    await Promise.resolve();
    expect(order).toEqual(['move']);
    move.resolve();
    await Promise.all([first, analysis, after]);
    expect(order).toEqual(['move', 'move done', 'analyze', 'after']);
    expect(c.state()).toEqual({ status: 'ready', map: map('new') });
  });

  it('passes on results and failures and keeps going after a failure', async () => {
    const c = new AnalysisController(async () => map('a'), null);
    await expect(c.exclusive(async () => { throw new Error('nope'); })).rejects.toThrow('nope');
    expect(await c.exclusive(async () => 7)).toBe(7);
  });
});
