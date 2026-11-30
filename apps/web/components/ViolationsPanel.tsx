'use client';

import { useEffect } from 'react';
import type { Violation } from '@keel/core';
import { modalOpen } from '../lib/dialog';
import { groupByRule, RULE_LABEL } from '../lib/violations';

interface Props {
  violations: Violation[];
  /** Selects the type the violating edge starts from. */
  onSelect: (typeId: string) => void;
  onClose: () => void;
}

/** The map's violations grouped by rule; clicking one selects its source type. Esc closes it. */
export function ViolationsPanel({ violations, onSelect, onClose }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || modalOpen(document)) return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="violations" role="dialog" aria-label="Violations">
      {groupByRule(violations).map((g) => (
        <section key={g.rule}>
          <h4>{RULE_LABEL[g.rule]} ({g.violations.length})</h4>
          <ul>
            {g.violations.map((v, i) => (
              <li key={`${v.from}>${v.to}>${v.edgeKind}>${i}`}>
                <button type="button" className="link" onClick={() => onSelect(v.from)}>{v.message}</button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
