'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  CRUD_OPS, PlanEditError, createSlicePlan, profileOf,
  type ArchitectureMap, type Conventions, type CrudOp, type Plan,
} from '@slice-planner/core';

const LABEL: Record<CrudOp, string> = { get: 'Get', list: 'List', create: 'Create', update: 'Update', delete: 'Delete' };
const DEFAULT_OPS: CrudOp[] = ['get', 'list', 'create'];

interface Props {
  map: ArchitectureMap;
  conventions: Conventions;
  plans: Plan[];
  onCreate: (plan: Plan) => void;
  onClose: () => void;
}

/** Modal: slice name + CRUD operations → a new plan from the repo's slice template. */
export function NewSliceDialog({ map, conventions, plans, onCreate, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [name, setName] = useState('');
  const [ops, setOps] = useState<CrudOp[]>(DEFAULT_OPS);

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);

  // Live validation: the same core function that will create the plan.
  const result = useMemo((): { plan: Plan } | { error: string } | null => {
    const slice = name.trim();
    if (slice === '') return null;
    try {
      return { plan: createSlicePlan({ slice, ops: CRUD_OPS.filter((o) => ops.includes(o)), now: new Date() }, map, conventions, plans) };
    } catch (e) {
      if (e instanceof PlanEditError) return { error: e.message };
      throw e;
    }
  }, [name, ops, map, conventions, plans]);

  const profile = profileOf(conventions);
  const template = conventions.sliceTemplate?.steps ?? [];
  const error = result && 'error' in result ? result.error : null;

  return (
    <dialog ref={ref} className="dialog" aria-labelledby={`${id}-title`} onClose={onClose}>
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          if (!result || !('plan' in result)) return;
          // Re-create at submit time so timestamps are fresh.
          onCreate({ ...result.plan, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
        }}
      >
        <h2 id={`${id}-title`}>New slice</h2>
        <label htmlFor={`${id}-name`} className="field-label">Slice name</label>
        <input
          id={`${id}-name`} className="field mono" autoFocus spellCheck={false} placeholder="e.g. Order"
          value={name} onChange={(e) => setName(e.target.value)}
          aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : `${id}-help`}
        />
        {error
          ? <p id={`${id}-error`} className="field-error" role="alert">{error}</p>
          : <p id={`${id}-help`} className="hint">A {profile.displayName} identifier{profile.naming.wordStyle === 'pascal' ? ' in PascalCase' : ''}, singular (Order, not Orders).</p>}

        <fieldset className="ops">
          <legend className="field-label">Operations</legend>
          {CRUD_OPS.map((op) => (
            <label key={op} className="check">
              <input
                type="checkbox" checked={ops.includes(op)}
                onChange={(e) => setOps((cur) => (e.target.checked ? [...cur, op] : cur.filter((o) => o !== op)))}
              />
              {LABEL[op]}
            </label>
          ))}
        </fieldset>

        {template.length > 0 ? (
          <p className="hint">Adds a row with {template.map((s) => s.kind).join(' → ')}, named like this repo&apos;s existing slices.</p>
        ) : (
          <p className="note" role="note">
            This repo has no detected slice template, so the new plan starts as an empty row. Add components with the
            + buttons in each lane.
          </p>
        )}

        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={!result || 'error' in result}>Create plan</button>
        </div>
      </form>
    </dialog>
  );
}
