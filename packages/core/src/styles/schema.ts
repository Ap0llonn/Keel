import { z } from 'zod';
import type { Role } from '../layers/orderLayers.js';
import type { Column } from '../map/columns.js';
import cleanData from './clean.json' with { type: 'json' };
import verticalSlicesData from './vertical-slices.json' with { type: 'json' };
import layeredData from './layered.json' with { type: 'json' };

/** The three columns the layered placement computes. */
export type LayerColumn = Column;

const regex = z.string().refine(
  (s) => {
    try {
      new RegExp(s);
      return true;
    } catch {
      return false;
    }
  },
  { message: 'must be a valid regular expression' },
);

const LayerColumnSchema = z.enum(['entry', 'logic', 'data']);
const RoleSchema = z.enum(['entry', 'orchestration', 'data-access', 'model', 'other']) satisfies z.ZodType<Role>;

const MatcherSchema = z.strictObject({
  project: regex.optional(),
  namespace: regex.optional(),
  file: regex.optional(),
  layer: LayerColumnSchema.optional(),
});

const StyleColumnSchema = z.strictObject({
  id: z.string().min(1),
  label: z.string().min(1),
  subtitle: z.string().nullable(),
  role: z.enum(['entry', 'orchestration', 'data-access', 'model']),
  place: z.array(MatcherSchema),
  fallbackFromLayer: LayerColumnSchema.nullable(),
  planRoles: z.array(RoleSchema),
});

const RowsSchema = z.discriminatedUnion('source', [
  z.strictObject({ source: z.literal('slices') }),
  z.strictObject({
    source: z.literal('folders'),
    featureRoots: z.array(z.string()),
    sharedRoots: z.array(z.string()),
  }),
]);

const RulesSchema = z.strictObject({
  columns: z.record(z.string(), z.array(z.string())).nullable(),
  rowsIndependent: z.boolean(),
});

const DetectSchema = z.strictObject({
  projects: z.array(regex).optional(),
  folders: z.array(regex).optional(),
  minMatches: z.number().int().min(1),
});

export const StyleSchema = z
  .strictObject({
    id: z.string().min(1),
    displayName: z.string().min(1),
    columns: z.array(StyleColumnSchema).min(1),
    rows: RowsSchema,
    rules: RulesSchema,
    detect: DetectSchema.nullable(),
  })
  .superRefine((style, ctx) => {
    const ids = new Set(style.columns.map((c) => c.id));
    if (ids.size !== style.columns.length) ctx.addIssue({ code: 'custom', message: 'column ids must be unique', path: ['columns'] });
    const rules = style.rules.columns;
    if (!rules) return;
    for (const [from, tos] of Object.entries(rules)) {
      if (!ids.has(from)) ctx.addIssue({ code: 'custom', message: `rules.columns names unknown column "${from}"`, path: ['rules', 'columns', from] });
      for (const to of tos) {
        if (!ids.has(to)) ctx.addIssue({ code: 'custom', message: `rules.columns.${from} names unknown column "${to}"`, path: ['rules', 'columns', from] });
      }
    }
  });

export type Matcher = z.infer<typeof MatcherSchema>;
export type StyleColumn = z.infer<typeof StyleColumnSchema>;
export type StyleRows = z.infer<typeof RowsSchema>;
export type StyleRules = z.infer<typeof RulesSchema>;
export type StyleDetect = z.infer<typeof DetectSchema>;
export type Style = z.infer<typeof StyleSchema>;

/** Validates a style definition; throws an Error whose message lists every problem. */
export function parseStyle(json: unknown): Style {
  const result = StyleSchema.safeParse(json);
  if (result.success) return result.data;
  const lines = result.error.issues.map((i) => `${i.path.length ? i.path.join('.') + ': ' : ''}${i.message}`);
  throw new Error(`Invalid architecture style: ${lines.join('; ')}`);
}

/** Detection order: clean, then vertical-slices; layered is the fallback. */
export const STYLES: readonly Style[] = [cleanData, verticalSlicesData, layeredData].map(parseStyle);

export const DEFAULT_STYLE_ID = 'layered';

export function styleById(id: string): Style | undefined {
  return STYLES.find((s) => s.id === id);
}
