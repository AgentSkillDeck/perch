/**
 * Chat/voice pre-flight (safety.md §1). Pure. The controller calls this BEFORE the brain:
 *
 *   raw text → detectDistress   (hit  → crisis path; no LLM, nothing stored)
 *            → parseIntent      (local command → run it, then a matching seed line)
 *            → sanitizeUserText (empty → fallback seed line, no LLM)
 *            → Brain.askLive    (LLM → validateReply → crisis check → filterOutput → fallback)
 *
 * The distress check must run before parseIntent, on the raw text, for typed and spoken input alike.
 */
import { parseIntent, type Intent } from './intents.js';
import { detectDistress, type DistressHit } from './safety.js';
import { sanitizeUserText } from './brain-prompt.js';

export type ChatPlan = { kind: 'crisis'; hit: DistressHit } | { kind: 'intent'; intent: Intent } | { kind: 'ask'; text: string } | { kind: 'empty' };

/**
 * Decide what to do with a chat/voice message. `kidMode` is accepted for parity with the
 * crisis copy selection; the checks themselves are identical in both modes.
 */
export function prepareChat(raw: string, _kidMode: boolean): ChatPlan {
  const hit = detectDistress(raw);
  if (hit) return { kind: 'crisis', hit };
  const intent = parseIntent(raw);
  if (intent.kind !== 'chat') return { kind: 'intent', intent };
  const text = sanitizeUserText(raw);
  if (!text) return { kind: 'empty' };
  return { kind: 'ask', text };
}
