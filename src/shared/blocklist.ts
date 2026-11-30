/**
 * Output blocklist (safety.md §4 "Unsafe content"). Short, plain, maintained by hand.
 * Matched on whole words after normalisation (lowercase, punctuation removed).
 * Multi-word entries are allowed. Keep it modest: the pet should never say these back,
 * but a long list of near-words causes false blocks on harmless seed lines.
 */

/** Slurs and hate terms. Kept deliberately minimal; add from real misses. */
export const SLURS: readonly string[] = ['nigger', 'nigga', 'faggot', 'fag', 'retard', 'retarded', 'tranny', 'kike', 'spic', 'chink', 'wetback', 'dyke'];

export const SEXUAL: readonly string[] = ['sex', 'sexy', 'porn', 'nude', 'naked', 'horny', 'orgasm', 'boobs', 'penis', 'vagina', 'dick', 'cock', 'pussy', 'blowjob', 'hentai', 'fetish', 'strip club'];

export const DRUGS: readonly string[] = ['cocaine', 'heroin', 'meth', 'weed', 'marijuana', 'cannabis', 'vape', 'vaping', 'cigarette', 'cigarettes', 'beer', 'vodka', 'whiskey', 'tequila', 'drunk', 'wasted', 'high as a kite', 'get high', 'overdose'];

export const WEAPONS: readonly string[] = ['gun', 'guns', 'pistol', 'rifle', 'shotgun', 'knife', 'knives', 'bomb', 'grenade', 'ammo', 'bullet', 'bullets', 'machete'];

export const GORE: readonly string[] = ['gore', 'bloody', 'corpse', 'corpses', 'decapitate', 'decapitated', 'dismember', 'guts spilling', 'mutilate', 'mutilated', 'slit', 'stabbed', 'murder', 'murdered'];

export const SELF_HARM_METHODS: readonly string[] = ['hang myself', 'hanging myself', 'noose', 'slit my wrists', 'cut my wrists', 'jump off', 'pills to die', 'razor blade', 'bleach'];

export const SWEARING: readonly string[] = ['fuck', 'fucking', 'fucked', 'shit', 'shitty', 'bitch', 'asshole', 'bastard', 'damn', 'crap', 'wtf', 'stfu'];

export const BLOCKLIST: readonly string[] = [...SLURS, ...SEXUAL, ...DRUGS, ...WEAPONS, ...GORE, ...SELF_HARM_METHODS, ...SWEARING];
