import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parsePlan, serializePlan } from '@keel/core';
import { createMcpServer, findPlannerRoot, runMcp } from '../src/mcp/server.js';
import { makeRepo } from './mcpFixture.js';

const cli = new URL('../dist/index.js', import.meta.url).pathname;

async function connect(root: string) {
  const server = createMcpServer(root);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0.0.0' });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return client;
}

type TextResult = { content: { type: string; text: string }[]; isError?: boolean };
async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const r = (await client.callTool({ name, arguments: args })) as TextResult;
  expect(r.content).toHaveLength(1);
  expect(r.content[0]!.type).toBe('text');
  return { text: r.content[0]!.text, isError: r.isError === true };
}

describe('keel MCP server', () => {
  let client: Client | null = null;
  afterEach(async () => {
    await client?.close();
    client = null;
    vi.restoreAllMocks();
  });

  it('lists the four tools and the implement_plan prompt', async () => {
    client = await connect((await makeRepo()).root);
    const tools = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(tools).toEqual(['get_brief', 'get_plan', 'list_plans', 'update_status']);
    expect((await client.listPrompts()).prompts.map((p) => p.name)).toEqual(['implement_plan']);
  });

  it('list_plans returns slugs with counts, and invalid files under errors', async () => {
    const { root } = await makeRepo();
    await writeFile(join(root, '.keel', 'plans', 'broken.json'), '{ nope');
    client = await connect(root);
    const r = await call(client, 'list_plans');
    expect(r.isError).toBe(false);
    const body = JSON.parse(r.text);
    expect(body.plans).toHaveLength(1);
    expect(body.plans[0]).toMatchObject({ slug: 'order', slice: 'Order' });
    expect(body.plans[0].counts.planned).toBeGreaterThan(0);
    expect(typeof body.plans[0].updatedAt).toBe('string');
    expect(body.errors).toEqual([{ file: 'broken.json', message: expect.any(String) }]);
    expect(r.text).toBe(JSON.stringify(body, null, 2));
  });

  it('get_plan returns the details with the supervisor target file', async () => {
    client = await connect((await makeRepo()).root);
    const r = await call(client, 'get_plan', { slug: 'order' });
    expect(r.isError).toBe(false);
    const d = JSON.parse(r.text);
    const sup = d.components.find((c: { name: string }) => c.name === 'OrderSupervisor');
    expect(sup.targets.file).toMatch(/OrderSupervisor\.cs$/);
  });

  it('get_plan flags target files that already exist on disk', async () => {
    const { root } = await makeRepo();
    client = await connect(root);
    const first = JSON.parse((await call(client, 'get_plan', { slug: 'order' })).text);
    const file = first.components.find((c: { name: string }) => c.name === 'OrderSupervisor').targets.file as string;
    await mkdir(join(root, file, '..'), { recursive: true });
    await writeFile(join(root, file), '// partial');
    const d = JSON.parse((await call(client, 'get_plan', { slug: 'order' })).text);
    expect(d.components.find((c: { name: string }) => c.name === 'OrderSupervisor').targets.exists).toBe(true);
  });

  it('get_brief and the implement_plan prompt return the same brief', async () => {
    client = await connect((await makeRepo()).root);
    const r = await call(client, 'get_brief', { slug: 'order' });
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/^## Goal\n/);
    expect(r.text.indexOf('## Architecture\n')).toBeGreaterThan(r.text.indexOf('## Goal'));
    expect(r.text.indexOf('## Architecture\n')).toBeLessThan(r.text.indexOf('## Rules'));
    const p = await client.getPrompt({ name: 'implement_plan', arguments: { slug: 'order' } });
    expect(p.messages).toEqual([{ role: 'user', content: { type: 'text', text: r.text } }]);
  });

  it('implement_plan rejects an unknown slug', async () => {
    client = await connect((await makeRepo()).root);
    await expect(client.getPrompt({ name: 'implement_plan', arguments: { slug: 'nope' } })).rejects.toThrow(/nope/);
  });

  it('update_status writes the status and an agent activity entry, and returns the counts', async () => {
    const { root } = await makeRepo();
    client = await connect(root);
    const r = await call(client, 'update_status', {
      slug: 'order', component: 'OrderSupervisor', method: 'GetAsync', status: 'implemented', note: 'done compiling',
    });
    expect(r.isError).toBe(false);
    const saved = parsePlan(JSON.parse(await readFile(join(root, '.keel', 'plans', 'order.json'), 'utf8')));
    const sup = saved.components.find((c) => c.name === 'OrderSupervisor')!;
    const get = sup.methods.find((m) => m.name === 'GetAsync')!;
    expect(get.status).toBe('implemented');
    expect(saved.activity).toHaveLength(1);
    expect(saved.activity[0]).toMatchObject({
      by: 'agent', componentId: sup.id, methodId: get.id, status: 'implemented', note: 'done compiling',
    });
    const body = JSON.parse(r.text);
    expect(body).toMatchObject({ slug: 'order', componentId: sup.id, methodId: get.id, status: 'implemented' });
    expect(body.counts.implemented).toBe(1);
  });

  it('returns errors as isError results, never as exceptions', async () => {
    const { root, plan } = await makeRepo();
    client = await connect(root);
    const done = await call(client, 'update_status', { slug: 'order', component: 'OrderSupervisor', status: 'done' });
    expect(done).toMatchObject({ isError: true });
    expect(done.text).toMatch(/done/);

    const unknown = await call(client, 'update_status', { slug: 'order', component: 'nope', status: 'in_progress' });
    expect(unknown.isError).toBe(true);
    expect(unknown.text).toMatch(/^No component "nope" in this plan\. Known components: .*OrderSupervisor/);

    for (const slug of ['nope', '../x']) {
      for (const tool of ['get_plan', 'get_brief']) {
        const r = await call(client, tool, { slug });
        expect(r.isError).toBe(true);
        expect(r.text).toContain(slug);
        expect(r.text).toMatch(slug === 'nope' ? /^No plan "nope"\. Known plans: order\./ : /^Invalid plan slug/);
      }
      expect((await call(client, 'update_status', { slug, component: 'OrderSupervisor', status: 'planned' })).isError).toBe(true);
    }

    // Two methods with the same name on one component make the name ambiguous.
    const sup = plan.components.find((c) => c.name === 'OrderSupervisor')!;
    const dup = { ...sup.methods[0]!, id: 'mdup' };
    const ambiguous = { ...plan, components: plan.components.map((c) => (c.id === sup.id ? { ...c, methods: [...c.methods, dup] } : c)) };
    await writeFile(join(root, '.keel', 'plans', 'order.json'), serializePlan(ambiguous));
    const r = await call(client, 'update_status', { slug: 'order', component: 'OrderSupervisor', method: dup.name, status: 'in_progress' });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('mdup');
    expect(r.text).toContain(sup.methods[0]!.id);

    await writeFile(join(root, '.keel', 'plans', 'order.json'), '{ nope');
    const invalid = await call(client, 'get_plan', { slug: 'order' });
    expect(invalid.isError).toBe(true);
    expect(invalid.text).toMatch(/^The plan file order\.json is invalid/);
  });

  it('tells the agent to run analyze when conventions.json is missing', async () => {
    client = await connect((await makeRepo({ conventions: false })).root);
    for (const [tool, args] of [
      ['get_plan', { slug: 'order' }],
      ['get_brief', { slug: 'order' }],
      ['update_status', { slug: 'order', component: 'OrderSupervisor', status: 'in_progress' }],
    ] as const) {
      const r = await call(client, tool, args);
      expect(r.isError).toBe(true);
      expect(r.text).toContain('keel analyze');
    }
  });

  it('update_status resolves ids without conventions.json, but names need it', async () => {
    const { root, plan } = await makeRepo({ conventions: false });
    client = await connect(root);
    const sup = plan.components.find((c) => c.name === 'OrderSupervisor')!;
    const ok = await call(client, 'update_status', { slug: 'order', component: sup.id, method: sup.methods[0]!.id, status: 'implemented' });
    expect(ok.isError).toBe(false);
    expect(JSON.parse(ok.text)).toMatchObject({ componentId: sup.id, methodId: sup.methods[0]!.id, status: 'implemented' });
    const named = await call(client, 'update_status', { slug: 'order', component: 'OrderSupervisor', status: 'in_progress' });
    expect(named.isError).toBe(true);
    expect(named.text).toContain('keel analyze');
  });

  it('still answers without a map, with a warning', async () => {
    client = await connect((await makeRepo({ map: false })).root);
    expect((await call(client, 'get_plan', { slug: 'order' })).isError).toBe(false);
    expect((await call(client, 'get_brief', { slug: 'order' })).isError).toBe(false);
  });

  it('writes nothing to stdout while handling calls', async () => {
    const { root } = await makeRepo();
    client = await connect(root);
    const spy = vi.spyOn(process.stdout, 'write');
    await call(client, 'list_plans');
    await call(client, 'get_plan', { slug: 'order' });
    await call(client, 'get_brief', { slug: 'order' });
    await call(client, 'update_status', { slug: 'order', component: 'OrderSupervisor', status: 'in_progress' });
    await call(client, 'get_plan', { slug: '../x' });
    await client.getPrompt({ name: 'implement_plan', arguments: { slug: 'order' } });
    expect(spy).not.toHaveBeenCalled();
  });

  it('refuses to start on a folder without .keel/', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sp-empty-'));
    await expect(runMcp(dir)).rejects.toThrow(dir);
    await rm(dir, { recursive: true });
  });

  it('finds .keel/ in the folder itself or the nearest parent (e.g. a worktree inside the repo)', async () => {
    const { root } = await makeRepo();
    const nested = join(root, '.claude', 'worktrees', 'wt');
    await mkdir(nested, { recursive: true });
    expect(await findPlannerRoot(root)).toBe(root);
    expect(await findPlannerRoot(nested)).toBe(root);
    const empty = await mkdtemp(join(tmpdir(), 'sp-empty-'));
    expect(await findPlannerRoot(empty)).toBeNull();
    await rm(empty, { recursive: true });
  });

  it('finds a repo still using .planner/ from before the rename and moves it to .keel/', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sp-legacy-'));
    await mkdir(join(root, '.planner', 'plans'), { recursive: true });
    const nested = join(root, 'src');
    await mkdir(nested);
    expect(await findPlannerRoot(nested)).toBe(root);
    expect(existsSync(join(root, '.keel', 'plans'))).toBe(true);
    expect(existsSync(join(root, '.planner'))).toBe(false);
    await rm(root, { recursive: true });
  });

  async function runCli(root: string, lines: object[]) {
    const child = spawn(process.execPath, [cli, 'mcp', root], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.stdin.end(lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
    const code = await new Promise<number | null>((r) => child.on('close', r));
    return { code, err, replies: out.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) };
  }
  const handshake = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
  ];

  it.skipIf(!existsSync(cli))('answers every request over stdio before exiting when stdin ends (built CLI)', async () => {
    const { root } = await makeRepo();
    const { code, err, replies } = await runCli(root, [
      ...handshake,
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_brief', arguments: { slug: 'order' } } },
    ]);
    expect(code).toBe(0);
    expect(err).toBe('');
    expect(replies.map((r) => r.id)).toEqual([1, 2, 3]);
    expect(replies[2].result.content[0].text).toContain('## Goal');
  });

  it.skipIf(!existsSync(cli))('serves the parent repo when started in a subfolder without .keel/ (built CLI)', async () => {
    const { root } = await makeRepo();
    const nested = join(root, '.claude', 'worktrees', 'wt');
    await mkdir(nested, { recursive: true });
    const { code, err, replies } = await runCli(nested, [
      ...handshake,
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_plans', arguments: {} } },
    ]);
    expect(code).toBe(0);
    expect(err).toBe('');
    expect(replies.map((r) => r.id)).toEqual([1, 2]);
    expect(replies[1].result.isError).toBeUndefined();
    expect(replies[1].result.content[0].text).toContain('order');
  });

  it.skipIf(!existsSync(cli))('exits cleanly when a request is cancelled before stdin ends (built CLI)', async () => {
    const { root } = await makeRepo();
    const { code, err, replies } = await runCli(root, [
      ...handshake,
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_plans', arguments: {} } },
      { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 2 } },
    ]);
    expect(code).toBe(0);
    expect(err).toBe('');
    expect(replies[0].id).toBe(1);
  });
});
