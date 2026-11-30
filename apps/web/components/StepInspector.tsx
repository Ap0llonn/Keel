'use client';

import type { MapNode } from '@keel/core';
import { callView, resolveCall, spanLines, trailLabel, type DrillFrame } from '../lib/flow';
import { displayName } from '../lib/names';
import type { SelectedStep } from './FlowView';

interface Props {
  selected: SelectedStep;
  /** The map as drawn (interfaces paired). */
  map: { nodes: MapNode[] };
  classOf: Map<string, string>;
  onOpen: (frame: DrillFrame) => void;
  onClose: () => void;
}

export function StepInspector({ selected, map, classOf, onOpen, onClose }: Props) {
  const { step, span } = selected;
  const target = step.kind === 'call' ? step.target : null;
  const resolution = target ? resolveCall(step, map, classOf) : null;
  const view = target && resolution ? callView(step, resolution, map, classOf) : null;
  const title = view ? view.label : step.notImplemented ? 'Not implemented' : 'Code';

  return (
    <aside className="inspector" aria-label="Step details">
      <button className="close" onClick={onClose} aria-label="Close details">×</button>
      <h3>{title}</h3>
      <div className="sub">
        <span>{step.kind === 'call' ? 'Call' : 'Code'}</span>
        {step.awaited && <span className="tag">await</span>}
        {view?.via && <span className="tag">via {view.via}</span>}
      </div>
      {span && (
        <div className="sub mono" style={{ marginTop: 6 }}>
          {span.file} · {span.startLine === span.endLine ? `line ${span.startLine}` : `lines ${span.startLine}–${span.endLine}`}
        </div>
      )}

      {step.context.length > 0 && (
        <section aria-label="Inside">
          <h4>Inside</h4>
          <ul>{step.context.map((t, i) => <li key={i}><span className="tag ctx">{t.kind}</span> {t.label}</li>)}</ul>
        </section>
      )}

      {target && resolution && (
        <section aria-label="Target">
          <h4>Target</h4>
          <p className="mono target-sig">{displayName(target.typeId)}.{target.signature}</p>
          {resolution.kind === 'open' && (
            <button type="button" className="btn small primary" onClick={() => onOpen(resolution.frame)}>
              Open {trailLabel(resolution.frame)}
            </button>
          )}
          {resolution.kind === 'choose' && (
            <>
              <p className="hint">{resolution.options.length} implementations — pick one to open:</p>
              <ul>
                {resolution.options.map((o) => (
                  <li key={`${o.typeId}|${o.signature}`}>
                    <button type="button" className="link" onClick={() => onOpen(o)}>{trailLabel(o)}</button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}

      {span && (
        <section aria-label="Source">
          <h4>Source</h4>
          <pre className="source">
            {spanLines(span).map((l, i) => (
              <div key={i} className="source-line"><span className="ln">{l.n ?? ''}</span>{l.text}</div>
            ))}
          </pre>
        </section>
      )}
    </aside>
  );
}
