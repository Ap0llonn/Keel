import { ProfileOverrideSchema, ProfileSchema, builtinProfile, type Profile } from './schema.js';

export type ProfileLayer = { path: string; json: unknown } | { path: string; error: string };

export interface ResolvedProfile {
  value: Profile | null;
  sources: string[];
  warnings: string[];
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Objects merge recursively; anything else (including null and arrays) in `override` replaces. */
export function mergeProfile(base: unknown, override: unknown): unknown {
  if (!isPlainObject(override)) return override === undefined ? base : override;
  const out: Record<string, unknown> = isPlainObject(base) ? { ...base } : {};
  for (const [key, value] of Object.entries(override)) {
    if (value === undefined) continue;
    out[key] = isPlainObject(value) ? mergeProfile(out[key], value) : value;
  }
  return out;
}

export function resolveProfile(language: string, layers: ProfileLayer[]): ResolvedProfile {
  const warnings: string[] = [];
  const sources: string[] = [];
  let merged: unknown = structuredClone(builtinProfile(language) ?? {});

  for (const layer of layers) {
    if ('error' in layer) {
      warnings.push(`${layer.path}: ${layer.error}`);
      continue;
    }
    const parsed = ProfileOverrideSchema.safeParse(layer.json);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        warnings.push(`${layer.path}: ${issue.path.join('.') || '(root)'}: ${issue.message}`);
      }
      continue;
    }
    if (parsed.data.language !== undefined && parsed.data.language !== language) {
      warnings.push(`${layer.path}: language "${parsed.data.language}" does not match "${language}"; file skipped`);
      continue;
    }
    merged = mergeProfile(merged, parsed.data);
    sources.push(layer.path);
  }

  const final = ProfileSchema.safeParse(isPlainObject(merged) ? { language, ...merged } : merged);
  if (final.success) return { value: final.data, sources, warnings };

  const missing = final.error.issues.map((i) => i.path.join('.') || '(root)').join(', ');
  warnings.push(
    `No profile for "${language}": add .planner/profiles/${language}.json (see slice-planner profile show --language csharp for the format).${sources.length > 0 ? ` Missing or invalid: ${missing}` : ''}`,
  );
  return { value: null, sources, warnings };
}
