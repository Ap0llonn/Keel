import type { Flow, MapNode, Span, Step, TypeFlows } from '@keel/core';
import { resolveCall, type DrillFrame } from './flow';

/** Rows at this depth are not expanded further. */
export const MAX_DEPTH = 10;
/** The rows array stops growing here (a method reached from many call sites is re-expanded at each). */
export const MAX_ROWS = 2000;

export type RowState = 'expanded' | 'folded' | 'choose' | 'recursive' | 'depth' | 'loading' | 'leaf' | 'limit';

export interface EndpointRow {
  /** 'root' for the header; step rows: the chain of step indexes from the root ('2', '2/0', '2/0/3'). */
  id: string;
  kind: 'header' | 'call' | 'code';
  /** Header and root steps: 0. */
  depth: number;
  /** The method the row belongs to (header: the root method). */
  frame: DrillFrame;
  /** Map column of frame.typeId (left bar colour). */
  column: string | null;
  step?: Step;
  span?: Span;
  /** Call rows only. */
  state?: RowState;
  /** expanded | folded | loading | recursive | depth | limit */
  callee?: DrillFrame;
  /** choose */
  options?: DrillFrame[];
}

const methodFlow = (flows: TypeFlows, signature: string): Flow | null =>
  signature === '.ctor' ? flows.constructorFlow : flows.methods.find((m) => m.signature === signature)?.flow ?? null;

const pathKey = (f: DrillFrame) => `${f.typeId}::${f.signature ?? ''}`;

/**
 * An endpoint's call chain unfolded depth-first into one column: each call is followed by the steps of the method it
 * opens (via `resolveCall`, so a call is never expanded into a guessed method). A callee already on the path from the
 * root is `recursive`, rows at `MAX_DEPTH` are not expanded, so the tree is always finite.
 *
 * Row cap: once `rows.length` reaches `maxRows` nothing more is emitted, except that the first call that would have
 * been shown with a resolved callee is emitted as `limit` (never expanded, never added to `missing`). So rows never
 * exceed `maxRows + 1`, and everything fetched-or-requested comes from rows shown before the cap.
 *
 * `loading` is true only while the root type's flows are not fetched yet; `empty` when the root method has no body or
 * no steps.
 */
export function expandEndpoint(
  root: DrillFrame & { signature: string },
  input: {
    /** undefined = not fetched yet, null = failed. */
    flowsOf: (typeId: string) => TypeFlows | null | undefined;
    map: { nodes: MapNode[] };
    classOf: Map<string, string>;
    /** Row id → chosen option typeId. */
    choices: Record<string, string>;
    folded: ReadonlySet<string>;
    maxRows?: number;
  },
): { rows: EndpointRow[]; missing: string[]; empty: boolean; loading: boolean } {
  const { flowsOf, map, classOf, choices, folded, maxRows = MAX_ROWS } = input;
  let limited = false;
  const columnOf = (typeId: string) => map.nodes.find((n) => n.id === typeId)?.column ?? null;
  const rows: EndpointRow[] = [];
  const missing: string[] = [];
  const need = (typeId: string) => { if (!missing.includes(typeId)) missing.push(typeId); };

  const rootFrame: DrillFrame = { typeId: root.typeId, signature: root.signature };
  rows.push({ id: 'root', kind: 'header', depth: 0, frame: rootFrame, column: columnOf(root.typeId) });

  const rootFlows = flowsOf(root.typeId);
  if (rootFlows === undefined) {
    need(root.typeId);
    return { rows, missing, empty: false, loading: true };
  }
  const rootFlow = rootFlows === null ? null : methodFlow(rootFlows, root.signature);
  if (!rootFlow || rootFlow.steps.length === 0) return { rows, missing, empty: true, loading: false };

  const walk = (flow: Flow, frame: DrillFrame, prefix: string, depth: number, path: ReadonlySet<string>) => {
    const column = columnOf(frame.typeId);
    flow.steps.forEach((step, index) => {
      const id = prefix ? `${prefix}/${index}` : String(index);
      const base = { id, depth, frame, column, step, span: flow.spans[step.span] };
      if (rows.length >= maxRows) {
        if (limited || step.kind !== 'call') return;
        const res = resolveCall(step, map, classOf);
        const callee = res.kind === 'open' ? res.frame : res.kind === 'choose' ? res.options.find((o) => o.typeId === choices[id]) : undefined;
        if (!callee) return;
        limited = true;
        rows.push({ ...base, kind: 'call', state: 'limit', callee });
        return;
      }
      if (step.kind !== 'call') {
        rows.push({ ...base, kind: 'code' });
        return;
      }
      const res = resolveCall(step, map, classOf);
      let callee: DrillFrame | null = null;
      if (res.kind === 'open') callee = res.frame;
      else if (res.kind === 'choose') {
        callee = res.options.find((o) => o.typeId === choices[id]) ?? null;
        if (!callee) {
          rows.push({ ...base, kind: 'call', state: 'choose', options: res.options });
          return;
        }
      }
      if (!callee) {
        rows.push({ ...base, kind: 'call', state: 'leaf' });
        return;
      }
      const row = (state: RowState) => rows.push({ ...base, kind: 'call', state, callee: callee! });
      if (path.has(pathKey(callee))) return row('recursive');
      if (depth >= MAX_DEPTH) return row('depth');
      if (folded.has(id)) return row('folded');
      const flows = flowsOf(callee.typeId);
      if (flows === undefined) {
        need(callee.typeId);
        return row('loading');
      }
      const calleeFlow = flows === null ? null : methodFlow(flows, callee.signature ?? '');
      if (!calleeFlow) {
        rows.push({ ...base, kind: 'call', state: 'leaf' });
        return;
      }
      row('expanded');
      walk(calleeFlow, callee, id, depth + 1, new Set([...path, pathKey(callee)]));
    });
  };
  walk(rootFlow, rootFrame, '', 0, new Set([pathKey(rootFrame)]));
  return { rows, missing, empty: false, loading: false };
}
