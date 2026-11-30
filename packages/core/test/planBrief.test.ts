import { describe, expect, it } from 'vitest';
import { CSHARP_PROFILE, buildArchitectureMap, buildBrief, createSlicePlan, displayTypeName, planDetails, type Conventions, type Plan } from '../src/index.js';
import { chainFacts } from './fixtures.js';
import { now, setup } from './planFixture.js';

function fixture(patch: (p: Plan) => Plan = (p) => p, existing: ReadonlySet<string> = new Set()) {
  const { map, conventions } = setup();
  const plan = patch(createSlicePlan({ slice: 'Order', ops: ['get', 'create'], now }, map, conventions, []));
  const details = planDetails(plan, conventions, map, existing);
  return { map, conventions, plan, details, brief: buildBrief(details, CSHARP_PROFILE) };
}
const at = (s: string, needle: string) => { const i = s.indexOf(needle); expect(i, needle).toBeGreaterThanOrEqual(0); return i; };

describe('buildBrief', () => {
  it('orders the headings', () => {
    const { brief } = fixture();
    const order = ['## Goal', '## Rules', '## Files to create or complete', '## Members', '## Connections', '## Changes to existing code', '## Status ids'];
    const idx = order.map((h) => at(brief, h));
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
    expect(brief).not.toContain('## Not placeable');
  });

  it('puts warnings before the goal', () => {
    const { brief } = fixture((p) => ({ ...p, components: p.components.map((c) => (c.name === 'OrderSupervisor' ? { ...c, kind: 'Mystery' } : c)) }));
    expect(at(brief, 'no convention for kind "Mystery"')).toBeLessThan(at(brief, '## Goal'));
  });

  it('states the goal and the rules', () => {
    const { brief } = fixture();
    expect(brief).toContain('`Order`');
    expect(brief).toContain(CSHARP_PROFILE.displayName);
    expect(brief).toContain('update_status');
    expect(brief).toContain('never set `done`');
    expect(brief).toContain('note');
    expect(brief).toMatch(/all of a component's methods are implemented.*`update_status` on the component.*`implemented`/);
  });

  it('tags done components in the registration lines', () => {
    const { brief, details } = fixture((p) => ({ ...p, components: p.components.map((c) => (c.name === 'OrderSupervisor' ? { ...c, status: 'done' as const } : c)) }));
    const reg = details.components.find((c) => c.name === 'OrderSupervisor')!.registration!;
    const line = brief.split('\n').find((l) => l.includes(reg.line) && l.startsWith('- In '))!;
    expect(line).toContain('(done, skip)');
  });

  it('lists the interface before its class with path, namespace and examples', () => {
    const { brief, details } = fixture();
    const sup = details.components.find((c) => c.name === 'OrderSupervisor')!;
    const t = sup.targets!;
    const files = brief.slice(at(brief, '## Files to create or complete'), at(brief, '## Members'));
    expect(at(files, t.interfaceFile!)).toBeLessThan(at(files, t.file));
    expect(files).toContain(t.namespace);
    expect(files).toContain(sup.convention!.examples[0]!);
  });

  it('places an interface by its own convention and keeps class-only rules off it', () => {
    const { map, conventions: base } = setup();
    const conventions: Conventions = {
      ...base,
      components: base.components.map((c) => (c.kind === 'Supervisor' ? {
        ...c,
        interfacePlacement: { project: 'App.Ports', folderPattern: 'src/App.Ports', namespacePattern: 'App.Ports' },
        shape: { ...c.shape, baseType: 'App.Core.SupervisorBase`1' },
      } : c)),
    };
    const plan = createSlicePlan({ slice: 'Order', ops: ['get'], now }, map, conventions, []);
    const brief = buildBrief(planDetails(plan, conventions, map, new Set()), CSHARP_PROFILE);
    const lines = brief.split('\n');
    const iface = lines.findIndex((l) => l.includes('src/App.Ports/IOrderSupervisor.cs'));
    const cls = lines.findIndex((l) => l.includes('Supervisors/OrderSupervisor.cs'));
    expect(iface).toBeGreaterThanOrEqual(0);
    const ifaceBlock = lines.slice(iface, cls).join('\n');
    expect(ifaceBlock).toContain('project `App.Ports`, namespace `App.Ports`');
    expect(ifaceBlock).toContain('new file: create it');
    expect(ifaceBlock).not.toMatch(/base type|constructor injection|imitate/);
    const clsBlock = lines.slice(cls, cls + 9).join('\n');
    expect(clsBlock).toContain('implements: `IOrderSupervisor`');
    expect(clsBlock).toContain('base type: `App.Core.SupervisorBase<T>`');
    expect(clsBlock).toContain('constructor injection');
  });

  it('writes .NET generic metadata names as source code does', () => {
    expect(displayTypeName('Repository`1')).toBe('Repository<T>');
    expect(displayTypeName('Ns.Map`2')).toBe('Ns.Map<T1, T2>');
    expect(displayTypeName('Plain')).toBe('Plain');
  });

  it('shows member signatures', () => {
    expect(fixture().brief).toContain('Task<OrderDto?> GetAsync(int id)');
  });

  it('lists the registration line and file under changes to existing code', () => {
    const { brief, details } = fixture();
    const reg = details.components.find((c) => c.name === 'OrderSupervisor')!.registration!;
    const changes = brief.slice(at(brief, '## Changes to existing code'), at(brief, '## Status ids'));
    expect(changes).toContain(reg.line);
    expect(changes).toContain(reg.file);
  });

  it('marks done methods and existing files', () => {
    const { brief, details } = fixture(
      (p) => ({ ...p, components: p.components.map((c) => (c.name === 'OrderSupervisor' ? { ...c, methods: c.methods.map((m, i) => (i === 0 ? { ...m, status: 'done' as const } : m)) } : c)) }),
    );
    expect(brief).toContain('(done, skip)');
    const t = details.components.find((c) => c.name === 'OrderSupervisor')!.targets!;
    const again = fixture(undefined, new Set([t.file])).brief;
    expect(again).toContain("already exists: complete it, don't recreate it");
  });

  it('lists every component and method id', () => {
    const { brief, plan } = fixture();
    const table = brief.slice(at(brief, '## Status ids'));
    for (const c of plan.components) { expect(table).toContain(c.id); for (const m of c.methods) expect(table).toContain(m.id); }
  });

  it('keeps unplaceable components out of files and members', () => {
    const { brief } = fixture((p) => ({ ...p, components: p.components.map((c) => (c.name === 'OrderSupervisor' ? { ...c, kind: 'Mystery' } : c)) }));
    const np = brief.slice(at(brief, '## Not placeable'), at(brief, '## Status ids'));
    expect(np).toContain('OrderSupervisor');
    expect(np).toContain('`planned`');
    const before = brief.slice(0, at(brief, '## Not placeable'));
    expect(before.slice(at(before, '## Files to create or complete'), at(before, '## Members'))).not.toContain('OrderSupervisor.cs');
  });

  it('lists planned methods of existing components under changes', () => {
    const { map } = setup();
    const node = map.nodes.find((n) => n.name === 'UserRepository')!;
    const { brief } = fixture((p) => ({ ...p, components: [...p.components, {
      id: 'c99', origin: 'existing', kind: 'Repository', name: node.id, stem: null,
      methods: [{ id: 'm99', name: 'Foo', params: [{ name: 'id', type: 'int' }], returnType: 'void', note: '', status: 'planned' }],
      properties: [], status: 'planned',
    }] }));
    const changes = brief.slice(at(brief, '## Changes to existing code'), at(brief, '## Status ids'));
    expect(changes).toContain(node.file!);
    expect(changes).toContain('void Foo(int id)');
  });

  it('is deterministic', () => {
    const a = fixture(); const b = fixture();
    expect(a.brief).toBe(b.brief);
  });
});

describe('buildBrief architecture section', () => {
  const build = (style: string, patch: (m: ReturnType<typeof setup>['map']) => ReturnType<typeof setup>['map'] = (m) => m) => {
    const { conventions } = setup();
    const f = chainFacts();
    const c = { ...conventions, architecture: { style, source: 'user-edited' as const } };
    const map = patch(buildArchitectureMap(f, c));
    const plan = createSlicePlan({ slice: 'Order', ops: ['get'], now }, map, c, []);
    const details = planDetails(plan, c, map, new Set());
    return { map, details, brief: buildBrief(details, CSHARP_PROFILE) };
  };

  it('describes the clean style, its rules and the violations of the plan row', () => {
    const { brief } = build('clean');
    expect(brief).toContain('## Architecture');
    expect(brief).toContain('Style: Clean Architecture');
    expect(brief).toContain('- Domain may depend on: nothing.');
    expect(brief).toContain('- Application may depend on: Domain.');
    expect(brief).toContain('- Application: use cases');
    expect(at(brief, '## Goal')).toBeLessThan(at(brief, '## Architecture'));
    expect(at(brief, '## Architecture')).toBeLessThan(at(brief, '## Rules'));
  });

  it('lists the current violations of the plan row', () => {
    const { map, details } = build('clean');
    const row = map.nodes.find((n) => n.row === 'Order') ?? map.nodes[0]!;
    const withV = { ...details, violations: [{ from: row.id, to: 'x', edgeKind: 'uses' as const, rule: 'column' as const, message: 'Domain reaches Infrastructure' }] };
    const brief = buildBrief(withV, CSHARP_PROFILE);
    expect(brief).toContain('### Current violations');
    expect(brief).toContain('- Domain reaches Infrastructure');
    expect(brief).toContain('### Current violations\n\nDo not add new violations; leave existing ones unless the plan says to fix them.\n\n- Domain reaches Infrastructure');
    expect(buildBrief(details, CSHARP_PROFILE)).not.toContain('### Current violations');
  });

  it('keeps layered to the column lines', () => {
    const { brief } = build('layered');
    expect(brief).toContain('Style: Layered (no rules checked)');
    expect(brief).toContain('- Logic:');
    expect(brief).not.toContain('may depend on');
  });
});
