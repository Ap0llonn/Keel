import type { ArchitectureMap, MapState } from '@slice-planner/core';

/**
 * Holds the current map and runs at most one analysis at a time. Analyses and `exclusive` tasks
 * (column moves) share one lock, so a move never interleaves with an analysis's read and write of
 * the conventions.
 */
export class AnalysisController {
  private map: ArchitectureMap | null;
  private running: Promise<void> | null = null;
  private error: string | null = null;
  private lock: Promise<void> = Promise.resolve();
  private pending = 0;

  constructor(
    private readonly run: () => Promise<ArchitectureMap>,
    initial: ArchitectureMap | null,
  ) {
    this.map = initial;
  }

  state(): MapState {
    if (this.running) return { status: 'analyzing', map: this.map };
    if (this.error !== null) return { status: 'error', message: this.error, map: this.map };
    return this.map ? { status: 'ready', map: this.map } : { status: 'empty' };
  }

  isRunning(): boolean {
    return this.running !== null;
  }

  /** Swaps in a map built outside an analysis (e.g. after a column move); clears a previous error. */
  replace(map: ArchitectureMap): void {
    this.map = map;
    this.error = null;
  }

  /** Runs `fn` once every earlier exclusive task and analysis has finished; later ones wait for it. */
  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const go = async (): Promise<T> => {
      try {
        return await fn();
      } finally {
        this.pending--;
      }
    };
    const next = this.pending++ === 0 ? go() : this.lock.then(go);
    this.lock = next.then(
      () => {},
      () => {},
    );
    return next;
  }

  start(): Promise<void> {
    if (this.running) return this.running;
    this.error = null;
    // Cleared inside the lock, so a task queued behind the analysis sees it finished.
    this.running = this.exclusive(async () => {
      try {
        this.map = await this.run();
      } catch (e: unknown) {
        this.error = e instanceof Error ? e.message : String(e);
      } finally {
        this.running = null;
      }
    });
    return this.running;
  }
}
