# Brain calls: exact arguments per backend and the call policy

Sources: `research/PROMPTS.md`, plus fresh measurements on this machine on **2026-12-01** (macOS arm64, claude 2.1.332, codex-cli 0.155.1), each with an empty temp cwd and stdin closed. Gemini and Ollama are not installed here, so they are not measured.

## 0. Measured today (these change earlier decisions)

| Finding | Evidence | Consequence |
|---|---|---|
| **Codex rejects `model_reasoning_effort="minimal"` on every installed model.** | `400 Unsupported value: 'minimal' is not supported with the 'gpt-6-astra' model. Supported values are: 'low', 'medium', 'high', 'xhigh', and 'max'.` The models cache lists `low..max` (sometimes `ultra`) for all 8 models; none list `minimal`. | Choose the effort per model (§2.1). The default is **`low`**. Use `minimal` only when the model's supported list contains it. |
| Codex `low` on `gpt-6-luna` takes **4.8 s**; on `gpt-6-astra` (the account default) **7.2 s**. A 5-line batch on luna takes **6.8 s**. | Timed with `--output-schema` and `-s read-only`. | Prefer a small or fast model (§2.1). |
| **Strict schema works on Codex.** Every property is required, nullability is expressed as `"type":["string","null"]` with `null` in the enum, and there are no length keywords. | Both `prompts/schema.json` and `prompts/batch.schema.json` returned valid objects. | Keep these schemas as the canonical ones. |
| **Claude `--json-schema` rejects `"$schema": ".../draft/2020-12/schema"`.** | `Error: --json-schema is not a valid JSON Schema: no schema with key or ref "https://json-schema.org/draft/2020-12/schema"`, exit 1, 0.7 s. | Strip `$schema`, `$id`, `title` and top-level `description` before passing the schema (`schemaForCli()`). |
| Claude lean call with a stripped schema: **2.9 s** for a reply and **3.8 s** for a 5-line batch, with `structured_output` populated and `num_turns: 2`. | haiku, lean flags. | Matches the research (about 3 s). |
| Claude sometimes writes stage directions such as `*goes floppy like a loaf*` inside `say`. | batch output | The output filter strips `*…*` (`safety.md` §4). |
| Codex still prints skill and MCP errors to stderr even with `--ignore-user-config`. | stderr | Ignore stderr unless the exit code is non-zero. Read only the `-o` file. |

## 1. Claude Code (`claude -p`)

The `claude.ts` code is already almost right. It needs three changes: pass the strict schema, strip `$schema`, and move `--json-schema` to an always-on flag.

```ts
export function claudeArgs(p: Prompt, model: string | undefined, schema: object): string[] {
  return [
    '-p', p.user,                                   // user-event.md (or batch.md) rendered
    '--model', model || 'haiku',
    '--output-format', 'json',
    '--json-schema', JSON.stringify(schemaForCli(schema)), // $schema/$id/title/description removed
    '--system-prompt', p.system,                    // system.md rendered; REPLACES the 30k default
    '--tools', '',
    '--setting-sources', '',
    '--disable-slash-commands',
    '--strict-mcp-config',
    '--no-session-persistence',
  ];
}
```

- **Never use `--bare`.** It refuses OAuth/subscription logins ("Not logged in") and needs `ANTHROPIC_API_KEY`.
- **Close stdin.** `cli.ts` already spawns with `stdio: ['ignore', 'pipe', 'pipe']`, so the 3 s "no stdin data received" wait cannot happen. Keep it that way, and add a test asserting `stdio[0] === 'ignore'`.
- **Run with cwd set to an empty temp dir.** `runCli` already does this.
- **Parse:** read `JSON.parse(stdout).structured_output`. If that fails, fall back to `firstJsonObject(.result)`. `is_error: true` together with "not logged in" means `ProviderUnavailable`.
- **Timeout:** 12 s live, 25 s batch.
- **Cache:** keep the system text byte-identical per (pet, kid mode, day-rotation), so the prompt cache hits.

## 2. Codex CLI (`codex exec`)

```ts
export function codexArgs(p: Prompt, cwd: string, model: string | undefined, effort: 'minimal' | 'low'): string[] {
  const args = [
    'exec',
    '--skip-git-repo-check',          // the temp cwd is not a git repo
    '--ephemeral',
    '--ignore-user-config',
    '--ignore-rules',
    '-s', 'read-only',
    '--color', 'never',
    '-C', cwd,
    '-c', `model_reasoning_effort="${effort}"`,
    '--output-schema', join(cwd, 'schema.json'),      // written in runCli's prepare() hook
    '-o', join(cwd, 'last-message.json'),             // read in collect(); the only thing parsed
  ];
  if (model) args.push('-m', model);
  args.push(`${p.system}\n\n${p.user}\n\nDo not run any commands. Reply with the JSON object only.`);
  return args;
}
```

Codex has no system-prompt flag, so the system text goes first in the single prompt string (for prefix caching), and the event follows. Its `-o` file holds the schema-valid JSON object itself, with no envelope.

### 2.1 Model and effort selection (`pickCodexModel()`, run at detect time and cached)

1. If the user set `settings.brainModels.codex`, use that model.
2. Otherwise, read `$CODEX_HOME/models_cache.json` (default `~/.codex/models_cache.json`), read-only and optional. Pick the first slug present from `['gpt-6-luna', 'gpt-5.6-luna']`, then any slug containing `mini` or `luna`. If none is found, pass no `-m`, which uses the account default.
3. Effort: `minimal` if that model's `supported_reasoning_levels` contains `minimal`; otherwise `low`.
4. **Self-heal:** if a call fails with stderr matching `/reasoning\.effort|Unsupported value/`, retry **once** with `low`. If that fails too, retry without `-c model_reasoning_effort`. Cache whichever works for the session.

The brief asked for `-c model_reasoning_effort="minimal"`. That is correct in intent, but today it fails on this account, so it stays conditional. Do not hardcode it.

Timeouts: 15 s live, 30 s batch.

## 3. Gemini CLI (`gemini -p`): not installed, unverified

```ts
['-p', `${p.system}\n\n${p.user}\n\nReturn only the JSON object, no code fences.`, '-m', model || 'flash-lite', '-o', 'json', '--approval-mode', 'plan']
```

- `gemini.ts` currently uses `--sandbox --approval-mode default`. **Change it to the line above.** `--sandbox` can need a container runtime, and `plan` is the read-only mode. Both changes are from the docs; verify them on the first machine that has Gemini installed.
- There is no schema flag. Paste the schema's `properties` summary into the prompt (the closing line of `system.md` already does this).
- Parse with `JSON.parse(stdout).response`, then `firstJsonObject`, then validate. Exit code 42 means an input error and 53 means the turn limit; treat both as a failed call.
- Timeouts: 15 s live, 30 s batch. Record the measured latency in Settings.

## 4. Ollama (HTTP `POST http://127.0.0.1:11434/api/chat`): not installed, unverified

Live:

```json
{
  "model": "<settings.brainModels.ollama || 'qwen2.5:3b'>",
  "stream": false,
  "think": false,
  "keep_alive": "30m",
  "format": "<schemaForCli(replySchema(species))>",
  "options": { "temperature": 0.9, "top_p": 0.95, "repeat_penalty": 1.15, "num_predict": 120, "num_ctx": 2048 },
  "messages": [
    { "role": "system", "content": "<system.md rendered WITHOUT the <examples> block>" },
    { "role": "user", "content": "<example 1 event + user_message>" }, { "role": "assistant", "content": "<example 1 JSON>" },
    { "role": "user", "content": "<example 2 …>" }, { "role": "assistant", "content": "<example 2 JSON>" },
    { "role": "user", "content": "<example 3 …>" }, { "role": "assistant", "content": "<example 3 JSON>" },
    { "role": "user", "content": "<user-event.md rendered>" }
  ]
}
```

Batch: the same request, with `format` set to the batch schema, `temperature` 1.0, `num_predict` 1400 and `num_ctx` 4096.

- `ollama.ts` currently sends `format: 'json'`. **Change it to the schema object** and add `think`, `keep_alive` and `options`.
- Small models follow chat-format examples better than examples embedded in the system text, so Ollama gets the few-shots as message turns.
- Timeouts: 8 s live (the model is warm), 40 s batch. A cold load on the first call can take 2 to 10 s, so warm it up at launch (§5.4).
- `detect()` uses `GET /api/tags` with a 1.5 s timeout. If no models are pulled, the provider counts as unavailable. Perch has no network access of its own; `127.0.0.1` is local only.

## 5. Call policy

### 5.1 What may call a model

| Trigger | Path |
|---|---|
| tap, double tap, squish, pet, bonk, throw, fetch, idle, morning, welcomeBack | **Never live.** Served instantly from the line pool (`pickLine`, BEHAVIOUR_SPEC §11): generated lines first, seed lines as fallback. |
| chat message, voice transcript | **Live lane**, after the distress check (`safety.md` §1). |
| distress hit, offline, provider error, timeout, kid-mode block | Never a model. Use the fixed copy or a `fallback` seed line. |
| background refill | **Batch lane** (§5.3). |

Remove `settings.brainTapRatio` (settings v4 migration drops it). Taps never go live.

### 5.2 Live lane

- At most 1 call in flight. Minimum gap 3 s. Hourly cap `settings.brainMaxPerHour` (default 30). Use the existing `RateLimiter` instance, dedicated to this lane.
- If a second chat arrives while one is in flight, queue just the latest one (drop older queued ones). The pet shows `think`.
- Validate the reply. If parsing fails and less than 6 s has passed, retry once with the user part suffixed `Return ONLY the JSON object.` Otherwise use a `fallback` seed line.
- Map the action to the species set (`species.actions`, otherwise `actionFallback`). Under reduced motion, also apply the action map in BEHAVIOUR_SPEC §7.3.
- `Brain.ask` currently returns null whenever *any* call is in flight. Split it into `askLive()` and `runBatch()`, each with its own flag and limiter, so a batch never swallows a chat. At most 2 CLI processes may exist at once (1 live and 1 batch).

### 5.3 Batch lane (tap-line cache refill)

**Preconditions:** all must hold.
- `smartReplies` is on.
- The app has been running for at least 5 min.
- Activity is `away`, or `present` with system idle ≥ 60 s (BEHAVIOUR_SPEC §8).
- `powerMonitor.isOnBatteryPower()` is false, or the battery check is unavailable.
- Not inside quiet hours **and** DND at the same time. Either one alone is fine, because nobody sees the work.
- The live lane is idle.

**Limits:**
- At most 1 batch in flight.
- At least 10 min between batches.
- At most 4 per hour and **20 per day**, counted in `userData/brain-usage.json` and reset at local midnight.

**Which bucket to fill next:**
- Only the **current** species.
- The bucket is `(trigger, mood)`. A bucket needs a refill when it has fewer than 10 *unused* generated lines (`usedCount === 0`).
- Trigger priority: tap, then idle, then pet, then squish, then bonk, then morning, then throw, then doubleTap, then fetch, then welcomeBack.
- Mood order: the compatible moods for the current BodyMood first, then the rest.

**Provider choice:**
- Ollama if it is available (free and local). Otherwise the user's selected provider, or the first available one in `PROVIDER_ORDER`.
- The batch schema is `prompts/batch.schema.json`, and each batch asks for 24 lines (`batch.md`).

**Storage:**
- Lines go through the existing `line-cache.ts` (one JSON file of `species|trigger` buckets in `userData`).
- Cap each bucket at 60 lines. Drop the most-used generated lines first, and never drop seed lines.
- If a generated line is used 3 or more times and a fresh one is available, retire it.

**Backoff:**
- A failed batch (an error, or fewer than 8 accepted lines) doubles the minimum gap, up to 2 h. A success resets it.
- 3 `ProviderUnavailable` errors in a row pause the lane until the next `rescan()`.

### 5.4 Warm-up and status

- At launch, if `smartReplies` is on, the first batch (once its preconditions hold) also serves as the warm-up. There is no separate warm-up call.
- For Ollama only, send one `keep_alive` ping with an empty prompt after detect.
- Settings shows, per provider: available or not, the detail string, and the p50 latency over the last 20 calls (stored locally only). Auto mode prefers the fastest *working* provider for the live lane.

## 6. Schema handling (`src/shared/brain-schema.ts`)

```ts
export function replySchema(sp: SpeciesDef): JsonSchema;      // prompts/schema.json with action.enum = sp.actions
export function batchSchema(sp: SpeciesDef): JsonSchema;      // prompts/batch.schema.json with action.enum = sp.actions
export function schemaForCli(s: JsonSchema): JsonSchema;       // drops $schema, $id, title, top-level description
export function validateReply(o: unknown, sp: SpeciesDef): PerchReply | null;  // our own check; never trust the CLI
```

Update `MOODS` in `brain-types.ts` to the 8 values in BEHAVIOUR_SPEC §0. The current `replySchema()` makes `sound` optional and omits `crisis`. That is not strict-mode compatible, so replace it.

## 7. Tests (vitest)

1. `claudeArgs` contains `--tools ''`, `--setting-sources ''`, `--disable-slash-commands`, `--strict-mcp-config` and `--json-schema`, and does **not** contain `--bare`. The parsed `--json-schema` value has no `$schema` key.
2. `codexArgs` contains `exec`, `--output-schema`, `-s read-only`, `--ephemeral`, `--ignore-user-config` and `-o`, and its effort is `low` when the model's levels lack `minimal`.
3. `pickCodexModel` with a fixture `models_cache.json` (the 8 slugs above) returns `gpt-6-luna` with effort `low`. With a missing file it returns `{ model: undefined, effort: 'low' }`.
4. `schemaForCli(replySchema(cat))` has every property in `required`, and `sound.type` is `['string', 'null']`.
5. Lanes: a batch in flight does not make `askLive` return null.
6. Batch preconditions: on battery power, while active, or with 20 batches already today, nothing is scheduled.
7. `runCli` spawns with `stdio[0] === 'ignore'`.
