'use client';

import type { ArchitectureMap, Plan } from '@keel/core';
import { sliceSlug } from '@keel/core';
import type { SaveIndicator } from '../lib/planning';

interface Props {
  map: ArchitectureMap | null;
  analyzing: boolean;
  onAnalyze: () => void;
  /** Map diagnostics plus plan file problems. */
  warningCount: number;
  warningsOpen: boolean;
  onToggleWarnings: () => void;
  /** Rebuilds the map in another architecture style. */
  onSetStyle: (style: string) => void;
  violationsOpen: boolean;
  onToggleViolations: () => void;
  planning: {
    plans: Plan[];
    planSlug: string | null;
    onSelectPlan: (slug: string | null) => void;
    /** Why a new slice cannot be planned now, or null when it can. */
    newSliceBlocked: string | null;
    onNewSlice: () => void;
    focused: boolean;
    onToggleFocus: () => void;
    save: SaveIndicator;
    saveError: string | null;
  };
}

const SAVE_CLASS: Record<string, string> = { 'Saving…': 'saving', Saved: 'saved', 'Save failed': 'failed', Conflict: 'failed' };

export function Header({
  map, analyzing, onAnalyze, warningCount, warningsOpen, onToggleWarnings, onSetStyle, violationsOpen, onToggleViolations, planning,
}: Props) {
  const generated = map?.generatedAt ? new Date(map.generatedAt).toLocaleString() : null;
  const plans = [...planning.plans].sort((a, b) => a.slice.localeCompare(b.slice));
  return (
    <header className="header">
      <span className="brand">Keel</span>
      {map && <span className="solution">{map.solutionPath}</span>}
      {map && (
        <select
          className="field style-select" value={map.style.id} disabled={analyzing} aria-label="Architecture style"
          title={map.style.source === 'detected' ? 'Architecture style (detected)' : 'Architecture style (chosen)'}
          onChange={(e) => onSetStyle(e.target.value)}
        >
          {map.styles.map((s) => <option key={s.id} value={s.id}>{s.displayName}</option>)}
        </select>
      )}
      {map && map.violations.length > 0 && (
        <button className="violations-toggle" onClick={onToggleViolations} aria-expanded={violationsOpen}>
          {map.violations.length} violation{map.violations.length > 1 ? 's' : ''}
        </button>
      )}
      {generated && <span className="solution">analyzed {generated}</span>}
      <span className="spacer" />
      {map && (
        <div className="plan-tools" role="group" aria-label="Planning">
          <button
            className="btn" onClick={planning.onNewSlice} disabled={planning.newSliceBlocked !== null}
            title={planning.newSliceBlocked ?? 'Plan a new slice'}
          >+ New slice</button>
          <label className="plan-select">
            <span>Plan</span>
            <select
              className="field" value={planning.planSlug ?? ''}
              onChange={(e) => planning.onSelectPlan(e.target.value === '' ? null : e.target.value)}
            >
              <option value="">{plans.length === 0 ? 'No plans' : 'None selected'}</option>
              {plans.map((p) => <option key={p.slice} value={sliceSlug(p.slice)}>{p.slice}</option>)}
            </select>
          </label>
          <button
            className={`btn${planning.focused ? ' active' : ''}`} onClick={planning.onToggleFocus}
            disabled={planning.planSlug === null} aria-pressed={planning.focused}
            title={planning.planSlug === null ? 'Select a plan to focus on it' : 'Show only this plan and what it touches'}
          >Focus</button>
          {planning.save && (
            <span
              className={`save-state ${SAVE_CLASS[planning.save] ?? ''}`} role="status" aria-live="polite"
              title={planning.saveError ?? undefined}
            >{planning.save}</span>
          )}
        </div>
      )}
      {warningCount > 0 && (
        <button className="warn-toggle" onClick={onToggleWarnings} aria-expanded={warningsOpen}>
          ⚠ {warningCount} warning{warningCount > 1 ? 's' : ''}
        </button>
      )}
      <button className="btn primary" onClick={onAnalyze} disabled={analyzing}>
        {analyzing ? 'Analyzing…' : 'Re-analyze'}
      </button>
    </header>
  );
}
