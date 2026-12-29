import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawn } from 'node:child_process';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_URI = 'ui://meonode/app.html';
const APP_HTML_PATH = path.join(__dirname, 'dist', 'app.html');
const STUDIO_DIR = process.env.MEON_STUDIO_DIR
  ? path.resolve(process.env.MEON_STUDIO_DIR)
  : path.resolve(__dirname, '..');
const STUDIO_PORT = Number(process.env.MEON_STUDIO_PORT || '4390');
const STUDIO_ORIGIN = `http://127.0.0.1:${STUDIO_PORT}`;
const IDLE_TTL_MS = process.env.MEON_STUDIO_IDLE_TTL_MS || '600000';
const TEARDOWN_GRACE_MS = process.env.MEON_STUDIO_TEARDOWN_GRACE_MS || '60000';
const LOCAL_BUN = path.join(os.homedir(), '.local', 'bin', 'bun');
const HOME_BUN = path.join(os.homedir(), '.bun', 'bin', 'bun');
const BUN_BIN = fs.existsSync(LOCAL_BUN)
  ? LOCAL_BUN
  : fs.existsSync(HOME_BUN)
    ? HOME_BUN
    : 'bun';

let ownedChild: ReturnType<typeof spawn> | null = null;
let shuttingDown = false;

function parseDataDir(): string {
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith('--data-dir=')) {
      return arg.slice('--data-dir='.length);
    }
  }
  return path.join(__dirname, '.runtime');
}

const DATA_DIR = parseDataDir();
fs.mkdirSync(DATA_DIR, { recursive: true });
const PID_FILE = path.join(DATA_DIR, 'server.pid');
const LOG_FILE = path.join(DATA_DIR, 'meonode.log');

function appendLifecycleLog(message: string) {
  try {
    fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] [mcp] ${message}\n`, 'utf8');
  } catch {
    // ignore log write errors
  }
}

interface StudioHealth {
  ok: boolean;
  agyVersion?: string | null;
  pendingEvolutionCount?: number;
  activeJobsCount?: number;
  activePromotingCount?: number;
  activeSseClients?: number;
  idleTtlMs?: number;
  counts?: Array<{ collection: string; status: string; cnt: number }>;
}

async function fetchHealth(timeoutMs = 900, probe = true): Promise<StudioHealth | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const query = probe ? '?probe=1' : '';
    const res = await fetch(`${STUDIO_ORIGIN}/api/health${query}`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as StudioHealth;
    return data?.ok ? data : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function getProcessCommand(pid: number): string {
  try {
    return execFileSync('ps', ['-p', String(pid), '-o', 'command='], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

function isMeonStudioProcess(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 1) return false;
  const cmd = getProcessCommand(pid);
  if (!cmd) return false;
  return (
    cmd.includes('server/index.ts') ||
    cmd.includes('meonode')
  ) && /bun/i.test(cmd);
}

function findListeningPids(): number[] {
  try {
    const out = execFileSync(
      '/usr/sbin/lsof',
      ['-nP', '-ti', `tcp:${STUDIO_PORT}`, '-sTCP:LISTEN'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    ).trim();
    if (!out) return [];
    return out
      .split(/\s+/)
      .map((s) => Number(s))
      .filter((n) => Number.isInteger(n) && n > 1);
  } catch {
    return [];
  }
}

function readTrackedPid(): number | null {
  try {
    const raw = fs.readFileSync(PID_FILE, 'utf8').trim();
    const pid = Number(raw);
    return Number.isInteger(pid) && pid > 1 ? pid : null;
  } catch {
    return null;
  }
}

function resolveRunningPid(): number | null {
  const listening = findListeningPids().filter(isMeonStudioProcess);
  if (listening.length > 0) return listening[0];
  const tracked = readTrackedPid();
  if (tracked && isMeonStudioProcess(tracked)) return tracked;
  return null;
}

function buildStatusSummary(health: StudioHealth | null, pid: number | null) {
  const totalItems = (health?.counts || []).reduce((acc, c) => acc + (c.cnt || 0), 0);
  return {
    status: health ? ('running' as const) : ('stopped' as const),
    url: STUDIO_ORIGIN,
    port: STUDIO_PORT,
    pid,
    studioDir: STUDIO_DIR,
    totalItems,
    pendingEvolutionCount: health?.pendingEvolutionCount ?? 0,
    activeJobsCount: health?.activeJobsCount ?? 0,
    activePromotingCount: health?.activePromotingCount ?? 0,
    activeSseClients: health?.activeSseClients ?? 0,
    idleTtlMs: health?.idleTtlMs ?? 0,
    agyVersion: health?.agyVersion ?? null,
  };
}

function clearPidFileIfMatches(pid: number) {
  if (readTrackedPid() !== pid) return;
  try {
    fs.rmSync(PID_FILE, { force: true });
  } catch {
    // ignore
  }
}

async function ensureStudioRunning(): Promise<{
  status: 'running';
  url: string;
  port: number;
  pid: number | null;
  startedNow: boolean;
  totalItems: number;
  pendingEvolutionCount: number;
  activeJobsCount: number;
  activePromotingCount: number;
  activeSseClients: number;
  idleTtlMs: number;
  agyVersion: string | null;
}> {
  const existing = await fetchHealth(700, false);
  if (existing) {
    const pid = resolveRunningPid();
    return { ...buildStatusSummary(existing, pid), status: 'running', startedNow: false };
  }

  if (!fs.existsSync(path.join(STUDIO_DIR, 'server', 'index.ts'))) {
    throw new Error(`未找到 Meonode 目录或服务端入口: ${STUDIO_DIR}/server/index.ts`);
  }

  const logFd = fs.openSync(LOG_FILE, 'a');
  const child = spawn(BUN_BIN, ['run', 'server/index.ts'], {
    cwd: STUDIO_DIR,
    detached: false,
    stdio: ['ignore', logFd, logFd],
    env: {
      ...process.env,
      STUDIO_PORT: String(STUDIO_PORT),
      MEON_STUDIO_IDLE_TTL_MS: IDLE_TTL_MS,
      MEON_STUDIO_TEARDOWN_GRACE_MS: TEARDOWN_GRACE_MS,
      PATH: `${path.join(os.homedir(), '.local', 'bin')}:${path.join(os.homedir(), '.bun', 'bin')}:/opt/homebrew/bin:/usr/local/bin:${process.env.PATH || '/usr/bin:/bin'}`,
      NO_PROXY: '127.0.0.1,localhost,::1',
    },
  });
  fs.closeSync(logFd);

  ownedChild = child;
  const spawnedPid = child.pid;
  if (spawnedPid) {
    fs.writeFileSync(PID_FILE, String(spawnedPid), 'utf8');
    appendLifecycleLog(
      `spawned studio child PID=${spawnedPid} port=${STUDIO_PORT} idleTtlMs=${IDLE_TTL_MS} graceMs=${TEARDOWN_GRACE_MS}`
    );
  }
  child.once('exit', (code, signal) => {
    if (ownedChild === child) {
      ownedChild = null;
    }
    if (spawnedPid) {
      clearPidFileIfMatches(spawnedPid);
      appendLifecycleLog(`studio child PID=${spawnedPid} exited (code=${code}, signal=${signal})`);
    }
  });

  const deadline = Date.now() + 7000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 180));
    const health = await fetchHealth(600, false);
    if (health) {
      const pid = resolveRunningPid() ?? spawnedPid ?? null;
      return { ...buildStatusSummary(health, pid), status: 'running', startedNow: true };
    }
  }

  let logTail = '';
  try {
    const content = fs.readFileSync(LOG_FILE, 'utf8');
    logTail = content.slice(-600).trim();
  } catch {
    // ignore
  }
  throw new Error(
    `Meonode 启动超时（端口 ${STUDIO_PORT} 未就绪）${logTail ? `\n最近日志：\n${logTail}` : ''}`
  );
}

async function stopStudioServer(): Promise<{
  status: 'stopped';
  url: string;
  port: number;
  killedPids: number[];
  alreadyStopped: boolean;
}> {
  const candidateSet = new Set<number>();
  if (ownedChild?.pid && isMeonStudioProcess(ownedChild.pid)) candidateSet.add(ownedChild.pid);
  const tracked = readTrackedPid();
  if (tracked && isMeonStudioProcess(tracked)) candidateSet.add(tracked);
  for (const pid of findListeningPids()) {
    if (isMeonStudioProcess(pid)) candidateSet.add(pid);
  }

  const candidates = Array.from(candidateSet);
  if (candidates.length === 0) {
    try {
      fs.rmSync(PID_FILE, { force: true });
    } catch {
      // ignore
    }
    return {
      status: 'stopped',
      url: STUDIO_ORIGIN,
      port: STUDIO_PORT,
      killedPids: [],
      alreadyStopped: true,
    };
  }

  for (const pid of candidates) {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      // already exited
    }
  }

  const deadline = Date.now() + 2600;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 150));
    const alive = candidates.filter((pid) => isMeonStudioProcess(pid));
    if (alive.length === 0) break;
  }

  for (const pid of candidates) {
    if (isMeonStudioProcess(pid)) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // ignore
      }
    }
  }

  ownedChild = null;
  try {
    fs.rmSync(PID_FILE, { force: true });
  } catch {
    // ignore
  }

  return {
    status: 'stopped',
    url: STUDIO_ORIGIN,
    port: STUDIO_PORT,
    killedPids: candidates,
    alreadyStopped: false,
  };
}

async function cleanupOwnedChild(reason: string): Promise<void> {
  const child = ownedChild;
  ownedChild = null;
  const pid = child?.pid;
  if (!pid || !isMeonStudioProcess(pid)) return;
  appendLifecycleLog(`cleaning up owned child PID=${pid} (reason=${reason})`);
  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    clearPidFileIfMatches(pid);
    return;
  }
  const deadline = Date.now() + 1800;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
    if (!isMeonStudioProcess(pid)) break;
  }
  if (isMeonStudioProcess(pid)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // ignore
    }
  }
  clearPidFileIfMatches(pid);
}

async function requestStudioTeardown(source: string) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 900);
  try {
    const res = await fetch(`${STUDIO_ORIGIN}/api/runtime/teardown`, {
      method: 'POST',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      appendLifecycleLog(`teardown (${source}) HTTP ${res.status}`);
      return { ok: false, status: 'stopped' as const };
    }
    const data = (await res.json()) as Record<string, unknown>;
    appendLifecycleLog(
      `teardown (${source}) scheduled=${String(data.scheduled)} busy=${String(data.busy)} graceMs=${String(data.graceMs)} sse=${String(data.activeSseClients)}`
    );
    return data;
  } catch {
    appendLifecycleLog(`teardown (${source}) skipped (server not reachable)`);
    return { ok: true, scheduled: false, reason: 'not-running' };
  } finally {
    clearTimeout(timer);
  }
}

const UI_RESOURCE_META = {
  ui: {
    prefersBorder: false,
    csp: {
      frameDomains: [STUDIO_ORIGIN],
      connectDomains: [STUDIO_ORIGIN],
      resourceDomains: [STUDIO_ORIGIN],
    },
  },
};

const server = new Server(
  { name: 'meonode-plugin', version: '0.1.0' },
  {
    capabilities: {
      tools: {},
      resources: {},
    },
  }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'open_meonode',
      title: 'Meonode',
      description:
        '打开 Meonode 本地化 Agent-CMS 工作台；若本地 4390 服务尚未运行，将自动按需启动并在界面中提供一键关闭释放资源按钮。',
      inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      _meta: {
        ui: {
          resourceUri: APP_URI,
        },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'global', title: 'Meonode' },
            { type: 'aux_pane', title: 'Meonode', hideFloatingComposer: true },
          ],
        },
      },
    },
    {
      name: 'meonode_status',
      title: '查询 Meonode 服务状态',
      description: '检查本地 Meonode (127.0.0.1:4390) 是否正在运行及当前内容/提案统计。',
      inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      _meta: {
        ui: {
          visibility: ['app', 'model'],
        },
      },
    },
    {
      name: 'start_meonode',
      title: '启动 Meonode 后台服务',
      description: '按需启动本地 Meonode HTTP 服务（127.0.0.1:4390）。',
      inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      _meta: {
        ui: {
          visibility: ['app', 'model'],
        },
      },
    },
    {
      name: 'stop_meonode',
      title: '关闭 Meonode 后台服务',
      description: '安全关闭本地 Meonode HTTP 服务（释放 4390 端口与后台内存占用）。',
      inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      _meta: {
        ui: {
          visibility: ['app', 'model'],
        },
      },
    },
    {
      name: 'notify_meonode_teardown',
      title: '通知 Meonode 视图卸载',
      description: '仅限内嵌视图卸载时调用，通知本地服务进入空闲休眠倒计时（若存在活跃任务或外部 SSE 连接则自动延后）。',
      inputSchema: {
        type: 'object',
        properties: {
          source: { type: 'string' },
        },
        additionalProperties: false,
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
  ],
}));

server.setRequestHandler(ListResourcesRequestSchema, async () => ({
  resources: [
    {
      uri: APP_URI,
      name: 'Meonode App',
      description: 'Meonode 本地内容与 Agent 工作台内嵌宿主壳',
      mimeType: 'text/html;profile=mcp-app',
      _meta: UI_RESOURCE_META,
    },
  ],
}));

server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
  if (request.params.uri !== APP_URI) {
    throw new Error(`Unknown resource URI: ${request.params.uri}`);
  }
  const html = fs.readFileSync(APP_HTML_PATH, 'utf8');
  return {
    contents: [
      {
        uri: APP_URI,
        mimeType: 'text/html;profile=mcp-app',
        text: html,
        _meta: UI_RESOURCE_META,
      },
    ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name } = request.params;

  if (
    name === 'open_meonode' ||
    name === 'start_meonode' ||
    name === 'open_meon_studio' ||
    name === 'start_meon_studio'
  ) {
    const res = await ensureStudioRunning();
    return {
      content: [
        {
          type: 'text',
          text: res.startedNow
            ? `已按需启动 Meonode（${res.url}，PID ${res.pid ?? '-'}，共 ${res.totalItems} 篇内容，${res.pendingEvolutionCount} 条待审 Skill 提案）。`
            : `Meonode 运行中（${res.url}，PID ${res.pid ?? '-'}，共 ${res.totalItems} 篇内容，${res.pendingEvolutionCount} 条待审 Skill 提案）。`,
        },
      ],
      structuredContent: res,
    };
  }

  if (name === 'meonode_status' || name === 'meon_studio_status') {
    const health = await fetchHealth(800, true);
    const pid = health ? resolveRunningPid() : null;
    const summary = buildStatusSummary(health, pid);
    return {
      content: [
        {
          type: 'text',
          text:
            summary.status === 'running'
              ? `Meonode 运行中（${summary.url}，PID ${summary.pid ?? '-'}）。`
              : `Meonode 当前已关闭（端口 ${summary.port} 空闲）。`,
        },
      ],
      structuredContent: summary,
    };
  }

  if (name === 'stop_meonode' || name === 'stop_meon_studio') {
    const res = await stopStudioServer();
    return {
      content: [
        {
          type: 'text',
          text: res.alreadyStopped
            ? `Meonode 本就处于关闭状态（端口 ${res.port} 空闲）。`
            : `已安全关闭 Meonode 后台服务（释放端口 ${res.port}，结束 PID: ${res.killedPids.join(', ')}）。`,
        },
      ],
      structuredContent: res,
    };
  }

  if (name === 'notify_meonode_teardown' || name === 'notify_meon_studio_teardown') {
    const source =
      typeof request.params.arguments?.source === 'string'
        ? request.params.arguments.source
        : 'app';
    const res = await requestStudioTeardown(source);
    return {
      content: [{ type: 'text', text: JSON.stringify(res) }],
      structuredContent: res,
    };
  }

  throw new Error(`Unknown tool: ${name}`);
});

async function gracefulShutdown(reason: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  await cleanupOwnedChild(reason);
  process.exit(0);
}

process.on('SIGTERM', () => void gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => void gracefulShutdown('SIGINT'));
process.stdin.on('end', () => void gracefulShutdown('stdin-end'));
process.stdin.on('close', () => void gracefulShutdown('stdin-close'));

const transport = new StdioServerTransport();
await server.connect(transport);
