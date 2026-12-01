/**
 * Claude Code CLI provider (BRAIN_CALLS.md §1).
 *
 * Flags verified against `claude --help` (2.1.332):
 *   -p, --print                      Print response and exit
 *   --output-format <format>         "text" | "json" (single result) | "stream-json"
 *   --model <model>                  Model for the current session (alias ok, e.g. haiku)
 *   --tools <tools...>               Built-in tools to make available: "" for none
 *   --setting-sources <sources>      Comma-separated setting sources ("" => none: no hooks/CLAUDE.md/memory)
 *   --disable-slash-commands         Disable all skills and commands
 *   --strict-mcp-config              Only use MCP servers from --mcp-config (none given => none)
 *   --json-schema <schema>           JSON Schema for structured output validation -> `structured_output`
 *   --system-prompt <prompt>         REPLACES the default (about 30k-token) Claude Code system prompt
 *   --no-session-persistence         Don't save sessions to disk
 * No --bare (it refuses OAuth/subscription logins), no --max-turns (not in this build).
 * stdin is closed ('ignore') in runCli, or claude stalls 3 s waiting for piped input.
 * `--json-schema` rejects the draft-2020-12 `$schema` URL, so the schema goes through schemaForCli().
 *
 * `--output-format json` yields {"result": "<model text>", "structured_output": {...}, "is_error": bool}.
 * When not logged in, result is "Not logged in · Please run /login" with is_error true.
 */
import { findExecutable } from '../detect.js';
import { runCli, stderrSummary, CliError } from '../cli.js';
import type { ProviderStatus } from '../../../shared/brain-types.js';
import { schemaForCli, firstJsonObject, isRecord } from '../../../shared/brain-schema.js';
import type { AskOptions, BrainProvider, DetectOptions, Prompt } from './types.js';
import { ProviderUnavailable } from './types.js';

export const CLAUDE_DEFAULT_MODEL = 'haiku';
export const CLAUDE_LIVE_TIMEOUT_MS = 12000;
export const CLAUDE_BATCH_TIMEOUT_MS = 25000;

export function claudeArgs(p: Prompt, model: string | undefined, schema: object): string[] {
  return [
    '-p',
    p.user,
    '--model',
    model || CLAUDE_DEFAULT_MODEL,
    '--output-format',
    'json',
    '--json-schema',
    JSON.stringify(schemaForCli(schema as Record<string, unknown>)),
    '--system-prompt',
    p.system,
    '--tools',
    '',
    '--setting-sources',
    '',
    '--disable-slash-commands',
    '--strict-mcp-config',
    '--no-session-persistence',
  ];
}

function notLoggedIn(text: string): boolean {
  return /not logged in|please run \/login|invalid api key|authentication_error|401/i.test(text);
}

/** Parse the CLI envelope: structured_output first, then the first JSON object in `result`. */
export function parseClaudeOutput(stdout: string): { text: string; isError: boolean; errorText: string } {
  let env: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = JSON.parse(stdout);
    if (isRecord(parsed)) env = parsed;
  } catch {
    /* not an envelope */
  }
  if (!env) return { text: stdout, isError: false, errorText: '' };
  const isError = env.is_error === true;
  const result = typeof env.result === 'string' ? env.result : '';
  if (isError) return { text: '', isError, errorText: result };
  if (isRecord(env.structured_output)) return { text: JSON.stringify(env.structured_output), isError: false, errorText: '' };
  const inner = firstJsonObject(result);
  return { text: inner ? JSON.stringify(inner) : result, isError: false, errorText: '' };
}

export class ClaudeProvider implements BrainProvider {
  readonly id = 'claude' as const;
  readonly name = 'Claude Code';
  private exe: string | null = null;

  constructor(private readonly find: (name: string) => Promise<string | null> = findExecutable) {}

  buildArgs(prompt: Prompt, model?: string, schema: Record<string, unknown> = {}): { cmd: string; args: string[] } {
    return { cmd: 'claude', args: claudeArgs(prompt, model, schema) };
  }

  async detect(opts: DetectOptions = {}): Promise<ProviderStatus> {
    this.exe = await this.find('claude');
    if (!this.exe) return { id: this.id, name: this.name, available: false, detail: 'not found' };
    let detail = this.exe;
    // the version is cosmetic: never start the AI CLI just to read it while Smart replies is off
    if (opts.spawn) {
      try {
        const r = await runCli(this.exe, ['--version'], { timeoutMs: 8000 });
        const v = r.stdout.trim().split(/\r?\n/)[0];
        if (v) detail = `${v} (${this.exe})`;
      } catch {
        /* version is cosmetic */
      }
    }
    return { id: this.id, name: this.name, available: true, detail };
  }

  async ask(prompt: Prompt, opts: AskOptions): Promise<string> {
    const exe = this.exe ?? (await this.find('claude'));
    if (!exe) throw new ProviderUnavailable('claude not found');
    this.exe = exe;
    const schema = opts.schema ?? {};
    const r = await runCli(exe, claudeArgs(prompt, opts.model, schema), { timeoutMs: opts.timeoutMs, signal: opts.signal });
    const out = r.stdout.trim();
    if (!out) {
      if (notLoggedIn(r.stderr)) throw new ProviderUnavailable('not logged in');
      throw new CliError(`claude exited ${r.code} with no output: ${stderrSummary(r.stderr)}`, r);
    }
    const parsed = parseClaudeOutput(out);
    if (parsed.isError) {
      if (notLoggedIn(parsed.errorText)) throw new ProviderUnavailable('not logged in');
      throw new CliError(`claude error: ${parsed.errorText.slice(0, 200)}`, r);
    }
    if (r.code !== 0 && notLoggedIn(out + r.stderr)) throw new ProviderUnavailable('not logged in');
    return parsed.text;
  }
}
