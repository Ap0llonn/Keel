import { z } from 'zod';

export const AccessibilitySchema = z.enum(['public', 'internal', 'protected', 'private']);
export const BodyKindSchema = z.enum(['notImplemented', 'implemented', 'none']);
export const LifetimeSchema = z.string().min(1);

const NamedType = z.object({ name: z.string(), type: z.string() }).strict();

export const TagSchema = z
  .object({
    kind: z.enum(['if', 'else', 'switch', 'loop', 'try', 'catch', 'finally', 'using', 'lambda', 'conditional', 'local']),
    label: z.string(),
  })
  .strict();

export const SpanSchema = z
  .object({ file: z.string(), startLine: z.number().int().min(1), endLine: z.number().int().min(1), text: z.string() })
  .strict();

const StepTarget = z.object({ typeId: z.string(), signature: z.string() }).strict();

export const StepSchema = z
  .object({
    kind: z.enum(['call', 'code']),
    target: StepTarget.nullable(),
    implementations: z.array(StepTarget),
    awaited: z.boolean(),
    span: z.number().int().min(0),
    context: z.array(TagSchema),
    notImplemented: z.boolean(),
    dispatched: z.literal(true).optional(),
  })
  .strict();

export const FlowSchema = z.object({ spans: z.array(SpanSchema), steps: z.array(StepSchema) }).strict();

export const MethodFactSchema = z
  .object({
    name: z.string(),
    signature: z.string(),
    returnType: z.string(),
    parameters: z.array(NamedType),
    isAsync: z.boolean(),
    accessibility: AccessibilitySchema,
    attributes: z.array(z.string()),
    bodyKind: BodyKindSchema,
    flow: FlowSchema.nullable(),
  })
  .strict();

export const TypeFactSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    namespace: z.string(),
    project: z.string(),
    file: z.string(),
    kind: z.enum(['class', 'interface', 'record', 'struct', 'enum']),
    baseType: z.string().nullable(),
    interfaces: z.array(z.string()),
    attributes: z.array(z.string()),
    constructorDependencies: z.array(z.string()),
    constructorFlow: FlowSchema.nullable(),
    methods: z.array(MethodFactSchema),
    properties: z.array(NamedType),
    references: z.array(z.string()),
    isAbstract: z.boolean(),
    isStatic: z.boolean(),
  })
  .strict();

export const ProjectFactSchema = z
  .object({ name: z.string(), path: z.string(), references: z.array(z.string()) })
  .strict();

export const RegistrationFactSchema = z
  .object({
    service: z.string(),
    implementation: z.string(),
    lifetime: LifetimeSchema,
    file: z.string(),
    line: z.number().int(),
  })
  .strict();

export const EndpointFactSchema = z
  .object({
    kind: z.string().min(1),
    typeId: z.string().nullable(),
    method: z.string().nullable(),
    httpMethod: z.string(),
    route: z.string(),
    file: z.string(),
    line: z.number().int(),
  })
  .strict();

export const FactsDocumentSchema = z
  .object({
    schemaVersion: z.literal(3),
    language: z.string().regex(/^[a-z0-9-]+$/).default('csharp'),
    solutionPath: z.string(),
    projects: z.array(ProjectFactSchema),
    types: z.array(TypeFactSchema),
    registrations: z.array(RegistrationFactSchema),
    endpoints: z.array(EndpointFactSchema),
    diagnostics: z.array(z.string()),
  })
  .strict();

export type Accessibility = z.infer<typeof AccessibilitySchema>;
export type BodyKind = z.infer<typeof BodyKindSchema>;
export type Lifetime = z.infer<typeof LifetimeSchema>;
export type Tag = z.infer<typeof TagSchema>;
export type Span = z.infer<typeof SpanSchema>;
export type Step = z.infer<typeof StepSchema>;
export type Flow = z.infer<typeof FlowSchema>;
export type MethodFact = z.infer<typeof MethodFactSchema>;
export type TypeFact = z.infer<typeof TypeFactSchema>;
export type ProjectFact = z.infer<typeof ProjectFactSchema>;
export type RegistrationFact = z.infer<typeof RegistrationFactSchema>;
export type EndpointFact = z.infer<typeof EndpointFactSchema>;
export type FactsDocument = z.infer<typeof FactsDocumentSchema>;

export class FactsValidationError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid facts document:\n  ${issues.join('\n  ')}`);
    this.name = 'FactsValidationError';
  }
}

export function parseFacts(json: unknown): FactsDocument {
  const result = FactsDocumentSchema.safeParse(json);
  if (!result.success) {
    throw new FactsValidationError(
      result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
    );
  }
  return result.data;
}
