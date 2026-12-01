/**
 * OpenAI Codex CLI provider (non-interactive `codex exec`), BRAIN_CALLS.md §2.
 *
 * Flags verified against `codex exec --help` (codex-cli 0.155.1):
 *   --output-schema <FILE>            JSON Schema FILE describing the final response shape
 *   -s, --sandbox <SANDBOX_MODE>      read-only | workspace-write | danger-full-access
 *   --ephemeral                       Run without persisting session files to disk
 *   --ignore-user-config              Do not load $CODEX_HOME/config.toml; auth still uses CODEX_HOME
 *   --ignore-rules                    Do not load AGENTS.md / rules
 *   --skip-git-repo-check             Allow running Codex outside a Git repository
 *   -c, --config <key=value>          Override a config value (TOML), e.g. model_reasoning_effort="low"
 *   -o, --output-last-message <FILE>  File where the last message from the agent is written
 *   -m, --model <MODEL>               Model the agent should use
 * Codex has no system-prompt flag, so the system text goes first in the single prompt string.
 * Stderr is noisy (skill/MCP load errors), so we read ONLY the -o file and ignore stderr unless
 * the exit code is non-zero.
 *
 * `minimal` effort is rejected by every model on this account today (400 "Unsupported value"),
 * so the effort is chosen per model by pickCodexModel() and self-heals (§2.1), never hardcoded.
 */
import { readFile as fsReadFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { findExecutable } from '../detect.js';
import { runCli, stderrSummary, CliError } from '../cli.js';
import type { ProviderStatus } from '../../../shared/brain-types.js';
import type { AskOptions, BrainProvider, DetectOptions, Prompt } from './types.js';
import { ProviderUnavailable } from './types.js';

export const CODEX_LAST_MESSAGE_FILE = 'last-message.json';
export const CODEX_SCHEMA_FILE = 'schema.json';
export const CODEX_LIVE_TIMEOUT_MS = 15000;
export const CODEX_BATCH_TIMEOUT_MS = 30000;
export const CODEX_PREFERRED_MODELS: readonly string[] = ['gpt-6-luna', 'gpt-5.6-luna'];

export type CodexEffort = 'minimal' | 'low';

export function codexArgs(p: Prompt, cwd: string, model: string | undefined, effort: CodexEffort | undefined): string[] {
  const args = ['exec', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '--ignore-rules', '-s', 'read-only', '--color', 'never', '-C', cwd];
  if (effort) args.push('-c', `model_reasoning_effort="${effort}"`);
  args.push('--output-schema', join(cwd, CODEX_SCHEMA_FILE), '-o', join(cwd, CODEX_LAST_MESSAGE_FILE));
  if (model) args.push('-m', model);
  args.push(`${p.system}\n\n${p.user}\n\nDo not run any commands. Reply with the JSON object only.`);
  return args;
}

// ---------------------------------------------------------------------------
// §2.1 Model and effort selection
// ---------------------------------------------------------------------------

export interface PickCodexModelOptions {
  settingsModel?: string;
  codexHome?: string;
  readFile?: (file: string) => Promise<string>;
  home?: string;
}

export interface CodexModelChoice {
  model: string | undefined;
  effort: CodexEffort;
}

interface ModelsCacheEntry {
  slug?: string;
  supported_reasoning_levels?: (string | { effort?: string })[];
}

function levelsOf(m: ModelsCacheEntry): string[] {
  return (m.supported_reasoning_levels ?? []).map((l) => (typeof l === 'string' ? l : (l?.effort ?? ''))).filter(Boolean);
}

/**
 * 1. settings.brainModels.codex wins. 2. Else read $CODEX_HOME/models_cache.json (optional):
 * first of ['gpt-6-luna', 'gpt-5.6-luna'], then any slug containing 'mini' or 'luna'; none → no -m.
 * 3. Effort: 'minimal' only if that model's supported levels contain it, else 'low'.
 */
export async function pickCodexModel(opts: PickCodexModelOptions = {}): Promise<CodexModelChoice> {
  const readFile = opts.readFile ?? ((f: string) => fsReadFile(f, 'utf8'));
  const home = opts.codexHome ?? process.env.CODEX_HOME ?? join(opts.home ?? homedir(), '.codex');
  let models: ModelsCacheEntry[] = [];
  try {
    const parsed = JSON.parse(await readFile(join(home, 'models_cache.json'))) as { models?: unknown } | unknown[];
    const list = Array.isArray(parsed) ? parsed : Array.isArray((parsed as { models?: unknown }).models) ? ((parsed as { models: unknown[] }).models) : [];
    models = list.filter((m): m is ModelsCacheEntry => !!m && typeof m === 'object');
  } catch {
    models = [];
  }
  const bySlug = new Map(models.filter((m) => typeof m.slug === 'string').map((m) => [m.slug as string, m]));

  let model: string | undefined = opts.settingsModel || undefined;
  if (!model) {
    model = CODEX_PREFERRED_MODELS.find((s) => bySlug.has(s));
    if (!model) model = [...bySlug.keys()].find((s) => /mini|luna/.test(s));
  }
  const entry = model ? bySlug.get(model) : undefined;
  const effort: CodexEffort = entry && levelsOf(entry).includes('minimal') ? 'minimal' : 'low';
  return { model, effort };
}

export const EFFORT_ERROR_RE = /reasoning\.effort|Unsupported value/;

function notLoggedIn(text: string): boolean {
  return /not logged in|login required|run `?codex login|unauthorized|401|no api key/i.test(text);
}

export class CodexProvider implements BrainProvider {
  readonly id = 'codex' as const;
  readonly name = 'Codex CLI';
  private exe: string | null = null;
  private choice: CodexModelChoice | null = null;
  /** effort that worked this session, after self-heal (undefined = no -c flag) */
  private effortOverride: CodexEffort | undefined | 'unset' = 'unset';

  constructor(
    private readonly find: (name: string) => Promise<string | null> = findExecutable,
    private readonly pick: (settingsModel?: string) => Promise<CodexModelChoice> = (settingsModel) => pickCodexModel({ settingsModel }),
  ) {}

  buildArgs(prompt: Prompt, model?: string): { cmd: string; args: string[] } {
    return { cmd: 'codex', args: codexArgs(prompt, '.', model, 'low') };
  }

  async detect(opts: DetectOptions = {}): Promise<ProviderStatus> {
    this.exe = await this.find('codex');
    if (!this.exe) return { id: this.id, name: this.name, available: false, detail: 'not found' };
    let detail = this.exe;
    // the version is cosmetic: never start the AI CLI just to read it while Smart replies is off
    if (opts.spawn) {
      try {
        const r = await runCli(this.exe, ['--version'], { timeoutMs: 8000 });
        const v = r.stdout.trim().split(/\r?\n/)[0];
        if (v) detail = `${v} (${this.exe})`;
      } catch {
        /* cosmetic */
      }
    }
    this.choice = null;
    this.effortOverride = 'unset';
    return { id: this.id, name: this.name, available: true, detail };
  }

  /** The (model, effort) in use; resolved once per session (or per settings model). */
  async modelChoice(settingsModel?: string): Promise<CodexModelChoice> {
    if (!this.choice || (settingsModel && this.choice.model !== settingsModel)) {
      this.choice = await this.pick(settingsModel);
      this.effortOverride = 'unset';
    }
    return this.choice;
  }

  private async runOnce(exe: string, prompt: Prompt, opts: AskOptions, model: string | undefined, effort: CodexEffort | undefined): Promise<string> {
    let last = '';
    let r;
    try {
      r = await runCli(exe, (cwd) => codexArgs(prompt, cwd, model, effort), {
        timeoutMs: opts.timeoutMs,
        signal: opts.signal,
        prepare: async (cwd) => {
          await writeFile(join(cwd, CODEX_SCHEMA_FILE), JSON.stringify(opts.schema ?? { type: 'object' }), 'utf8');
        },
        collect: async (cwd) => {
          last = await fsReadFile(join(cwd, CODEX_LAST_MESSAGE_FILE), 'utf8').catch(() => '');
        },
      });
    } catch (err) {
      if (err instanceof CliError && notLoggedIn(`${err.result.stdout ?? ''}${err.result.stderr ?? ''}`)) {
        throw new ProviderUnavailable('not logged in');
      }
      throw err;
    }
    const text = last.trim();
    if (!text) {
      if (notLoggedIn(r.stdout + r.stderr)) throw new ProviderUnavailable('not logged in');
      throw new CliError(`codex exited ${r.code} without writing a last message: ${stderrSummary(r.stderr)}`, r);
    }
    return text;
  }

  async ask(prompt: Prompt, opts: AskOptions): Promise<string> {
    const exe = this.exe ?? (await this.find('codex'));
    if (!exe) throw new ProviderUnavailable('codex not found');
    this.exe = exe;
    const choice = await this.modelChoice(opts.model);
    const model = opts.model || choice.model;
    const effort: CodexEffort | undefined = this.effortOverride === 'unset' ? choice.effort : this.effortOverride;

    const isEffortError = (err: unknown) => err instanceof CliError && EFFORT_ERROR_RE.test(`${err.result.stderr ?? ''}${err.result.stdout ?? ''}${err.message}`);
    try {
      const text = await this.runOnce(exe, prompt, opts, model, effort);
      this.effortOverride = effort;
      return text;
    } catch (err) {
      if (!isEffortError(err)) throw err;
      // §2.1 self-heal: retry once with 'low', then without the -c flag; cache what works.
      const ladder: (CodexEffort | undefined)[] = effort === 'low' ? [undefined] : ['low', undefined];
      let lastErr: unknown = err;
      for (const e of ladder) {
        if (opts.extraCall && !opts.extraCall()) break; // the hourly cap counts model calls, not chats (review M6)
        try {
          const text = await this.runOnce(exe, prompt, opts, model, e);
          this.effortOverride = e;
          return text;
        } catch (err2) {
          lastErr = err2;
          if (!isEffortError(err2)) throw err2;
        }
      }
      throw lastErr;
    }
  }
}
