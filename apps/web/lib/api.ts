import type { MapState } from '@slice-planner/core';

export async function fetchMap(): Promise<MapState> {
  const res = await fetch('/api/map', { cache: 'no-store' });
  if (!res.ok) throw new Error(`Server answered ${res.status}`);
  return (await res.json()) as MapState;
}

export async function requestAnalyze(): Promise<MapState> {
  // The server only accepts analyses carrying this header (blocks other web pages).
  const res = await fetch('/api/analyze', { method: 'POST', headers: { 'x-slice-planner': '1' } });
  if (!res.ok) throw new Error(`Server answered ${res.status}`);
  return (await res.json()) as MapState;
}
