import { z } from 'zod';
import { MethodFactSchema } from '../facts/schema.js';
import { MAP_SCHEMA_VERSION, type ArchitectureMap } from './buildMap.js';

const ColumnSchema = z.enum(['entry', 'logic', 'data']);

const ArchitectureMapSchema = z.object({
  schemaVersion: z.literal(MAP_SCHEMA_VERSION),
  generatedAt: z.string(),
  solutionPath: z.string(),
  diagnostics: z.array(z.string()),
  lanes: z.array(z.object({
    kind: z.string(),
    role: z.enum(['entry', 'orchestration', 'data-access', 'model', 'other']),
    depth: z.number().nullable(),
  })),
  columns: z.array(ColumnSchema),
  rows: z.array(z.object({ name: z.string() })),
  nodes: z.array(z.object({
    id: z.string(),
    name: z.string(),
    kind: z.string().nullable(),
    lane: z.string().nullable(),
    row: z.string(),
    column: ColumnSchema,
    columnReason: z.string(),
    columnOverridden: z.boolean(),
    columnOverrideKey: z.string().optional(),
    typeKind: z.enum(['class', 'interface', 'record', 'struct', 'enum']),
    file: z.string(),
    methods: z.array(MethodFactSchema.omit({ flow: true }).extend({ hasFlow: z.boolean() })),
    hasConstructorFlow: z.boolean(),
    properties: z.array(z.object({ name: z.string(), type: z.string() })),
    dependencies: z.array(z.string()),
  })),
  edges: z.array(z.object({ from: z.string(), to: z.string(), kind: z.enum(['uses', 'implements', 'inherits', 'dispatches']) })),
});

/** A cached map, or null when it is malformed or from another format version. */
export function parseArchitectureMap(json: unknown): ArchitectureMap | null {
  const r = ArchitectureMapSchema.safeParse(json);
  return r.success ? (r.data as ArchitectureMap) : null;
}
