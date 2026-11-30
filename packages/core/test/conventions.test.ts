import { describe, expect, it } from 'vitest';
import {
  CSHARP_PROFILE, inferConventions, mergeConventions, profileOf, type Conventions, type Profile,
} from '../src/index.js';
import { chainFacts, m } from './fixtures.js';
import { makeFacts, makeType } from './helpers.js';

const now = new Date('2026-11-29T12:00:00Z');
const conv = inferConventions(chainFacts(), now);
const byKind = (c: Conventions, k: string) => c.components.find((x) => x.kind === k)!;

describe('inferConventions', () => {
  it('infers the Supervisor convention', () => {
    const s = byKind(conv, 'Supervisor');
    expect(s.naming).toEqual({
      classPattern: '{Name}Supervisor', interfacePattern: 'I{Name}Supervisor', filePattern: '{Name}Supervisor.cs',
    });
    expect(s.placement.project).toBe('CleanApi.Application');
    expect(s.placement.folderPattern).toBe('src/CleanApi.Application/Supervisors');
    expect(s.placement.namespacePattern).toBe('CleanApi.Application.Supervisors');
    expect(s.shape.lifetime).toBe('Scoped');
    expect(s.shape.asyncMethods).toBe(true);
    expect(s.shape.constructorInjection).toBe(true);
    expect(s.registration).toEqual({
      file: 'src/CleanApi.Api/Program.cs', callPattern: 'AddScoped<I{Name}Supervisor, {Name}Supervisor>()',
    });
    expect(s.source).toBe('detected');
    expect(s.role).toBe('orchestration');
  });

  it('infers a plural Controller convention without registration', () => {
    const c = byKind(conv, 'Controller');
    expect(c.naming.classPattern).toBe('{Names}Controller');
    expect(c.naming.interfacePattern).toBeNull();
    expect(c.shape.attributes).toContain('ApiController');
    expect(c.registration).toBeNull();
  });

  it('keeps the generic base type of repositories', () => {
    expect(byKind(conv, 'Repository').shape.baseType).toBe('CleanApi.Infrastructure.Repositories.Repository`1');
    expect(byKind(conv, 'Repository').placement.project).toBe('CleanApi.Infrastructure');
  });

  it('takes examples from the placement folder, skipping members that live elsewhere', () => {
    const facts = makeFacts({
      types: [
        ...['Order', 'Product', 'User'].map((S) =>
          makeType({ name: `${S}Handler`, file: `src/Handlers/${S}Handler.cs`, namespace: 'App.Handlers', methods: [m('Handle')] })),
        makeType({ name: 'AuditHandler', file: 'src/Legacy/AuditHandler.cs', namespace: 'App.Legacy', methods: [m('Handle')] }),
      ],
    });
    expect(byKind(inferConventions(facts, now), 'Handler').examples).toEqual([
      'src/Handlers/OrderHandler.cs', 'src/Handlers/ProductHandler.cs', 'src/Handlers/UserHandler.cs',
    ]);
  });

  it('detects folder-per-slice placement', () => {
    const facts = makeFacts({
      types: ['User', 'Product'].map((S) =>
        makeType({ name: `${S}Handler`, file: `src/Features/${S}s/${S}Handler.cs`, namespace: `App.Features.${S}s`, methods: [m('Handle')] }),
      ),
    });
    const h = byKind(inferConventions(facts, now), 'Handler');
    expect(h.placement.folderPattern).toBe('src/Features/{Names}');
    expect(h.placement.namespacePattern).toBe('App.Features.{Names}');
  });

  it('caps examples at 3 sorted paths and stamps generatedAt', () => {
    expect(byKind(conv, 'Supervisor').examples).toEqual([
      'src/CleanApi.Application/Supervisors/ProductSupervisor.cs',
      'src/CleanApi.Application/Supervisors/UserSupervisor.cs',
    ]);
    expect(conv.generatedAt).toBe(now.toISOString());
    expect(conv.sliceTemplate?.source).toBe('detected');
    expect(conv.sliceTemplate?.steps[0]).toEqual({ kind: 'Controller', paired: false });
  });
});

describe('mergeConventions', () => {
  const edited = (c: Conventions): Conventions => ({
    ...c,
    components: [
      ...c.components.map((x) =>
        x.kind === 'Supervisor'
          ? { ...x, source: 'user-edited' as const, naming: { ...x.naming, classPattern: '{Name}Orchestrator' } }
          : x,
      ),
      { ...byKind(c, 'Supervisor'), kind: 'Job', source: 'user-edited' as const },
      { ...byKind(c, 'Supervisor'), kind: 'Stale', source: 'detected' as const },
    ],
  });

  const merged = mergeConventions(edited(conv), inferConventions(chainFacts(), new Date('2026-12-01T00:00:00Z')));

  it('keeps user-edited entries over fresh detection', () => {
    expect(byKind(merged, 'Supervisor').naming.classPattern).toBe('{Name}Orchestrator');
  });
  it('replaces detected entries with fresh ones', () => {
    expect(byKind(merged, 'Controller')).toEqual(byKind(conv, 'Controller'));
  });
  it('keeps user-edited kinds missing from fresh, drops detected ones', () => {
    expect(merged.components.map((c) => c.kind)).toContain('Job');
    expect(merged.components.map((c) => c.kind)).not.toContain('Stale');
  });
  it('takes generatedAt from fresh', () => {
    expect(merged.generatedAt).toBe('2026-12-01T00:00:00.000Z');
  });
  it('returns fresh as-is when there is no previous', () => {
    expect(mergeConventions(null, conv)).toEqual(conv);
  });
});

describe('interface placement', () => {
  it('records where interfaces live separately from implementations', () => {
    const r = byKind(conv, 'Repository');
    expect(r.interfacePlacement).toEqual({
      project: 'CleanApi.Application',
      folderPattern: 'src/CleanApi.Application/Abstractions',
      namespacePattern: 'CleanApi.Application.Abstractions',
    });
    expect(byKind(conv, 'Controller').interfacePlacement).toBeNull();
  });
});

const withTemplates = (t: Partial<Profile['templates']>): Profile => ({
  ...CSHARP_PROFILE, templates: { ...CSHARP_PROFILE.templates, ...t },
});

describe('profile-driven conventions', () => {
  it('builds patterns from the profile templates', () => {
    const p = withTemplates({
      file: '{Name}.kt',
      interface: 'I{Name}',
      registration: { withInterface: 'bind<{Interface}, {Class}>({Lifetime})', classOnly: 'bind<{Class}>({Lifetime})' },
    });
    const s = byKind(inferConventions(chainFacts(), now, { value: p, sources: [], warnings: [] }), 'Supervisor');
    expect(s.naming.filePattern).toBe('{Name}Supervisor.kt');
    expect(s.registration!.callPattern.startsWith('bind<I{Name}Supervisor')).toBe(true);
  });

  it('has no interface patterns when the profile has no interface template', () => {
    const c = inferConventions(chainFacts(), now, { value: withTemplates({ interface: null }), sources: [], warnings: [] });
    expect(c.components.every((x) => x.naming.interfacePattern === null)).toBe(true);
  });

  it('records the language and resolved profile', () => {
    expect(conv.language).toBe('csharp');
    expect(conv.profile).toEqual({ value: CSHARP_PROFILE, sources: [], warnings: [] });
  });

  it('takes language and profile from the fresh result when merging an old file', () => {
    const { language: _l, profile: _p, ...old } = conv;
    const merged = mergeConventions(old, conv);
    expect(merged.language).toBe('csharp');
    expect(merged.profile).toEqual(conv.profile);
    expect(profileOf({})).toEqual(CSHARP_PROFILE);
    const damaged = { profile: { value: { language: 'csharp' }, sources: [], warnings: [] } } as unknown as Conventions;
    expect(profileOf(damaged)).toEqual(CSHARP_PROFILE);
  });
});

describe('mergeConventions architecture', () => {
  const fresh = { ...conv, architecture: { style: 'layered', source: 'detected' as const } };
  it('keeps a user-edited style, takes fresh otherwise', () => {
    const edited = { ...conv, architecture: { style: 'clean', source: 'user-edited' as const } };
    expect(mergeConventions(edited, fresh).architecture).toEqual({ style: 'clean', source: 'user-edited' });
    const det = { ...conv, architecture: { style: 'clean', source: 'detected' as const } };
    expect(mergeConventions(det, fresh).architecture).toEqual({ style: 'layered', source: 'detected' });
  });
  it('infers a detected style', () => {
    expect(conv.architecture).toEqual({ style: 'clean', source: 'detected' });
  });
});
