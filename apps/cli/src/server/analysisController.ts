import type { ArchitectureMap, MapState } from '@slice-planner/core';

/** Holds the current map and runs at most one analysis at a time. */
export class AnalysisController {
  private map: ArchitectureMap | null;
  private running: Promise<void> | null = null;
  private error: string | null = null;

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

  start(): Promise<void> {
    if (this.running) return this.running;
    this.error = null;
    this.running = this.run()
      .then((map) => {
        this.map = map;
      })
      .catch((e: unknown) => {
        this.error = e instanceof Error ? e.message : String(e);
      })
      .finally(() => {
        this.running = null;
      });
    return this.running;
  }
}
