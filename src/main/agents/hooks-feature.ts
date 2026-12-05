/**
 * "Answer from Perch" (opt-in, off by default): ties the hook installer, the local hook server, the pet's
 * Allow / Deny bubble and the Den's switch together.
 *
 *  - Off (the default): no socket, no files read or written; Perch only reads the process list.
 *  - Turning it on asks first (a dialog that says exactly what is written where), backs up Claude Code's settings
 *    file, adds Perch's hooks and starts the local socket.
 *  - Turning it off removes Perch's hooks (another backup first) and stops the socket.
 *  - A request is only ever answered by a click. If the pet can't show it, it is released and Claude Code's own
 *    prompt in the terminal decides.
 */
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import { AGENT_HOOKS_CH, askView, tildePath, type AgentHooksView, type HookSession } from '../../shared/agent-hooks.js';
import type { SettingsStore } from '../settings-store.js';
import { AgentHookServer, writeHookScript, type AskDecision, type PendingAsk } from './hook-server.js';
import { claudeSettingsPath, HookInstallError, hookCommand, hooksStatus, installHooks, uninstallHooks } from './hooks-install.js';
import { HOOK_SCRIPT_NAME } from './hook-script.js';

export type { AgentHooksView };

export interface AgentHooksPet {
  canAsk(): boolean;
  showAsk(view: ReturnType<typeof askView> | null): void;
  onHookStop(agent: string): void;
  /** folders of live hook sessions: the process-list guess stays quiet for a Claude Code session in one of them */
  hookCwds: ReadonlySet<string>;
}

export interface AgentHooksDeps {
  store: SettingsStore;
  userDataDir: string;
  /** the user's Node.js (absolute path), or null: the hook script runs on it */
  findNode(): Promise<string | null>;
  pet: () => AgentHooksPet | null;
  /** the consent dialog: true = go ahead */
  confirm(file: string): Promise<boolean>;
  /** the per-agent list changed (menu-bar panel) */
  onStatus?: () => void;
  settingsPath?: string;
  home?: string;
  platform?: NodeJS.Platform;
  warn?: (msg: string) => void;
}

/** Windows: Claude Code's hook shell there is unverified, so the switch stays off rather than write an untested command. */
export function hooksSupported(platform: NodeJS.Platform): boolean {
  return platform !== 'win32';
}

export class AgentHooks {
  private server: AgentHookServer | null = null;
  private lastBackup: string | null = null;
  private busy = false;
  private readonly dir: string;
  readonly settingsPath: string;
  private readonly home: string;

  constructor(private readonly deps: AgentHooksDeps) {
    this.dir = path.join(deps.userDataDir, 'agent-hooks');
    this.settingsPath = deps.settingsPath ?? claudeSettingsPath();
    this.home = deps.home ?? os.homedir();
  }

  get listening(): boolean {
    return !!this.server?.running;
  }

  /** Hook sessions for the menu-bar panel (empty while off). */
  sessions(): HookSession[] {
    return this.server?.sessions() ?? [];
  }

  /** Start or stop the socket to match the setting. Never touches Claude Code's settings. */
  async sync(): Promise<void> {
    const on = this.deps.store.get().agentHooks;
    const pet = this.deps.pet();
    if (on && !this.server) {
      const server = new AgentHookServer({ dir: this.dir });
      server.on('ask', (ask: PendingAsk) => this.onAsk(server, ask));
      server.on('withdraw', () => this.refreshAsk());
      server.on('status', (list: HookSession[]) => {
        const p = this.deps.pet();
        if (p) p.hookCwds = new Set(list.map((x) => x.cwd).filter(Boolean));
        this.deps.onStatus?.();
      });
      server.on('stop', (sess: HookSession) => this.deps.pet()?.onHookStop(sess.agent));
      this.server = server;
      try {
        await server.start();
      } catch (err) {
        this.deps.warn?.(`could not start the hook socket: ${(err as Error).message}`);
        this.server = null;
      }
    } else if (!on && this.server) {
      const server = this.server;
      this.server = null;
      await server.stop();
      this.deps.pet()?.showAsk(null);
    }
    if (pet && !this.listening) pet.hookCwds = new Set();
  }

  /** Settings changed (pause, Quiet, speech bubbles): requests the pet can no longer show go back to the terminal. */
  recheck(): void {
    const server = this.server;
    if (!server) return;
    if (!this.deps.pet()?.canAsk()) for (const a of server.pending()) server.release(a.id);
    this.refreshAsk();
  }

  answer(id: string, decision: AskDecision): boolean {
    return this.server?.answer(id, decision) ?? false;
  }

  private onAsk(server: AgentHookServer, ask: PendingAsk): void {
    if (!this.deps.pet()?.canAsk()) {
      server.release(ask.id);
      return;
    }
    this.refreshAsk();
  }

  /** The oldest waiting request goes on the bubble; none clears it. */
  refreshAsk(): void {
    const pet = this.deps.pet();
    if (!pet) return;
    const list = this.server?.pending() ?? [];
    const first = list[0];
    pet.showAsk(first ? askView(first, list.length - 1, { home: this.home, streamer: this.deps.store.get().streamerMode }) : null);
  }

  async view(message: string | null = null): Promise<AgentHooksView> {
    return {
      supported: hooksSupported(this.deps.platform ?? process.platform),
      on: this.deps.store.get().agentHooks,
      state: await hooksStatus(this.settingsPath),
      file: tildePath(this.settingsPath, this.home),
      backup: this.lastBackup ? tildePath(this.lastBackup, this.home) : null,
      message,
    };
  }

  /** The Den's switch, on: consent, back up, install, listen. */
  async enable(): Promise<AgentHooksView> {
    if (this.busy) return this.view();
    this.busy = true;
    try {
      if (!hooksSupported(this.deps.platform ?? process.platform)) return await this.view('Not on Windows yet, sorry. The terminal prompt works as usual.');
      const node = await this.deps.findNode();
      if (!node) return await this.view('This needs Node.js, and Perch couldn’t find it. Install it from nodejs.org, then try again.');
      if (!(await this.deps.confirm(tildePath(this.settingsPath, this.home)))) return await this.view();
      const script = await writeHookScript(this.dir);
      const r = await installHooks(this.settingsPath, hookCommand(node, script));
      if (r.backupPath) this.lastBackup = r.backupPath;
      this.deps.store.update({ agentHooks: true });
      await this.sync();
      return await this.view(r.backupPath ? `Hooks added. Your old settings are backed up as ${path.basename(r.backupPath)}.` : 'Hooks added.');
    } catch (err) {
      return await this.view(err instanceof HookInstallError ? err.message : `Couldn't add the hooks: ${(err as Error).message}`);
    } finally {
      this.busy = false;
    }
  }

  /** The Den's switch, off (or "Remove Perch's hooks"): back up, remove only Perch's entries, stop listening. */
  async disable(): Promise<AgentHooksView> {
    if (this.busy) return this.view();
    this.busy = true;
    try {
      this.deps.store.update({ agentHooks: false });
      await this.sync();
      const r = await uninstallHooks(this.settingsPath);
      if (r.backupPath) this.lastBackup = r.backupPath;
      // the script goes too: nothing of Perch's is left for Claude Code to find
      await fs.rm(path.join(this.dir, HOOK_SCRIPT_NAME), { force: true }).catch(() => {});
      return await this.view(r.removed ? 'Hooks removed. Claude Code is back to just the terminal.' : 'No Perch hooks found; nothing to remove.');
    } catch (err) {
      return await this.view(err instanceof HookInstallError ? err.message : `Couldn't remove the hooks: ${(err as Error).message}`);
    } finally {
      this.busy = false;
    }
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    if (server) await server.stop();
  }
}

/** The text of the consent dialog (exported for tests and so the Den can say the same thing). */
export function consentDetail(file: string): string {
  return [
    `Perch will add a few hooks to ${file} so Claude Code can tell Perch when it's waiting on you, and ask you from the pet's bubble.`,
    '',
    `What's added: one command (your Node.js runs Perch's small ${HOOK_SCRIPT_NAME}) on PermissionRequest, Notification, Stop, UserPromptSubmit and SessionEnd. Your other hooks and settings stay as they are, and the file is backed up first.`,
    '',
    `What Perch sees: the tool name, a short summary (like the command or file) and the folder. Not your prompts or the conversation. It all stays on this computer, over a private local socket.`,
    '',
    'Perch never says yes on its own. Only a click on Allow does, and the terminal prompt still works as usual.',
    '',
    'Turn it off any time in the Den to remove the hooks.',
  ].join('\n');
}

export function registerAgentHooksIpc(ipcMain: IpcMain, hooks: AgentHooks, fromSettings: (e: IpcMainInvokeEvent) => boolean): void {
  ipcMain.handle(AGENT_HOOKS_CH.status, (e) => (fromSettings(e) ? hooks.view() : null));
  ipcMain.handle(AGENT_HOOKS_CH.enable, (e) => (fromSettings(e) ? hooks.enable() : null));
  ipcMain.handle(AGENT_HOOKS_CH.disable, (e) => (fromSettings(e) ? hooks.disable() : null));
}
