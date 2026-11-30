import { readFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
// The SDK accepts Zod 3.25+ or 4; this is the same Zod 4 that core uses.
import { z } from 'zod';
import { migrateLegacyFolder } from '@keel/adapters';
import { PLAN_STATUSES } from '@keel/core';
import { getBriefTool, getPlanTool, listPlansTool, updateStatusTool, type ToolReply } from './tools.js';

/** apps/cli/package.json, resolved from apps/cli/{src,dist}/mcp/server.* */
const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };

const reply = (r: ToolReply) => ({ content: [{ type: 'text' as const, text: r.text }], ...(r.isError ? { isError: true } : {}) });
const slug = z.string().describe('Plan slug, as listed by list_plans (e.g. "order").');

/** The MCP server for one repo: four tools and the implement_plan prompt; everything is read fresh per call. */
export function createMcpServer(repoRoot: string): McpServer {
  const server = new McpServer({ name: 'keel', version });

  server.registerTool('list_plans', {
    description: 'List the slice plans saved in this repo with their status counts, plus plan files that cannot be read.',
  }, async () => reply(await listPlansTool(repoRoot)));

  server.registerTool('get_plan', {
    description: 'Get one plan as JSON: each component with its target files, conventions, registration line, methods and status.',
    inputSchema: { slug },
  }, async (a) => reply(await getPlanTool(repoRoot, a)));

  server.registerTool('get_brief', {
    description: 'Get one plan as markdown instructions for implementing the slice in this repo\'s conventions.',
    inputSchema: { slug },
  }, async (a) => reply(await getBriefTool(repoRoot, a)));

  server.registerTool('update_status', {
    description: 'Report progress on a planned component or one of its methods. The agent may set planned, in_progress or implemented; only the user sets done.',
    inputSchema: {
      slug,
      component: z.string().describe('Component id, or a new component\'s class or interface name, or an existing component\'s node id or name.'),
      method: z.string().optional().describe('Method id or name; omit to set the component\'s own status.'),
      status: z.enum(PLAN_STATUSES),
      note: z.string().optional().describe('What was done, or how the code differs from the plan.'),
    },
  }, async (a) => reply(await updateStatusTool(repoRoot, a)));

  server.registerPrompt('implement_plan', {
    description: 'Implement a saved slice plan, following the repo\'s conventions and reporting status as you go.',
    argsSchema: { slug },
  }, async (a) => {
    const brief = await getBriefTool(repoRoot, a);
    if (brief.isError) throw new Error(brief.text);
    return { messages: [{ role: 'user', content: { type: 'text', text: brief.text } }] };
  });

  return server;
}

/**
 * The nearest folder, `start` itself or a parent, that holds a `.keel/` folder, or null.
 * `.keel/` is gitignored, so a git worktree nested in the repo has none of its own.
 */
export async function findPlannerRoot(start: string): Promise<string | null> {
  for (let dir = resolve(start); ; dir = dirname(dir)) {
    await migrateLegacyFolder(dir);
    if ((await stat(join(dir, '.keel')).catch(() => null))?.isDirectory()) return dir;
    if (dirname(dir) === dir) return null;
  }
}

/** Serves the repo at or above `start` over stdio; resolves when stdin ends or the transport closes. */
export async function runMcp(start: string): Promise<void> {
  const repoRoot = await findPlannerRoot(start);
  if (repoRoot === null) {
    throw new Error(`No .keel/ folder in ${start} or any parent folder. Run \`keel analyze\` there first.`);
  }
  const server = createMcpServer(repoRoot);
  const transport = new StdioServerTransport();
  const closed = new Promise<void>((resolve) => {
    server.server.onclose = resolve;
  });
  await server.connect(transport);

  // When stdin ends, answer the requests already received (unless cancelled) before closing.
  const pending = new Set<string | number>();
  let ended = false;
  const closeIfIdle = () => {
    if (ended && pending.size === 0) void server.close();
  };
  const receive = transport.onmessage;
  // Protocol.connect installs onmessage; fail loudly if an SDK upgrade changes that.
  if (!receive) throw new Error('MCP SDK did not install a message handler on the stdio transport.');
  transport.onmessage = (message: JSONRPCMessage) => {
    if ('method' in message && 'id' in message) pending.add(message.id);
    if ('method' in message && message.method === 'notifications/cancelled') {
      const id = (message.params as { requestId?: string | number } | undefined)?.requestId;
      if (id !== undefined) pending.delete(id);
    }
    receive(message);
    closeIfIdle();
  };
  const send = transport.send.bind(transport);
  transport.send = async (message: JSONRPCMessage) => {
    try {
      await send(message);
    } finally {
      if (!('method' in message) && 'id' in message && message.id !== undefined) {
        pending.delete(message.id);
        closeIfIdle();
      }
    }
  };
  process.stdin.once('end', () => {
    ended = true;
    closeIfIdle();
  });
  await closed;
}
