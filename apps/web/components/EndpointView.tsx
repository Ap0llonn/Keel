'use client';

import type { ReactNode, SyntheticEvent } from 'react';
import type { MapColumn, MapEndpoint, MapNode } from '@keel/core';
import type { EndpointRow } from '../lib/endpoint';
import { rowIndent } from '../lib/endpointView';
import { callView, previewLine, resolveCall, type DrillFrame } from '../lib/flow';
import { displayName } from '../lib/names';
import { roleVar } from '../lib/roles';
import { ContextTags, type SelectedStep } from './FlowView';

interface Props {
  endpoint: MapEndpoint;
  rows: EndpointRow[];
  empty: boolean;
  /** The root type's flows are still being fetched. */
  loading: boolean;
  /** The root type's flows failed to load (shown instead of "No body to show"). */
  error?: string | null;
  /** The map as drawn (interfaces paired), which call targets resolve against. */
  map: { nodes: MapNode[]; columns: MapColumn[] };
  classOf: Map<string, string>;
  selectedId: string | null;
  onSelect: (s: SelectedStep | null) => void;
  onToggleFold: (rowId: string) => void;
  onChoose: (rowId: string, typeId: string) => void;
  onOpen: (f: DrillFrame) => void;
}

/** An endpoint's whole call tree in one scrolling column (see lib/endpoint expandEndpoint). */
export function EndpointView({ endpoint, rows, empty, loading, error, map, classOf, selectedId, onSelect, onToggleFold, onChoose, onOpen }: Props) {
  const roleOf = (column: string | null) => roleVar(column ? map.columns.find((c) => c.id === column)?.role : null);
  // Rows come depth-first, so the bars of a row are those of its open callers plus its own.
  const bars: string[][] = [];
  const open: string[] = [];
  for (const row of rows.slice(1)) {
    open.length = row.depth;
    if (row.depth > 0) open[row.depth - 1] = roleOf(row.column);
    bars.push([...open]);
  }

  return (
    <div className="ep-view" onClick={(e) => { if (e.target === e.currentTarget) onSelect(null); }}>
      <div className="ep-header" style={{ ['--node-color' as string]: roleOf(rows[0]?.column ?? null) }}>
        <div className="route">{endpoint.httpMethod} {endpoint.route}</div>
        <div className="sub">{displayName(endpoint.typeId)}.{endpoint.method}</div>
      </div>
      {error && (
        <div className="status-card ep-status">
          <h2>Can’t load this type’s flows</h2>
          <pre>{error}</pre>
        </div>
      )}
      {!error && empty && <p className="ep-empty">No body to show</p>}
      {loading && !error && <div className="ep-status"><div className="spinner" /></div>}
      <ul className="ep-list" role="list">
        {rows.slice(1).map((row, i) => (
          <Row
            key={row.id} row={row} map={map} classOf={classOf} bars={bars[i]!} roleOf={roleOf}
            selected={row.id === selectedId} onSelect={onSelect} onToggleFold={onToggleFold} onChoose={onChoose} onOpen={onOpen}
          />
        ))}
      </ul>
    </div>
  );
}

interface RowProps {
  row: EndpointRow;
  map: { nodes: MapNode[] };
  classOf: Map<string, string>;
  /** Left bar colours, one per call level (outermost first). */
  bars: string[];
  roleOf: (column: string | null) => string;
  selected: boolean;
  onSelect: (s: SelectedStep | null) => void;
  onToggleFold: (rowId: string) => void;
  onChoose: (rowId: string, typeId: string) => void;
  onOpen: (f: DrillFrame) => void;
}

function Row({ row, map, classOf, bars, roleOf, selected, onSelect, onToggleFold, onChoose, onOpen }: RowProps) {
  const step = row.step!;
  const indent = rowIndent(row.depth, step.context.length);
  const select = () => onSelect({ id: row.id, step, span: row.span });
  const stop = (e: SyntheticEvent) => e.stopPropagation();

  let body: ReactNode;
  let openable: DrillFrame | null = null;
  if (row.kind === 'call' && step.target) {
    // An implementation picked in the chooser reads as the call it opens.
    const res = row.callee ? { kind: 'open' as const, frame: row.callee } : resolveCall(step, map, classOf);
    if (res.kind === 'open') openable = res.frame;
    const v = callView(step, res, map, classOf);
    const foldable = row.state === 'expanded' || row.state === 'folded';
    body = (
      <div className="flow-call" style={{ ['--node-color' as string]: roleOf(v.column) }} title={openable ? 'Double-click to open' : undefined}>
        <div className="name">
          {foldable && (
            <button
              type="button" className="ep-fold" aria-expanded={row.state === 'expanded'}
              aria-label={row.state === 'expanded' ? 'Fold' : 'Unfold'}
              onClick={(e) => { stop(e); onToggleFold(row.id); }} onDoubleClick={stop}
            >{row.state === 'expanded' ? '▾' : '▸'}</button>
          )}
          <span className="label">{v.label}</span>
          {row.state === 'loading' && <span className="spinner ep-spinner" aria-label="Loading" />}
        </div>
        <div className="meta">
          {step.awaited && <span className="tag">await</span>}
          {v.via && <span className="tag">via {v.via}</span>}
          {v.mediator && <span className="tag">via mediator</span>}
          {v.implementations > 0 && <span className="tag">{v.implementations} implementations</span>}
          {row.state === 'recursive' && <span className="tag warn">recursive</span>}
          {row.state === 'depth' && <span className="tag warn">depth limit</span>}
          {row.state === 'limit' && <span className="tag warn">row limit</span>}
          <ContextTags context={step.context} />
        </div>
        {row.state === 'choose' && row.options && (
          <div className="ep-choose" role="group" aria-label="Pick an implementation">
            {row.options.map((o) => (
              <button
                key={`${o.typeId}|${o.signature}`} type="button" className="btn small"
                onClick={(e) => { stop(e); onChoose(row.id, o.typeId); }} onDoubleClick={stop}
              >{displayName(o.typeId)}</button>
            ))}
          </div>
        )}
      </div>
    );
  } else {
    body = (
      <div className={`flow-code${step.notImplemented ? ' stub' : ''}`}>
        <ContextTags context={step.context} />
        <span className="preview">{step.notImplemented ? 'not implemented' : previewLine(row.span?.text ?? '')}</span>
      </div>
    );
  }

  return (
    <li
      className={`ep-row${selected ? ' is-selected' : ''}`} style={{ paddingLeft: indent + (row.depth > 0 ? 10 : 0) }}
      tabIndex={0}
      onClick={select}
      onDoubleClick={() => { if (openable) onOpen(openable); }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(); }
      }}
    >
      {bars.map((color, k) => <span key={k} className="ep-bar" style={{ left: k * 24, background: color }} aria-hidden />)}
      {body}
    </li>
  );
}
