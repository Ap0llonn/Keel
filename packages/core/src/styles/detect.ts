import type { FactsDocument } from '../facts/schema.js';
import { DEFAULT_STYLE_ID, STYLES } from './schema.js';

const DEFAULT_REASON = 'No Clean Architecture projects or feature folders found';

/** The first built-in style whose `detect` rule matches the facts (else the default style), with why. */
export function detectStyleWithReason(facts: FactsDocument): { id: string; reason: string } {
  const projects = new Set([...facts.projects.map((p) => p.name), ...facts.types.map((t) => t.project)]);
  for (const style of STYLES) {
    const rule = style.detect;
    if (!rule) continue;
    const projectRes = (rule.projects ?? []).map((r) => new RegExp(r));
    const folderRes = (rule.folders ?? []).map((r) => new RegExp(r));
    const matchedProjects = projectRes.length ? [...projects].filter((p) => projectRes.some((re) => re.test(p))).sort() : [];
    const folders = new Set<string>();
    let folderHits = 0;
    if (folderRes.length) {
      for (const t of facts.types) {
        const re = folderRes.find((r) => r.test(t.file));
        if (!re) continue;
        folderHits++;
        const hit = re.exec(t.file)![0].replace(/^\/+|\/+$/g, '');
        folders.add(hit.split('/').slice(0, 2).join('/'));
      }
    }
    if (matchedProjects.length + folderHits < rule.minMatches) continue;
    const parts: string[] = [];
    if (matchedProjects.length) parts.push(`Projects ${matchedProjects.join(', ')}`);
    if (folderHits) parts.push(`${folderHits} types in feature folders (${[...folders].sort().join(', ')})`);
    return { id: style.id, reason: parts.join('; ') };
  }
  return { id: DEFAULT_STYLE_ID, reason: DEFAULT_REASON };
}

/** The id of the first built-in style whose `detect` rule matches the facts, else the default style. */
export function detectStyle(facts: FactsDocument): string {
  return detectStyleWithReason(facts).id;
}
