import type { AnalyzeResult } from './analyzeCommand.js';

export function printSummary(r: AnalyzeResult): string {
  const { conventions: c } = r;
  const lines = [`Solution: ${c.solutionPath}`, 'Layers:'];
  for (const l of c.layers) {
    lines.push(`  ${String(l.depth ?? '-').padEnd(3)}${l.kind.padEnd(14)}${l.role}`);
  }
  const steps = c.sliceTemplate?.steps.map((s) => (s.paired ? `${s.kind} (I+impl)` : s.kind));
  lines.push(`Slice template: ${steps?.length ? steps.join(' → ') : '(none detected)'}`);
  lines.push(`Wrote ${r.writtenPath}`);
  if (r.diagnostics.length > 0) {
    lines.push('Warnings:', ...r.diagnostics.map((d) => `  ${d}`));
  }
  return lines.join('\n');
}
