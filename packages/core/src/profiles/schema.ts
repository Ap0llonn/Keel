import { z } from 'zod';
import data from './csharp.json' with { type: 'json' };

const identifierRegex = z.string().refine(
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

const AsyncShape = z.strictObject({ wrapper: z.string(), voidWrapper: z.string(), suffix: z.string() });
const Property = z.strictObject({ name: z.string(), type: z.string() });
const IdParam = z.strictObject({ name: z.string(), type: z.string() });
const Registration = z.strictObject({ withInterface: z.string(), classOnly: z.string() });
/** Interface ids as the analyzer reports them (generic arity included, e.g. `MediatR.IRequestHandler`2`). */
const Dispatch = z.strictObject({ handlerInterfaces: z.array(z.string()), messageInterfaces: z.array(z.string()) });
/** A kind is data-access when its types (or what they use) derive from one of `baseTypes`, else when its name is in `kindNames`. */
const DataAccess = z.strictObject({ baseTypes: z.array(z.string()), kindNames: z.array(z.string()) });

export const ProfileSchema = z.strictObject({
  language: z.string().min(1),
  displayName: z.string().min(1),
  naming: z.strictObject({
    wordStyle: z.enum(['pascal', 'camel', 'snake']),
    identifier: identifierRegex,
  }),
  templates: z.strictObject({
    file: z.string(),
    interface: z.string().nullable(),
    async: AsyncShape.nullable(),
    list: z.string(),
    optional: z.string(),
    void: z.string(),
    idParam: IdParam,
    defaultProperties: z.array(Property),
    registration: Registration,
    /** Optional; `{Return} {Name}({Params})` when absent. */
    methodSignature: z.string().optional(),
    /** Optional; `{Type} {Name}` when absent. */
    param: z.string().optional(),
  }),
  detection: z.strictObject({
    entryAttributes: z.array(z.string()),
    classEndpointKinds: z.array(z.string()),
    /** Optional; message-bus handlers (e.g. MediatR) reached through a message type, not a direct reference. */
    dispatch: Dispatch.optional(),
    /** Optional; `{ baseTypes: ['DbContext'], kindNames: [] }` when absent. */
    dataAccess: DataAccess.optional(),
  }),
});
export type Profile = z.infer<typeof ProfileSchema>;

/** Deep-partial form of ProfileSchema for override files; strict at every level. */
export const ProfileOverrideSchema = z.strictObject({
  language: z.string().min(1).optional(),
  displayName: z.string().min(1).optional(),
  naming: z
    .strictObject({
      wordStyle: z.enum(['pascal', 'camel', 'snake']).optional(),
      identifier: identifierRegex.optional(),
    })
    .optional(),
  templates: z
    .strictObject({
      file: z.string().optional(),
      interface: z.string().nullable().optional(),
      async: AsyncShape.partial().nullable().optional(),
      list: z.string().optional(),
      optional: z.string().optional(),
      void: z.string().optional(),
      idParam: IdParam.partial().optional(),
      defaultProperties: z.array(Property).optional(),
      registration: Registration.partial().optional(),
      methodSignature: z.string().optional(),
      param: z.string().optional(),
    })
    .optional(),
  detection: z
    .strictObject({
      entryAttributes: z.array(z.string()).optional(),
      classEndpointKinds: z.array(z.string()).optional(),
      dispatch: Dispatch.partial().optional(),
      dataAccess: DataAccess.partial().optional(),
    })
    .optional(),
});
export type ProfileOverride = z.infer<typeof ProfileOverrideSchema>;

export const CSHARP_PROFILE: Profile = ProfileSchema.parse(data);

const BUILTIN: Record<string, Profile> = { csharp: CSHARP_PROFILE };

export const DEFAULT_DATA_ACCESS = { baseTypes: ['DbContext'], kindNames: [] as string[] };

export function builtinProfile(language: string): Profile | null {
  return Object.hasOwn(BUILTIN, language) ? BUILTIN[language]! : null;
}

export function isLanguageId(s: string): boolean {
  return /^[a-z0-9-]+$/.test(s);
}

/** One method as `{Return} {Name}({Params})`, in the profile's own order when it sets `methodSignature` / `param`. */
export function formatSignature(
  m: { name: string; params: { name: string; type: string }[]; returnType: string },
  profile: Profile,
): string {
  const paramTemplate = profile.templates.param ?? '{Type} {Name}';
  const template = profile.templates.methodSignature ?? '{Return} {Name}({Params})';
  const fillIn = (t: string, v: Record<string, string>) => t.replace(/\{(\w+)\}/g, (all, k: string) => v[k] ?? all);
  const params = m.params.map((p) => fillIn(paramTemplate, { Name: p.name, Type: p.type })).join(', ');
  return fillIn(template, { Return: m.returnType, Name: m.name, Params: params });
}
