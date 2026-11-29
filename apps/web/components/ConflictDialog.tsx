'use client';

import { useEffect, useId, useRef } from 'react';
import { reopenIfPending } from '../lib/dialog';
import type { PlanEntry, ResolveChoice } from '../lib/planSession';

interface Props {
  entry: PlanEntry;
  onResolve: (choice: ResolveChoice) => void;
}

/** Shown when a save finds the plan file changed or unreadable on disk; nothing is dropped until the user picks. */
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
  // No readable version on disk (conflictReason 'invalid'): there is nothing to load, only to overwrite or leave.
  const invalid = entry.conflictReason === 'invalid' || entry.conflict === null;
  return (
    <dialog
      ref={ref} className="dialog" role="alertdialog" aria-labelledby={`${id}-title`} aria-describedby={`${id}-desc`}
      onCancel={(e) => e.preventDefault() /* a choice is required */}
      onClose={() => reopenIfPending(ref.current, mounted.current)}
    >
      {invalid ? (
        <>
          <h2 id={`${id}-title`}>The plan file cannot be read</h2>
          <p id={`${id}-desc`}>
            The file for the <strong>{entry.plan.slice}</strong> plan exists on disk but is not a valid plan for this
            slice (see the warnings for why), so your unsaved changes were not written.
          </p>
          <ul className="hint">
            <li><strong>Keep my version</strong> overwrites that file with what you see.</li>
            <li><strong>Keep editing</strong> leaves the file alone; your changes stay here, unsaved, until you save over it.</li>
          </ul>
          <div className="dialog-actions">
            <button type="button" className="btn" onClick={() => onResolve('later')}>Keep editing</button>
            <button type="button" className="btn primary" onClick={() => onResolve('mine')} autoFocus>Keep my version</button>
          </div>
        </>
      ) : (
        <>
          <h2 id={`${id}-title`}>This plan changed outside the app</h2>
          <p id={`${id}-desc`}>
            The file for the <strong>{entry.plan.slice}</strong> plan was modified on disk (by another tool, a git
            operation or a hand edit) while you had unsaved changes.
          </p>
          <ul className="hint">
            <li><strong>Load the file version</strong> drops your unsaved changes.</li>
            <li><strong>Keep my version</strong> overwrites the file with what you see.</li>
          </ul>
          <div className="dialog-actions">
            <button type="button" className="btn" onClick={() => onResolve('theirs')}>Load the file version</button>
            <button type="button" className="btn primary" onClick={() => onResolve('mine')} autoFocus>Keep my version</button>
          </div>
        </>
      )}
    </dialog>
  );
}
