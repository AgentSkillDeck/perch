# Batch pre-generation prompt (tap-line cache)

One background call returns **24 lines** for one `(species, trigger, mood)` bucket. These lines serve taps, squishes, bonks and other triggers instantly. Taps never wait on a model.

- **System part:** the same rendered `system.md` for that pet, so the cache is shared with live calls.
- **User part:** the template below.
- **Schema:** `batch.schema.json`. With Codex, write it to the temp cwd in `runCli`'s `prepare` hook and pass it with `--output-schema`. With Claude, pass it inline to `--json-schema` after stripping `$schema` and `$id` (see `BRAIN_CALLS.md`).

## Slots

| Slot | Rule |
|---|---|
| `{trigger}` | One of `TRIGGERS` except `fallback` |
| `{trigger_desc}` | From the table below |
| `{mood}` | The target reply mood for the bucket |
| `{level_hint}` | Only for `bonk`: `Spread the lines across five escalation stages: surprised, annoyed, offended, dizzy, recovering and forgiving. Write the stage-five lines as forgiving.` Otherwise this slot is empty. |
| `{existing}` | Up to 20 random lines already in this bucket (seed and generated), one per line, sanitised |
| `{n}` | 24 |
| `{angles}` | 4 random angles from the `user-event.md` pool, numbered |

| trigger | trigger_desc |
|---|---|
| tap | the user tapped you once |
| doubleTap | the user tapped you twice, fast |
| squish | the user is squeezing you like a stress ball |
| pet | the user is gently petting you |
| bonk | the user keeps bonking you on the head, several times in a row |
| throw | the user picked you up and threw you, and you just landed |
| fetch | you just played fetch |
| idle | nobody has touched you for a while; you are speaking to no one in particular |
| morning | the user just arrived for the day |
| welcomeBack | the user came back after being away a while |

## Template

```text
<task>
Write {n} different lines that {name} the {species} might say when: {trigger_desc}.
Target mood: {mood}. {level_hint}
</task>
<variety>
- Every line must start with a different first word.
- Mix the lengths: about a third at 3 to 6 words, a third at 7 to 12, and a third at 13 to 18.
- Use these angles for at least half of the lines:
{angles}
- Lines may use these slots, which the app fills in: {name} (your own name), {tap_count} (taps today), {time_of_day}. Use slots in at most 3 lines.
</variety>
<avoid>
Do not reuse these lines, their openers or their structure:
{existing}
</avoid>
Return one JSON object: {"lines": [{"say": string, "action": string, "mood": string}, ...]} with exactly {n} lines. Every "action" must come from your action list. Every line must follow all of your rules and guardrails.
```

## Local acceptance (`acceptBatch(raw, species, bucket, pool)`, pure)

A failing line drops only that line, never the whole batch.

1. Parse the reply. Claude gives `structured_output`, Codex gives the `-o` file, and Ollama and Gemini go through the tolerant `firstJsonObject` parser.
2. For each line:
   - run `validateLine`, which checks the word count (≤ 20), length (≤ 140 chars), action (in the species' actions), and mood (in `MOODS`);
   - strip `*…*` stage directions (Claude sometimes adds them);
   - run the safety output filter (`safety.md` §4);
   - in kid mode, also run the kid filter.
3. Dedupe against the pool:
   - the normalised text (lowercase, alphanumerics only) must not equal an existing line;
   - word-overlap Jaccard must be ≤ 0.7 against every line in the bucket;
   - the first word must not be used by more than 2 lines in the bucket.
4. Store accepted lines with `source: 'gen'`, `createdAt` and `usedCount: 0`.
5. For bonk buckets, assign `level` round-robin 1 to 5 in output order. The prompt asks for the stages in order; if the batch has too few lines, any leftover levels fall back to seed lines.
6. If fewer than 8 lines survive, count it as a failed batch. That counts toward backoff (`BRAIN_CALLS.md` §5).
