import type { Conventions, MapState, TypeFlows } from '@keel/core';

export async function fetchMap(): Promise<MapState> {
  const res = await fetch('/api/map', { cache: 'no-store' });
  if (!res.ok) throw new Error(`Server answered ${res.status}`);
  return (await res.json()) as MapState;
}

export async function requestAnalyze(): Promise<MapState> {
  // The server only accepts analyses carrying this header (blocks other web pages).
  const res = await fetch('/api/analyze', { method: 'POST', headers: { 'x-keel': '1' } });
  if (!res.ok) throw new Error(`Server answered ${res.status}`);
  return (await res.json()) as MapState;
}

/** The repo's saved conventions; null when none exist yet (no analysis has run). */
export async function fetchConventions(): Promise<Conventions | null> {
  const res = await fetch('/api/conventions', { cache: 'no-store' });
  if (res.status === 404) return null;
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Server answered ${res.status}`);
  }
  return (await res.json()) as Conventions;
}

/** Moves a type to another column (null resets it to the computed one); returns the refreshed map. */
export async function setColumn(typeId: string, column: string | null): Promise<MapState> {
  const res = await fetch('/api/columns', {
    method: 'PUT',
    headers: { 'x-keel': '1', 'content-type': 'application/json' },
    body: JSON.stringify({ typeId, column }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Server answered ${res.status}`);
  }
  return (await res.json()) as MapState;
}

/** Rebuilds the map in another architecture style (saved in conventions.json); returns the refreshed map. */
export async function setStyle(style: string): Promise<MapState> {
  const res = await fetch('/api/style', {
    method: 'PUT',
    headers: { 'x-keel': '1', 'content-type': 'application/json' },
    body: JSON.stringify({ style }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Server answered ${res.status}`);
  }
  return (await res.json()) as MapState;
}

/** A type's method flows, read from the cached facts. */
export async function fetchFlow(typeId: string): Promise<TypeFlows> {
  const res = await fetch(`/api/flow?type=${encodeURIComponent(typeId)}`, { cache: 'no-store' });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Server answered ${res.status}`);
  }
  return (await res.json()) as TypeFlows;
}
