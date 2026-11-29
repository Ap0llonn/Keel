import type { ArchitectureMap } from './buildMap.js';

/** What the local server reports at GET /api/map. Shared by the CLI server and the web UI. */
export type MapState =
  | { status: 'empty' }
  | { status: 'analyzing'; map: ArchitectureMap | null }
  | { status: 'ready'; map: ArchitectureMap }
  | { status: 'error'; message: string; map: ArchitectureMap | null };
