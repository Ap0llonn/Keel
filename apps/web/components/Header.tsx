'use client';

import type { ArchitectureMap } from '@slice-planner/core';

interface Props {
  map: ArchitectureMap | null;
  analyzing: boolean;
  onAnalyze: () => void;
  warningsOpen: boolean;
  onToggleWarnings: () => void;
}

export function Header({ map, analyzing, onAnalyze, warningsOpen, onToggleWarnings }: Props) {
  const warnings = map?.diagnostics.length ?? 0;
  const generated = map?.generatedAt ? new Date(map.generatedAt).toLocaleString() : null;
  return (
    <header className="header">
      <span className="brand">Slice Planner</span>
      {map && <span className="solution">{map.solutionPath}</span>}
      {generated && <span className="solution">analyzed {generated}</span>}
      <span className="spacer" />
      {warnings > 0 && (
        <button className="warn-toggle" onClick={onToggleWarnings} aria-expanded={warningsOpen}>
          ⚠ {warnings} warning{warnings > 1 ? 's' : ''}
        </button>
      )}
      <button className="btn primary" onClick={onAnalyze} disabled={analyzing}>
        {analyzing ? 'Analyzing…' : 'Re-analyze'}
      </button>
    </header>
  );
}
