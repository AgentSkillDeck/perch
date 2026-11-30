/**
 * Gemini CLI provider.
 *
 * BEST EFFORT: gemini is not installed on the dev machine, so these flags come from the
 * documented Gemini CLI reference (docs/cli/headless.md, docs/cli/cli-reference.md):
 *   -p, --prompt <text>            Non-interactive (headless) prompt
 *   -m, --model <model>            Model or alias (auto | pro | flash | flash-lite)
 *   -o, --output-format <format>   text | json | stream-json. json => {"response": string, "stats": {...}, "error"?: {...}}
 *   --approval-mode <mode>         default | auto_edit | yolo | plan.  plan = read-only, no tool edits
 * There is NO schema flag and NO system-prompt flag, so persona text goes into -p and the
 * reply is parsed tolerantly (parseReply unwraps the {"response": "..."} envelope and code fences).
 * cwd is an empty temp dir so no GEMINI.md is loaded.
 */
import { findExecutable } from '../detect.js';
import { runCli, CliError } from '../cli.js';
import type { ProviderStatus } from '../../../shared/brain-types.js';
import type { AskOptions, BrainProvider, Prompt } from './types.js';
import { ProviderUnavailable } from './types.js';

export const GEMINI_DEFAULT_MODEL = 'flash-lite';

export function geminiArgs(prompt: Prompt, model?: string): string[] {
  return ['-p', `${prompt.system}\n\n${prompt.user}`, '-m', model || GEMINI_DEFAULT_MODEL, '-o', 'json', '--approval-mode', 'plan'];
}

function notLoggedIn(text: string): boolean {
  return /not (logged|signed) in|login required|authenticate|GEMINI_API_KEY|401|unauthorized/i.test(text);
}

export class GeminiProvider implements BrainProvider {
  readonly id = 'gemini' as const;
  readonly name = 'Gemini CLI';
  private exe: string | null = null;

  constructor(private readonly find: (name: string) => Promise<string | null> = findExecutable) {}

  buildArgs(prompt: Prompt, model?: string): { cmd: string; args: string[] } {
    return { cmd: 'gemini', args: geminiArgs(prompt, model) };
  }

  async detect(): Promise<ProviderStatus> {
    this.exe = await this.find('gemini');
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
    const exe = this.exe ?? (await this.find('gemini'));
    if (!exe) throw new ProviderUnavailable('gemini not found');
    this.exe = exe;
    const r = await runCli(exe, geminiArgs(prompt, opts.model), { timeoutMs: opts.timeoutMs, extraEnv: { GEMINI_SANDBOX: '' } });
    const out = r.stdout.trim();
    if (!out) {
      if (notLoggedIn(r.stderr)) throw new ProviderUnavailable('not logged in');
      throw new CliError(`gemini exited ${r.code} with no output: ${r.stderr.slice(0, 200)}`, r);
    }
    try {
      const env = JSON.parse(out) as { error?: { message?: string } };
      if (env.error?.message) {
        if (notLoggedIn(env.error.message)) throw new ProviderUnavailable('not logged in');
        throw new CliError(`gemini error: ${env.error.message.slice(0, 200)}`, r);
      }
    } catch (err) {
      if (err instanceof ProviderUnavailable || err instanceof CliError) throw err;
    }
    return out;
  }
}
