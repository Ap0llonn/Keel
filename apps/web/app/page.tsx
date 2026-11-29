'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ArchitectureMap, MapState } from '@slice-planner/core';
import { Header } from '../components/Header';
import { Inspector } from '../components/Inspector';
import { MapView } from '../components/MapView';
import { fetchMap, requestAnalyze } from '../lib/api';

const POLL_MS = 1000;

export default function Page() {
  const [state, setState] = useState<MapState | null>(null);
  const [connError, setConnError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [warningsOpen, setWarningsOpen] = useState(false);
  const requested = useRef(false);

  const refresh = useCallback(async () => {
    try {
      const s = await fetchMap();
      setConnError(null);
      if (s.status === 'empty' && !requested.current) {
        requested.current = true; // first launch: analyze automatically
        setState(await requestAnalyze());
        return;
      }
      setState(s);
    } catch (e) {
      setConnError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  const analyze = useCallback(async () => {
    try {
      setState(await requestAnalyze());
    } catch (e) {
      setConnError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    if (state?.status !== 'analyzing' && state !== null && !connError) return;
    const t = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(t);
  }, [state, connError, refresh]);

  const map: ArchitectureMap | null = state && 'map' in state ? state.map : null;
  const analyzing = state?.status === 'analyzing';
  const selected = map && selectedId ? map.nodes.find((n) => n.id === selectedId) ?? null : null;

  // A re-analysis can remove the selected type; drop the stale selection so nothing stays dimmed.
  useEffect(() => {
    if (map && selectedId && !map.nodes.some((n) => n.id === selectedId)) setSelectedId(null);
  }, [map, selectedId]);

  return (
    <div className="app">
      <Header
        map={map}
        analyzing={analyzing}
        onAnalyze={analyze}
        warningsOpen={warningsOpen}
        onToggleWarnings={() => setWarningsOpen((o) => !o)}
      />
      <div className="main">
        <div className="canvas">
          {connError && !map && (
            <div className="center"><div className="status-card">
              <h2>Can’t reach the Slice Planner server</h2>
              <p>Is <code>slice-planner</code> still running in your terminal? Retrying…</p>
              <pre>{connError}</pre>
            </div></div>
          )}
          {!connError && !map && (state === null || analyzing || state.status === 'empty') && (
            <div className="center"><div className="status-card">
              <div className="spinner" />
              <h2>Analyzing your solution…</h2>
              <p>Loading projects with Roslyn. The first run can take a minute.</p>
            </div></div>
          )}
          {state?.status === 'error' && !map && (
            <div className="center"><div className="status-card">
              <h2>Analysis failed</h2>
              <pre>{state.message}</pre>
              <button className="btn primary" onClick={analyze}>Retry</button>
            </div></div>
          )}
          {map && (
            <>
              <MapView map={map} selectedId={selectedId} onSelect={setSelectedId} />
              {analyzing && <div className="banner"><div className="spinner" /> Re-analyzing…</div>}
              {state?.status === 'error' && (
                <div className="banner error">
                  Analysis failed: {state.message.split('\n')[0]}
                  <button className="btn" onClick={analyze}>Retry</button>
                </div>
              )}
              {warningsOpen && map.diagnostics.length > 0 && (
                <div className="warnings" role="dialog" aria-label="Warnings">
                  <ul>{map.diagnostics.map((d, i) => <li key={i}>{d}</li>)}</ul>
                </div>
              )}
            </>
          )}
        </div>
        {map && selected && (
          <Inspector map={map} node={selected} onSelect={setSelectedId} onClose={() => setSelectedId(null)} />
        )}
      </div>
    </div>
  );
}
