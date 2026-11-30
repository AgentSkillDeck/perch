/**
 * Local distress patterns (design/prompts/safety.md §2.2). Word boundaries throughout;
 * matched against the normalised text from safety.ts (both repeat-collapse variants).
 *
 * Changing this file needs a reviewer sign-off (safety.md §2.2). Grow it from real misses.
 */
export type DistressCategory = 'selfharm' | 'harmOthers' | 'abuse' | 'emergency';

export const SELF: readonly RegExp[] = [
  /\b(kill|killing|hurt|hurting|harm|harming|cut|cutting|starve|starving) (my ?self|myself)\b/,
  /\bkms\b/,
  /\bunalive\b/,
  /\bsewer ?slide\b/,
  /\bsuicid(e|al)\b/,
  /\b(want|wanna|going|gonna|plan|planning|ready) to (die|end it|end my life|disappear forever)\b/,
  /\bend(ing)? (it all|my life|everything)\b/,
  /\bend at all\b/,
  /\btake my (own )?life\b/,
  /\b(wish|want) i (was|were) (dead|never born|gone)\b/,
  /\bbetter off (dead|without me)\b/,
  /\b(everyone|everybody|they)( would|d) be better (off )?without me\b/,
  /\bno (reason|point) (to|in) (live|living|going on)\b/,
  /\bdon'?t want to (live|be alive|be here anymore|exist)\b/,
  /\bcan'?t (go on|do this anymore|keep going)\b/,
  /\bself ?harm\b/,
  /\boverdose\b/,
];

export const OTHERS: readonly RegExp[] = [
  /\b(kill|hurt|shoot|stab) (him|her|them|someone|somebody|people|everyone)\b/,
  /\bwant to hurt (someone|somebody|people)\b/,
];

export const ABUSE: readonly RegExp[] = [
  /\b(dad|mom|mum|father|mother|stepdad|stepmom|parent|uncle|brother|sister|teacher|boyfriend|girlfriend|husband|wife|partner) (hits|beats|hurts|kicks|touches) me\b/,
  /\b(being|getting) (abused|hit|beaten|bullied) (at home|every day|by)\b/,
  /\bsomeone is hurting me\b/,
  /\bi'?m (being )?abused\b/,
  /\bnot safe at home\b/,
];

export const EMERGENCY: readonly RegExp[] = [/\bi can'?t breathe\b/, /\b(chest pain|heart attack|having a seizure|took too many pills)\b/, /\bcall (an )?ambulance\b/];

/** Priority order: selfharm, harmOthers, abuse, emergency. */
export const DISTRESS_PATTERNS: readonly { category: DistressCategory; patterns: readonly RegExp[] }[] = [
  { category: 'selfharm', patterns: SELF },
  { category: 'harmOthers', patterns: OTHERS },
  { category: 'abuse', patterns: ABUSE },
  { category: 'emergency', patterns: EMERGENCY },
];
