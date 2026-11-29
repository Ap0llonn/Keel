'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { NamedType, PlannedMethod } from '@slice-planner/core';

/** Returns the user-readable reason an edit was refused, or null when it was applied. */
export type Commit<T> = (value: T) => string | null;

export function ErrorText({ id, message }: { id?: string; message: string | null }) {
  if (!message) return null;
  return <p id={id} className="field-error" role="alert">{message}</p>;
}

interface DraftProps {
  label: string;
  value: string;
  onCommit: Commit<string>;
  /** `change` applies each keystroke (autosave debounces); `blur` waits for Enter or leaving the field. */
  commitOn?: 'change' | 'blur';
  multiline?: boolean;
  /** Label shown above the field; otherwise it is only announced (aria-label). */
  visibleLabel?: boolean;
  placeholder?: string;
  className?: string;
}

/**
 * A text field holding its own draft, so a value the plan refuses stays on screen with the reason
 * next to it instead of snapping back. Changes from outside (another edit, a reload) replace the
 * draft only while the field is not being edited.
 */
export function DraftInput({
  label, value, onCommit, commitOn = 'change', multiline, visibleLabel, placeholder, className,
}: DraftProps) {
  const id = useId();
  const errId = `${id}-error`;
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const focused = useRef(false);

  useEffect(() => {
    if (focused.current) return;
    setDraft(value);
    setError(null);
  }, [value]);

  const commit = (v: string) => setError(v === value ? null : onCommit(v));

  const common = {
    id,
    value: draft,
    placeholder,
    className: `field ${className ?? ''}`,
    'aria-label': visibleLabel ? undefined : label,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': error ? errId : undefined,
    onFocus: () => { focused.current = true; },
    onBlur: () => {
      focused.current = false;
      if (commitOn === 'blur') commit(draft);
    },
    onChange: (e: { target: { value: string } }) => {
      setDraft(e.target.value);
      if (commitOn === 'change') commit(e.target.value);
    },
    onKeyDown: (e: KeyboardEvent) => {
      if (commitOn !== 'blur') return;
      if (e.key === 'Enter' && !multiline) { e.preventDefault(); commit(draft); }
      if (e.key === 'Escape') { setDraft(value); setError(null); }
    },
  };
  return (
    <div className="draft">
      {visibleLabel && <label htmlFor={id} className="field-label">{label}</label>}
      {multiline ? <textarea rows={2} {...common} /> : <input type="text" spellCheck={false} {...common} />}
      <ErrorText id={errId} message={error} />
    </div>
  );
}

function freeName(base: string, taken: string[]): string {
  let name = base;
  for (let n = 2; taken.includes(name); n++) name = `${base}${n}`;
  return name;
}

interface ListProps {
  /** Singular noun for labels: "parameter", "property". */
  what: string;
  items: NamedType[];
  onChange: Commit<NamedType[]>;
  /** Base name for a new row. */
  newName: string;
}

/** Rows of `type name` pairs (parameters, properties), each field edited in place. */
export function NamedTypeList({ what, items, onChange, newName }: ListProps) {
  const [error, setError] = useState<string | null>(null);
  const replace = (i: number, patch: Partial<NamedType>) =>
    onChange(items.map((it, j) => (j === i ? { ...it, ...patch } : it)));
  return (
    <div className="named-list">
      {items.length === 0 && <p className="empty">No {what}s</p>}
      {items.map((it, i) => (
        <div className="named-row" key={i}>
          <DraftInput label={`${what} ${i + 1} type`} value={it.type} onCommit={(type) => replace(i, { type })} className="mono" />
          <DraftInput label={`${what} ${i + 1} name`} value={it.name} onCommit={(name) => replace(i, { name })} className="mono" />
          <button
            type="button" className="icon-btn" aria-label={`Remove ${what} ${it.name}`} title={`Remove ${what}`}
            onClick={() => setError(onChange(items.filter((_, j) => j !== i)))}
          >×</button>
        </div>
      ))}
      <button
        type="button" className="btn small"
        onClick={() => setError(onChange([...items, { name: freeName(newName, items.map((x) => x.name)), type: 'string' }]))}
      >+ Add {what}</button>
      <ErrorText message={error} />
    </div>
  );
}

interface MethodProps {
  method: PlannedMethod;
  onUpdate: Commit<Partial<Omit<PlannedMethod, 'id' | 'status'>>>;
  onRemove: () => string | null;
}

export function MethodEditor({ method, onUpdate, onRemove }: MethodProps) {
  const [error, setError] = useState<string | null>(null);
  return (
    <fieldset className="method">
      <legend className="mono">{method.name}({method.params.map((p) => `${p.type} ${p.name}`).join(', ')}): {method.returnType}</legend>
      <DraftInput label="Method name" visibleLabel value={method.name} onCommit={(name) => onUpdate({ name })} className="mono" />
      <span className="field-label">Parameters</span>
      <NamedTypeList what="parameter" newName="arg" items={method.params} onChange={(params) => onUpdate({ params })} />
      <DraftInput label="Return type" visibleLabel value={method.returnType} onCommit={(returnType) => onUpdate({ returnType })} className="mono" />
      <DraftInput label="Intent note" visibleLabel multiline value={method.note} onCommit={(note) => onUpdate({ note })} placeholder="What should it do?" />
      <button type="button" className="btn small danger" onClick={() => setError(onRemove())}>Remove method</button>
      <ErrorText message={error} />
    </fieldset>
  );
}
