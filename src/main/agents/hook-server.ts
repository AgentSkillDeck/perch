/**
 * The local end of the agent hooks (opt-in; only runs while "Answer from Perch" is on). A Unix socket (0600, in a
 * 0700 folder) or, on Windows, a named pipe. Nothing listens on the network.
 *
 * Each hook run opens one connection and sends one JSON line (shared/agent-hooks.ts parseHookMessage). Status events
 * are read and the connection closes. A PermissionRequest stays open until the user clicks Allow or Deny on the
 * bubble, or Perch has no answer (`release`), or the hook goes away (the user answered "No" in the terminal, the
 * hook timed out, Claude Code quit): then the bubble is withdrawn.
 *
 * No timers run while idle: the server only wakes on a connection.
 */
import { EventEmitter } from 'node:events';
import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { applyHookEvent, markWorking, parseHookMessage, type HookMessage, type HookSession } from '../../shared/agent-hooks.js';
import { HOOK_CONFIG_NAME, HOOK_SCRIPT_NAME, HOOK_SCRIPT_SOURCE, PERMISSION_WAIT_MS } from './hook-script.js';

export interface PendingAsk {
  id: string;
  sessionId: string;
  agent: string;
  toolName: string;
  toolInput: Record<string, string>;
  cwd: string;
  at: number;
}

export type AskDecision = 'allow' | 'deny';

export interface HookServerOptions {
  /** folder for the script, its config and (when the path is short enough) the socket */
  dir: string;
  platform?: NodeJS.Platform;
  /** how long the script waits on a permission request (ms) */
  waitMs?: number;
  now?: () => number;
}

const MAX_LINE = 64 * 1024;

/** Unix socket paths are capped at ~104 bytes on macOS: fall back to a short private folder in tmp. */
export function socketPathFor(dir: string, platform: NodeJS.Platform, token: string): string {
  if (platform === 'win32') return `\\\\.\\pipe\\perch-agent-hooks-${token.slice(0, 12)}`;
  const p = path.join(dir, 'perch.sock');
  if (Buffer.byteLength(p) <= 100) return p;
  const uid = typeof process.getuid === 'function' ? process.getuid() : 0;
  return path.join(os.tmpdir(), `perch-${uid}`, 'hooks.sock');
}

/** Writes the hook script (no secrets in it) into `dir`. Used on install and on every server start. */
export async function writeHookScript(dir: string): Promise<string> {
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, HOOK_SCRIPT_NAME);
  await fs.writeFile(file, HOOK_SCRIPT_SOURCE, { encoding: 'utf8', mode: 0o644 });
  return file;
}

/**
 * Events: 'ask' (PendingAsk) a new request to show; 'withdraw' (id) a request is no longer waiting; 'status'
 * (HookSession[]) the per-session list changed; 'stop' (HookSession) a session finished its turn.
 */
export class AgentHookServer extends EventEmitter {
  private server: net.Server | null = null;
  private token = '';
  private socketPath = '';
  private readonly open = new Map<string, { ask: PendingAsk; sock: net.Socket }>();
  private list: HookSession[] = [];
  private readonly platform: NodeJS.Platform;
  private readonly waitMs: number;
  private readonly now: () => number;

  constructor(private readonly opts: HookServerOptions) {
    super();
    this.platform = opts.platform ?? process.platform;
    this.waitMs = opts.waitMs ?? PERMISSION_WAIT_MS;
    this.now = opts.now ?? Date.now;
  }

  get running(): boolean {
    return this.server !== null;
  }

  get socket(): string {
    return this.socketPath;
  }

  sessions(): HookSession[] {
    return this.list;
  }

  /** Waiting requests, oldest first. */
  pending(): PendingAsk[] {
    return [...this.open.values()].map((x) => x.ask);
  }

  async start(): Promise<void> {
    if (this.server) return;
    const dir = this.opts.dir;
    await writeHookScript(dir);
    this.token = randomBytes(24).toString('hex');
    this.socketPath = socketPathFor(dir, this.platform, this.token);
    if (this.platform !== 'win32') {
      await fs.mkdir(path.dirname(this.socketPath), { recursive: true, mode: 0o700 });
      await fs.rm(this.socketPath, { force: true });
    }
    const server = net.createServer((sock) => this.onConnection(sock));
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.socketPath, () => {
        server.off('error', reject);
        resolve();
      });
    });
    server.on('error', () => {
      /* a broken connection must never take Perch down */
    });
    if (this.platform !== 'win32') await fs.chmod(this.socketPath, 0o600).catch(() => {});
    this.server = server;
    // the script reads this on every run; written last so a hook never finds a config without a listener
    const cfg = path.join(dir, HOOK_CONFIG_NAME);
    await fs.writeFile(cfg, JSON.stringify({ socket: this.socketPath, token: this.token, waitMs: this.waitMs }), { encoding: 'utf8', mode: 0o600 });
    await fs.chmod(cfg, 0o600).catch(() => {});
  }

  /** Closes the socket; every waiting hook gets no decision (the terminal prompt decides). */
  async stop(): Promise<void> {
    const server = this.server;
    if (!server) return;
    this.server = null;
    await fs.rm(path.join(this.opts.dir, HOOK_CONFIG_NAME), { force: true }).catch(() => {});
    for (const id of [...this.open.keys()]) this.release(id);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (this.platform !== 'win32') await fs.rm(this.socketPath, { force: true }).catch(() => {});
    if (this.list.length) {
      this.list = [];
      this.emit('status', this.list);
    }
  }

  /** The user clicked Allow or Deny. False when the request is gone (answered in the terminal, timed out). */
  answer(id: string, decision: AskDecision): boolean {
    if (decision !== 'allow' && decision !== 'deny') return false;
    const entry = this.open.get(id);
    if (!entry) return false;
    this.open.delete(id);
    entry.sock.end(JSON.stringify({ decision }) + '\n');
    this.list = markWorking(this.list, entry.ask.sessionId, this.now());
    this.emit('withdraw', id);
    this.emit('status', this.list);
    return true;
  }

  /** No decision from Perch: the hook exits quietly and Claude Code's own prompt decides. */
  release(id: string): void {
    const entry = this.open.get(id);
    if (!entry) return;
    this.open.delete(id);
    entry.sock.end(JSON.stringify({ decision: 'none' }) + '\n');
    this.emit('withdraw', id);
  }

  private onConnection(sock: net.Socket): void {
    let buf = '';
    let handled = false;
    sock.setEncoding('utf8');
    sock.on('error', () => sock.destroy());
    // a hook that connects and says nothing is dropped
    sock.setTimeout(5000, () => {
      if (!handled) sock.destroy();
    });
    sock.on('data', (d: string) => {
      if (handled) return;
      buf += d;
      if (buf.length > MAX_LINE) return void sock.destroy();
      const nl = buf.indexOf('\n');
      if (nl < 0) return;
      handled = true;
      sock.setTimeout(0);
      const msg = parseHookMessage(buf.slice(0, nl), this.token);
      if (!msg) return void sock.destroy();
      this.onMessage(msg, sock);
    });
  }

  private onMessage(msg: HookMessage, sock: net.Socket): void {
    const now = this.now();
    // a new prompt, a finished turn, a closed session or a new request mean the earlier request was settled in the
    // terminal. Not a Notification: Claude Code sends permission_prompt ~6 s into the same, still-open prompt.
    if (msg.event !== 'Notification') for (const [id, e] of this.open) if (e.ask.sessionId === msg.sessionId) this.release(id);
    this.list = applyHookEvent(this.list, msg, now);
    this.emit('status', this.list);
    if (msg.event === 'Stop') {
      const s = this.list.find((x) => x.id === msg.sessionId);
      if (s) this.emit('stop', s);
    }
    if (msg.event !== 'PermissionRequest') {
      sock.end();
      return;
    }
    const id = randomBytes(6).toString('hex');
    const ask: PendingAsk = { id, sessionId: msg.sessionId, agent: 'Claude Code', toolName: msg.toolName ?? 'a tool', toolInput: msg.toolInput ?? {}, cwd: msg.cwd, at: now };
    this.open.set(id, { ask, sock });
    sock.on('close', () => {
      if (!this.open.has(id)) return;
      this.open.delete(id);
      this.emit('withdraw', id);
    });
    this.emit('ask', ask);
  }
}
