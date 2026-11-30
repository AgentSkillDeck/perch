/**
 * OpenAI Codex CLI provider (non-interactive `codex exec`).
 *
 * Flags verified against `codex exec --help` (codex-cli 0.155.1):
 *   --output-schema <FILE>            JSON Schema FILE describing the final response shape
 *   -s, --sandbox <SANDBOX_MODE>      read-only | workspace-write | danger-full-access
 *   --ephemeral                       Run without persisting session files to disk
 *   --ignore-user-config              Do not load $CODEX_HOME/config.toml; auth still uses CODEX_HOME
 *   --skip-git-repo-check             Allow running Codex outside a Git repository
 *   -c, --config <key=value>          Override a config value (TOML), e.g. model_reasoning_effort="minimal"
 *   -o, --output-last-message <FILE>  File where the last message from the agent is written
 *   -m, --model <MODEL>               Model the agent should use
 * `codex exec` is non-interactive with approval policy "never" (printed in its banner), so no
 * approval flag is needed. The prompt is a positional argument; stdin is /dev/null.
 * Stderr is noisy (skill/MCP load errors), so we read ONLY the -o file.
 *
 * Measured (research/PROMPTS.md): about 3.2 s with reasoning effort minimal, 6.5 s at default.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { findExecutable } from '../detect.js';
import { runCli, CliError } from '../cli.js';
import type { ProviderStatus } from '../../../shared/brain-types.js';
import type { AskOptions, BrainProvider, Prompt } from './types.js';
import { ProviderUnavailable } from './types.js';

export const CODEX_LAST_MESSAGE_FILE = 'last-message.txt';
export const CODEX_SCHEMA_FILE = 'reply-schema.json';

export function codexArgs(prompt: Prompt, model?: string, cwd = '.', withSchema = true): string[] {
  const args = ['exec'];
  if (withSchema) args.push('--output-schema', join(cwd, CODEX_SCHEMA_FILE));
  args.push(
    '-s',
    'read-only',
    '--ephemeral',
    '--ignore-user-config',
    '--skip-git-repo-check',
    // "minimal" is rejected by some models (verified: gpt-6-astra returns 400 "Supported values are:
    // 'low', 'medium', 'high', 'xhigh', and 'max'"), so "low" is the fastest portable setting.
    '-c',
    'model_reasoning_effort="low"',
    '-o',
    join(cwd, CODEX_LAST_MESSAGE_FILE),
  );
  if (model) args.push('-m', model);
  args.push(`${prompt.system}\n\n${prompt.user}`);
  return args;
}

/**
 * OpenAI strict structured outputs demand that `required` lists EVERY key in `properties`
 * (verified: codex 0.155.1 returned 400 "invalid_json_schema ... Missing 'sound'").
 * Optional keys become required-but-nullable; our parser treats null as absent.
 */
export function toStrictSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...schema };
  const props = out.properties;
  if (props && typeof props === 'object' && !Array.isArray(props)) {
    const required = new Set(Array.isArray(out.required) ? (out.required as string[]) : []);
    const next: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(props as Record<string, unknown>)) {
      let sub = v && typeof v === 'object' && !Array.isArray(v) ? toStrictSchema(v as Record<string, unknown>) : v;
      if (!required.has(k) && sub && typeof sub === 'object') {
        const s = sub as Record<string, unknown>;
        const t = s.type;
        sub = { ...s, type: Array.isArray(t) ? [...new Set([...t, 'null'])] : t ? [t, 'null'] : 'null' };
      }
      next[k] = sub;
    }
    out.properties = next;
    out.required = Object.keys(next);
    out.additionalProperties = false;
  }
  if (out.items && typeof out.items === 'object' && !Array.isArray(out.items)) {
    out.items = toStrictSchema(out.items as Record<string, unknown>);
  }
  return out;
}

function notLoggedIn(text: string): boolean {
  return /not logged in|login required|run `?codex login|unauthorized|401|no api key/i.test(text);
}

export class CodexProvider implements BrainProvider {
  readonly id = 'codex' as const;
  readonly name = 'Codex CLI';
  private exe: string | null = null;

  constructor(private readonly find: (name: string) => Promise<string | null> = findExecutable) {}

  buildArgs(prompt: Prompt, model?: string, schema?: Record<string, unknown>): { cmd: string; args: string[] } {
    return { cmd: 'codex', args: codexArgs(prompt, model, '.', schema !== undefined) };
  }

  async detect(): Promise<ProviderStatus> {
    this.exe = await this.find('codex');
    if (!this.exe) return { id: this.id, name: this.name, available: false, detail: 'not found' };
    let detail = this.exe;
    try {
      const r = await runCli(this.exe, ['--version'], { timeoutMs: 8000 });
      const v = r.stdout.trim().split(/\r?\n/)[0];
      if (v) detail = `${v} (${this.exe})`;
    } catch {
      /* cosmetic */
    }
    return { id: this.id, name: this.name, available: true, detail };
  }

  async ask(prompt: Prompt, opts: AskOptions): Promise<string> {
    const exe = this.exe ?? (await this.find('codex'));
    if (!exe) throw new ProviderUnavailable('codex not found');
    this.exe = exe;
    let last = '';
    let r;
    try {
      r = await runCli(exe, (cwd) => codexArgs(prompt, opts.model, cwd, opts.schema !== undefined), {
        timeoutMs: opts.timeoutMs,
        prepare: async (cwd) => {
          if (opts.schema) await writeFile(join(cwd, CODEX_SCHEMA_FILE), JSON.stringify(toStrictSchema(opts.schema)), 'utf8');
        },
        collect: async (cwd) => {
          last = await readFile(join(cwd, CODEX_LAST_MESSAGE_FILE), 'utf8').catch(() => '');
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
      throw new CliError(`codex exited ${r.code} without writing a last message: ${r.stderr.slice(0, 200)}`, r);
    }
    return text;
  }
}
