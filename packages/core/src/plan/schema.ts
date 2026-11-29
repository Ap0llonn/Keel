import { z } from 'zod';
import { CSHARP_PROFILE, type Profile } from '../profiles/schema.js';

export const PLAN_SCHEMA_VERSION = 1;

export const PLAN_STATUSES = ['planned', 'in_progress', 'implemented', 'done'] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];
/** The number of activity entries a plan keeps (the newest). */
export const ACTIVITY_LIMIT = 200;

export interface ActivityEntry {
  at: string; by: 'agent' | 'user'; componentId: string; methodId: string | null; status: PlanStatus; note: string;
}

export interface NamedType { name: string; type: string }
export interface PlannedMethod {
  id: string; name: string; params: NamedType[]; returnType: string; note: string; status: PlanStatus;
}
export interface PlanComponent {
  id: string; origin: 'new' | 'existing'; kind: string;
  /** For an `existing` component this is the map node id. */
  name: string;
  /** Null for existing components. */
  stem: string | null;
  methods: PlannedMethod[]; properties: NamedType[]; status: PlanStatus;
}
export interface PlanConnection { id: string; from: string; to: string; payload: string | null }
export interface Plan {
  schemaVersion: 1; slice: string; createdAt: string; updatedAt: string;
  components: PlanComponent[]; connections: PlanConnection[];
  activity: ActivityEntry[];
}
/** A plan as loaded by an adapter; `hash` is the sha256 hex of the plan file bytes. */
export interface StoredPlan { plan: Plan; hash: string }

export class PlanValidationError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid plan:\n  ${problems.join('\n  ')}`);
    this.name = 'PlanValidationError';
  }
}

/** Whether `s` is a valid identifier in the profile's language. */
export function isIdentifier(s: string, profile: Profile = CSHARP_PROFILE): boolean {
  return new RegExp(`^(?:${profile.naming.identifier})$`).test(s);
}

/** 'OrderItem' -> 'order-item', 'HTTPLog' -> 'http-log'. */
export function sliceSlug(slice: string): string {
  return slice
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .replace(/_+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .toLowerCase();
}

/** Shape only: plan files load for any language; `checkPlanIdentifiers` applies the language's rule. */
const IdentifierSchema = z.string().min(1).regex(/^\S+$/, { message: 'must be a non-empty name without whitespace' });
const looseName = (s: string) => IdentifierSchema.safeParse(s).success;

const PlanStatusSchema = z.enum(PLAN_STATUSES);

const ActivityEntrySchema = z.object({
  at: z.string(),
  by: z.enum(['agent', 'user']),
  componentId: z.string().min(1),
  methodId: z.string().min(1).nullable(),
  status: PlanStatusSchema,
  note: z.string(),
}).strict();

const NamedTypeSchema = z.object({ name: IdentifierSchema, type: z.string().min(1) }).strict();

const PlannedMethodSchema = z.object({
  id: z.string().min(1),
  name: IdentifierSchema,
  params: z.array(NamedTypeSchema),
  returnType: z.string().min(1),
  note: z.string(),
  status: PlanStatusSchema,
}).strict();

const PlanComponentSchema = z.object({
  id: z.string().min(1),
  origin: z.enum(['new', 'existing']),
  kind: z.string(),
  name: z.string().min(1),
  stem: z.string().nullable(),
  methods: z.array(PlannedMethodSchema),
  properties: z.array(NamedTypeSchema),
  status: PlanStatusSchema,
}).strict().superRefine((c, ctx) => {
  if (c.origin === 'new' && !looseName(c.name)) {
    ctx.addIssue({ code: 'custom', path: ['name'], message: `"${c.name}" is not a valid identifier` });
  }
});

const PlanConnectionSchema = z.object({
  id: z.string().min(1),
  from: z.string().min(1),
  to: z.string().min(1),
  payload: z.string().nullable(),
}).strict();

const PlanSchema = z.object({
  schemaVersion: z.literal(PLAN_SCHEMA_VERSION),
  slice: IdentifierSchema.refine((s) => /[A-Za-z0-9]/.test(s), {
    message: 'must contain at least one letter or digit',
  }),
  createdAt: z.string(),
  updatedAt: z.string(),
  components: z.array(PlanComponentSchema),
  connections: z.array(PlanConnectionSchema),
  activity: z.array(ActivityEntrySchema).default([]),
}).strict().superRefine((p, ctx) => {
  const seen = new Set<string>();
  p.components.forEach((c, i) => {
    if (seen.has(c.id)) {
      ctx.addIssue({ code: 'custom', path: ['components', i, 'id'], message: `duplicate component id "${c.id}"` });
    }
    seen.add(c.id);
    const methodIds = new Set<string>();
    c.methods.forEach((m, j) => {
      if (methodIds.has(m.id)) {
        ctx.addIssue({ code: 'custom', path: ['components', i, 'methods', j, 'id'], message: `duplicate method id "${m.id}"` });
      }
      methodIds.add(m.id);
    });
  });
  const connectionIds = new Set<string>();
  p.connections.forEach((k, i) => {
    if (connectionIds.has(k.id)) {
      ctx.addIssue({ code: 'custom', path: ['connections', i, 'id'], message: `duplicate connection id "${k.id}"` });
    }
    connectionIds.add(k.id);
  });
});

export function parsePlan(json: unknown): Plan {
  const result = PlanSchema.safeParse(json);
  if (!result.success) {
    throw new PlanValidationError(result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  }
  return result.data;
}

export function serializePlan(plan: Plan): string {
  return `${JSON.stringify(plan, null, 2)}\n`;
}
