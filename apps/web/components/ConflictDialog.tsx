'use client';

import { useEffect, useId, useRef } from 'react';
import { reopenIfPending } from '../lib/dialog';
import type { PlanEntry } from '../lib/planSession';

interface Props {
  entry: PlanEntry;
  onResolve: (choice: 'theirs' | 'mine') => void;
}

/** Shown when a save finds the plan file changed on disk; nothing is dropped until the user picks. */
export function ConflictDialog({ entry, onResolve }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  // Mounted = conflict unresolved: the parent unmounts this once the user picks.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => {
      mounted.current = false;
      d?.close();
    };
  }, []);
  const deleted = entry.conflict === null;
  return (
    <dialog
      ref={ref} className="dialog" role="alertdialog" aria-labelledby={`${id}-title`} aria-describedby={`${id}-desc`}
      onCancel={(e) => e.preventDefault() /* a choice is required */}
      onClose={() => reopenIfPending(ref.current, mounted.current)}
    >
      <h2 id={`${id}-title`}>This plan changed outside the app</h2>
      <p id={`${id}-desc`}>
        The file for the <strong>{entry.plan.slice}</strong> plan was {deleted ? 'deleted' : 'modified'} on disk (by
        another tool, a git operation or a hand edit) while you had unsaved changes.
      </p>
      <ul className="hint">
        <li><strong>Load the file version</strong> drops your unsaved changes{deleted ? ' and removes the plan' : ''}.</li>
        <li><strong>Keep my version</strong> overwrites the file with what you see.</li>
      </ul>
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={() => onResolve('theirs')}>Load the file version</button>
        <button type="button" className="btn primary" onClick={() => onResolve('mine')} autoFocus>Keep my version</button>
      </div>
    </dialog>
  );
}
