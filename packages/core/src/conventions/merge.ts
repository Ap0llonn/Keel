import type { Conventions } from './schema.js';

/** Re-analysis result wins, except entries the user (or AI) edited. */
export function mergeConventions(previous: Conventions | null, fresh: Conventions): Conventions {
  if (!previous) return fresh;
  const prevByKind = new Map(previous.components.map((c) => [c.kind, c]));
  const freshKinds = new Set(fresh.components.map((c) => c.kind));

  const components = fresh.components.map((c) => {
    const prev = prevByKind.get(c.kind);
    return prev && prev.source !== 'detected' ? prev : c;
  });
  for (const prev of previous.components) {
    if (!freshKinds.has(prev.kind) && prev.source === 'user-edited') components.push(prev);
  }

  const sliceTemplate =
    previous.sliceTemplate && previous.sliceTemplate.source !== 'detected'
      ? previous.sliceTemplate
      : fresh.sliceTemplate;

  return {
    ...fresh,
    components,
    sliceTemplate,
    architecture: previous.architecture?.source === 'user-edited' ? previous.architecture : fresh.architecture,
    language: fresh.language,
    profile: fresh.profile,
    ...(previous.columns ? { columns: previous.columns } : {}),
  };
}
