import type { MapNode, Span, Step, TypeFlows } from '@keel/core';
import { GAP, LANE_W, NODE_H } from './layout';
import { displayName } from './names';

export type DrillFrame = { typeId: string; signature?: string };
export type DrillAction =
  | { type: 'open'; frame: DrillFrame }
  | { type: 'back' }
  | { type: 'to'; index: number }
  | { type: 'close' };

/** The stack of types (and optionally a focused method) the user drilled into. */
export function drillReducer(stack: DrillFrame[], action: DrillAction): DrillFrame[] {
  switch (action.type) {
    case 'open': return [...stack, action.frame];
    case 'back': return stack.slice(0, -1);
    case 'to': return stack.slice(0, action.index + 1);
    case 'close': return [];
  }
}

export function canOpenFlow(node: MapNode, isPlanned: boolean, isInterface: boolean): { ok: true } | { ok: false; reason: string } {
  if (isPlanned) return { ok: false, reason: 'Planned components have no code yet' };
  if (isInterface) return { ok: false, reason: 'Interfaces have no code' };
  if (!node.hasConstructorFlow && !node.methods.some((m) => m.hasFlow)) return { ok: false, reason: 'No method bodies' };
  return { ok: true };
}

export function resolveCall(
  step: Step,
  map: { nodes: MapNode[] },
  classOf: Map<string, string>,
): { kind: 'open'; frame: DrillFrame } | { kind: 'choose'; options: DrillFrame[] } | { kind: 'none' } {
  const openable = (t: { typeId: string; signature: string } | null): DrillFrame | null => {
    if (!t) return null;
    const typeId = classOf.get(t.typeId) ?? t.typeId;
    const node = map.nodes.find((n) => n.id === typeId);
    return node?.methods.some((m) => m.signature === t.signature && m.hasFlow) ? { typeId, signature: t.signature } : null;
  };
  // Decided on the implementation count, not on how many are openable: better not drillable than wrong.
  const { implementations } = step;
  if (implementations.length > 1) {
    const options = implementations.map(openable).filter((f): f is DrillFrame => f !== null);
    return options.length > 0 ? { kind: 'choose', options } : { kind: 'none' };
  }
  if (implementations.length === 1) {
    const only = openable(implementations[0]!);
    return only ? { kind: 'open', frame: only } : { kind: 'none' };
  }
  // No implementation listed for an interface call: its paired class is a guess, so it is not drillable.
  const target = step.target;
  if (!target || classOf.has(target.typeId)) return { kind: 'none' };
  if (map.nodes.find((n) => n.id === target.typeId)?.typeKind === 'interface') return { kind: 'none' };
  const direct = openable(target);
  return direct ? { kind: 'open', frame: direct } : { kind: 'none' };
}

export type CallResolution = ReturnType<typeof resolveCall>;

/** First non-empty line of a span's text, trimmed (a code node's one-line preview). */
export function previewLine(text: string): string {
  return text.split('\n').map((l) => l.trim()).find((l) => l.length > 0) ?? '';
}

/** Trail entry: `Type` or `Type.signature`. */
export function trailLabel(frame: DrillFrame): string {
  return frame.signature ? `${displayName(frame.typeId)}.${frame.signature}` : displayName(frame.typeId);
}

const SPAN_CAP = 200;

/** A span's lines with their source line numbers; the "…" marker past the cap has none. */
export function spanLines(span: Span): { n: number | null; text: string }[] {
  return span.text.split('\n').map((text, i) => ({ n: i === SPAN_CAP && text === '…' ? null : span.startLine + i, text }));
}

/**
 * How a call node reads: `Type.Method` of the implementation it opens (with the interface it is called through),
 * or of the target; the implementation count when there are several; the map column of the type it lands on
 * (null when that type is not on the map); whether the call goes through a mediator (dispatched).
 */
export function callView(
  step: Step,
  resolution: CallResolution,
  map: { nodes: MapNode[] },
  classOf: Map<string, string>,
): { label: string; via: string | null; implementations: number; column: string | null; mediator: boolean } {
  const target = step.target!;
  const opened = resolution.kind === 'open' ? resolution.frame : null;
  const typeId = opened?.typeId ?? target.typeId;
  const signature = opened?.signature ?? target.signature;
  const method = signature.split('(')[0];
  const onMap = map.nodes.find((n) => n.id === (classOf.get(typeId) ?? typeId));
  return {
    label: `${displayName(typeId)}.${method}`,
    via: opened && opened.typeId !== target.typeId ? displayName(target.typeId) : null,
    implementations: step.implementations.length > 1 ? step.implementations.length : 0,
    column: onMap?.column ?? null,
    mediator: step.dispatched === true,
  };
}

/** Flows fetched per type id, tagged with the analysis (map `generatedAt`) they were read under. */
export type FlowCache = Record<string, { gen: string; data: TypeFlows | { error: string } }>;

/** A type's flows are fetched once per analysis. */
export function needsFetch(cache: FlowCache, typeId: string, gen: string): boolean {
  return cache[typeId]?.gen !== gen;
}

/** Stores a fetched result unless it was read under an older analysis than `currentGen`. */
export function storeFlow(cache: FlowCache, typeId: string, entry: FlowCache[string], currentGen: string): FlowCache {
  return entry.gen === currentGen ? { ...cache, [typeId]: entry } : cache;
}

export interface FlowNode {
  id: string;
  kind: 'header' | 'call' | 'code';
  x: number;
  y: number;
  /** Signature of the column ('.ctor' for the constructor). */
  column: string;
  step?: Step;
  stepIndex?: number;
  focused?: boolean;
}
export interface FlowEdge { id: string; source: string; target: string }

const INDENT = 16;
const STEP_PITCH = NODE_H + GAP;

/** One column per method that has a flow (constructor first), steps stacked under a header. */
export function flowLayout(flows: TypeFlows, focus?: string): { nodes: FlowNode[]; edges: FlowEdge[] } {
  const columns = [
    ...(flows.constructorFlow ? [{ signature: '.ctor', flow: flows.constructorFlow }] : []),
    ...flows.methods.flatMap((m) => (m.flow ? [{ signature: m.signature, flow: m.flow }] : [])),
  ];
  const nodes: FlowNode[] = [];
  const edges: FlowEdge[] = [];
  columns.forEach(({ signature, flow }, i) => {
    const x = i * LANE_W;
    const focused = signature === focus ? true : undefined;
    const headerId = `${signature}#h`;
    nodes.push({ id: headerId, kind: 'header', x, y: 0, column: signature, ...(focused && { focused }) });
    let prev = headerId;
    flow.steps.forEach((step, index) => {
      const id = `${signature}#${index}`;
      nodes.push({
        id, kind: step.kind, x: x + INDENT * step.context.length, y: (index + 1) * STEP_PITCH,
        column: signature, step, stepIndex: index, ...(focused && { focused }),
      });
      edges.push({ id: `${prev}->${id}`, source: prev, target: id });
      prev = id;
    });
  });
  return { nodes, edges };
}
