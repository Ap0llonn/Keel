import { DEFAULT_STYLE_ID, styleById } from '../styles/schema.js';
import type { Profile } from '../profiles/schema.js';
import type { ComponentDetails, PlanDetails } from './details.js';

const code = (s: string) => `\`${s}\``;
const doneTag = (status: string) => (status === 'done' ? ' (done, skip)' : '');

/** The style, its columns and dependency rules, and the plan row's current violations. */
function architectureSection(details: PlanDetails): string[] {
  const style = styleById(details.style) ?? styleById(DEFAULT_STYLE_ID)!;
  const rules = style.rules;
  const label = new Map(style.columns.map((c) => [c.id, c.label]));
  const unchecked = !rules.columns && !rules.rowsIndependent;
  const out = ['## Architecture', '', `Style: ${style.displayName}${unchecked ? ' (no rules checked)' : ''}`, ''];
  for (const c of style.columns) out.push(`- ${c.label}: ${c.subtitle ?? c.planRoles.join(', ')}`);
  const sentences: string[] = [];
  if (rules.columns) {
    for (const c of style.columns) {
      const tos = rules.columns[c.id];
      if (!tos) continue;
      sentences.push(`- ${c.label} may depend on: ${tos.length ? tos.map((t) => label.get(t) ?? t).join(', ') : 'nothing'}.`);
    }
  }
  if (rules.rowsIndependent) sentences.push('- Slices must not depend on each other; shared code goes in Shared.');
  if (sentences.length) out.push('', ...sentences);
  if (details.violations.length) {
    out.push(
      '', '### Current violations', '',
      'Do not add new violations; leave existing ones unless the plan says to fix them.', '',
      ...details.violations.map((v) => `- ${v.message}`),
    );
  }
  out.push('');
  return out;
}

const FILES_HEADING = '## Files to create or complete';

/** A .NET metadata generic name (`Repository`1`) as source code writes it (`Repository<T>`). */
export function displayTypeName(name: string): string {
  return name.replace(/`(\d+)/g, (_, n: string) => {
    const arity = Number(n);
    return `<${arity === 1 ? 'T' : Array.from({ length: arity }, (_, i) => `T${i + 1}`).join(', ')}>`;
  });
}

function fileHeader(path: string, status: string, kind: string, name: string, project: string, namespace: string, exists: boolean): string[] {
  const lines = [`- ${code(path)}${doneTag(status)}`, `  - ${kind} ${code(name)} in project ${code(project)}, namespace ${code(namespace)}`];
  lines.push(exists ? "  - already exists: complete it, don't recreate it" : '  - new file: create it');
  return lines;
}

function interfaceEntry(c: ComponentDetails): string[] {
  const t = c.targets!;
  return [
    ...fileHeader(t.interfaceFile!, c.status, 'interface', t.interfaceName!, t.interfaceProject ?? t.project, t.interfaceNamespace ?? t.namespace, t.interfaceExists),
    `  - declares the public members of ${code(t.className)}, which implements it`,
  ];
}

function classEntry(c: ComponentDetails): string[] {
  const t = c.targets!;
  const conv = c.convention;
  const lines = fileHeader(t.file, c.status, c.kind, t.className, t.project, t.namespace, t.exists);
  if (t.interfaceName) lines.push(`  - implements: ${code(t.interfaceName)}`);
  if (conv) {
    if (conv.baseType) lines.push(`  - base type: ${code(displayTypeName(conv.baseType))}`);
    if (conv.attributes.length) lines.push(`  - attributes: ${conv.attributes.map(code).join(', ')}`);
    if (conv.constructorInjection) lines.push('  - constructor injection: inject dependencies listed under Connections');
    if (conv.examples.length) lines.push(`  - imitate: ${conv.examples.map(code).join(', ')}`);
  }
  return lines;
}

/** Markdown instructions an AI agent follows to implement a slice plan. */
export function buildBrief(details: PlanDetails, profile: Profile): string {
  const out: string[] = [];
  const placeableNew = details.components.filter((c) => c.origin === 'new' && c.placeable);
  const existing = details.components.filter((c) => c.origin === 'existing' && c.placeable);
  const notPlaceable = details.components.filter((c) => !c.placeable);

  if (details.warnings.length) {
    out.push('## Warnings', '', ...details.warnings.map((w) => `- ${w}`), '');
  }

  out.push(
    '## Goal', '',
    `Implement the ${code(details.slice)} slice planned in Keel.`,
    `Repository language: ${profile.displayName} (${code(details.language)}). Solution: ${code(details.solutionPath)}.`,
    '',
  );
  out.push(...architectureSection(details));
  out.push(
    '## Rules', '',
    "- Follow the example files' style exactly.",
    '- Create the listed files only where they are listed.',
    '- Do not rename or restructure existing code beyond the listed changes.',
    '- Call `update_status` with status `in_progress` on a component when you start it.',
    '- After each method compiles, call `update_status` with status `implemented` for that method.',
    "- When all of a component's methods are implemented (or, for a component without methods, when its file is written), call `update_status` on the component with status `implemented`.",
    '- You may mark work `implemented`, but never set `done`; only the user does.',
    '- If the plan is wrong or incomplete, keep going where possible and say what differs in the status `note` instead of improvising silently.',
    '- Items marked "(done, skip)" are finished; leave them alone.',
    '',
    FILES_HEADING, '',
  );
  if (!placeableNew.length) out.push('None.');
  for (const c of placeableNew) {
    if (c.targets!.interfaceFile && c.targets!.interfaceName) out.push(...interfaceEntry(c));
    out.push(...classEntry(c));
  }
  out.push('', '## Members', '');
  const withMembers = placeableNew.filter((c) => c.methods.length || c.properties.length);
  if (!withMembers.length) out.push('None.');
  for (const c of withMembers) {
    out.push(`### ${c.name}${doneTag(c.status)}`, '');
    for (const m of c.methods) {
      out.push(`- ${code(m.signature)}${doneTag(m.status)}${m.note ? `: ${m.note}` : ''} [${m.status}]`);
    }
    for (const p of c.properties) out.push(`- property ${code(`${p.type} ${p.name}`)}`);
    out.push('');
  }
  if (out[out.length - 1] !== '') out.push('');

  out.push('## Connections', '');
  if (!details.connections.length) out.push('None.');
  for (const k of details.connections) {
    out.push(`- ${code(k.from)} → ${code(k.to)}${k.payload ? ` (payload ${code(k.payload)})` : ''}`);
  }

  out.push('', '## Changes to existing code', '');
  const registrations = placeableNew.filter((c) => c.registration);
  const changed = existing.filter((c) => c.methods.length || c.properties.length);
  if (!changed.length && !registrations.length) out.push('None.');
  for (const c of changed) {
    out.push(`### ${c.existing!.name}${doneTag(c.status)}`, '', `File: ${code(c.existing!.file ?? 'unknown (run analyze)')}`, '');
    for (const m of c.methods) {
      out.push(`- add ${code(m.signature)}${doneTag(m.status)}${m.note ? `: ${m.note}` : ''} [${m.status}]`);
    }
    out.push('');
  }
  if (registrations.length) {
    out.push('Registrations:', '');
    for (const c of registrations) out.push(`- In ${code(c.registration!.file)} add ${code(c.registration!.line)}${doneTag(c.status)}`);
  }

  if (notPlaceable.length) {
    out.push(
      '', '## Not placeable', '',
      'Do not create or guess these. Report each with `update_status` status `planned` and a note saying why it could not be placed.', '',
    );
    for (const c of notPlaceable) {
      out.push(`- ${code(c.existing?.name ?? c.name)} (${c.kind}, id ${code(c.id)})`);
    }
  }

  out.push('', '## Status ids', '', '| id | name | kind | status |', '| --- | --- | --- | --- |');
  for (const c of details.components) {
    out.push(`| ${c.id} | ${c.existing?.name ?? c.name} | ${c.kind} | ${c.status} |`);
    for (const m of c.methods) out.push(`| ${m.id} | ${c.existing?.name ?? c.name}.${m.name} | method | ${m.status} |`);
  }
  out.push('');
  return out.join('\n');
}
