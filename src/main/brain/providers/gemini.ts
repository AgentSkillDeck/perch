/**
 * Gemini CLI provider (BRAIN_CALLS.md §3). BEST EFFORT: gemini is not installed on the dev
 * machine, so these flags come from the documented Gemini CLI reference:
 *   -p, --prompt <text>            Non-interactive (headless) prompt
 *   -m, --model <model>            Model or alias (auto | pro | flash | flash-lite)
 *   -o, --output-format <format>   text | json. json => {"response": string, "stats": {...}, "error"?: {...}}
 *   --approval-mode <mode>         plan = read-only, no tool edits
 * There is NO schema flag and NO system-prompt flag, so the system text goes into -p and the
 * reply is parsed tolerantly (.response, then firstJsonObject). Exit 42 = input error, 53 = turn
 * limit; both are a failed call. cwd is an empty temp dir so no GEMINI.md is loaded.
 */
import { findExecutable } from '../detect.js';
import { runCli, stderrSummary, CliError } from '../cli.js';
import type { ProviderStatus } from '../../../shared/brain-types.js';
import { firstJsonObject, isRecord } from '../../../shared/brain-schema.js';
import type { AskOptions, BrainProvider, DetectOptions, Prompt } from './types.js';
import { ProviderUnavailable } from './types.js';

export const GEMINI_DEFAULT_MODEL = 'flash-lite';
export const GEMINI_LIVE_TIMEOUT_MS = 15000;
export const GEMINI_BATCH_TIMEOUT_MS = 30000;

export function geminiArgs(p: Prompt, model?: string): string[] {
  return ['-p', `${p.system}\n\n${p.user}\n\nReturn only the JSON object, no code fences.`, '-m', model || GEMINI_DEFAULT_MODEL, '-o', 'json', '--approval-mode', 'plan'];
}

function notLoggedIn(text: string): boolean {
  return /not (logged|signed) in|login required|authenticate|GEMINI_API_KEY|401|unauthorized/i.test(text);
}

/** `.response` from the json envelope, then the first JSON object inside it. */
export function parseGeminiOutput(stdout: string): { text: string; error?: string } {
  try {
    const env: unknown = JSON.parse(stdout);
    if (isRecord(env)) {
      const err = isRecord(env.error) && typeof env.error.message === 'string' ? env.error.message : undefined;
      if (err) return { text: '', error: err };
      if (typeof env.response === 'string') {
        const inner = firstJsonObject(env.response);
        return { text: inner ? JSON.stringify(inner) : env.response };
      }
    }
  } catch {
    /* not an envelope */
  }
  return { text: stdout };
}

export class GeminiProvider implements BrainProvider {
  readonly id = 'gemini' as const;
  readonly name = 'Gemini CLI';
  private exe: string | null = null;

  constructor(private readonly find: (name: string) => Promise<string | null> = findExecutable) {}

  buildArgs(prompt: Prompt, model?: string): { cmd: string; args: string[] } {
    return { cmd: 'gemini', args: geminiArgs(prompt, model) };
  }

  async detect(opts: DetectOptions = {}): Promise<ProviderStatus> {
    this.exe = await this.find('gemini');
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
    return { id: this.id, name: this.name, available: true, detail };
  }

  async ask(prompt: Prompt, opts: AskOptions): Promise<string> {
    const exe = this.exe ?? (await this.find('gemini'));
    if (!exe) throw new ProviderUnavailable('gemini not found');
    this.exe = exe;
    const r = await runCli(exe, geminiArgs(prompt, opts.model), { timeoutMs: opts.timeoutMs, signal: opts.signal, extraEnv: { GEMINI_SANDBOX: '' } });
    const out = r.stdout.trim();
    if (!out) {
      if (notLoggedIn(r.stderr)) throw new ProviderUnavailable('not logged in');
      throw new CliError(`gemini exited ${r.code} with no output: ${stderrSummary(r.stderr)}`, r);
    }
    if (r.code === 42 || r.code === 53) throw new CliError(`gemini exited ${r.code}`, r);
    const parsed = parseGeminiOutput(out);
    if (parsed.error) {
      if (notLoggedIn(parsed.error)) throw new ProviderUnavailable('not logged in');
      throw new CliError(`gemini error: ${parsed.error.slice(0, 200)}`, r);
    }
    return parsed.text;
  }
}
