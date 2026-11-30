import type { FactsDocument } from '../facts/schema.js';
import { DEFAULT_STYLE_ID, STYLES } from './schema.js';

/** The id of the first built-in style whose `detect` rule matches the facts, else the default style. */
export function detectStyle(facts: FactsDocument): string {
  const projects = new Set([...facts.projects.map((p) => p.name), ...facts.types.map((t) => t.project)]);
  for (const style of STYLES) {
    const rule = style.detect;
    if (!rule) continue;
    const projectRes = (rule.projects ?? []).map((r) => new RegExp(r));
    const folderRes = (rule.folders ?? []).map((r) => new RegExp(r));
    const projectHits = projectRes.length ? [...projects].filter((p) => projectRes.some((re) => re.test(p))).length : 0;
    const folderHits = folderRes.length ? facts.types.filter((t) => folderRes.some((re) => re.test(t.file))).length : 0;
    if (projectHits + folderHits >= rule.minMatches) return style.id;
  }
  return DEFAULT_STYLE_ID;
}
