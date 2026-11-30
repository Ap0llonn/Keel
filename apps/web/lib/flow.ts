import type { ArchitectureMap, MapNode, Step, TypeFlows } from '@keel/core';
import { GAP, LANE_W, NODE_H } from './layout';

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
  map: ArchitectureMap,
  classOf: Map<string, string>,
): { kind: 'open'; frame: DrillFrame } | { kind: 'choose'; options: DrillFrame[] } | { kind: 'none' } {
  const openable = (t: { typeId: string; signature: string } | null): DrillFrame | null => {
    if (!t) return null;
    const typeId = classOf.get(t.typeId) ?? t.typeId;
    const node = map.nodes.find((n) => n.id === typeId);
    return node?.methods.some((m) => m.signature === t.signature && m.hasFlow) ? { typeId, signature: t.signature } : null;
  };
  const impls = step.implementations.map(openable).filter((f): f is DrillFrame => f !== null);
  if (impls.length === 1) return { kind: 'open', frame: impls[0] };
  if (impls.length > 1) return { kind: 'choose', options: impls };
  const direct = openable(step.target);
  return direct ? { kind: 'open', frame: direct } : { kind: 'none' };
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
