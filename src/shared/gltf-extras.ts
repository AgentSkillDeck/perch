/**
 * Optional names inside a glTF pet's model that Perch understands (docs/PET_FORMAT.md, "Extras inside the model").
 * They live in the .glb itself, so they survive import unchanged and an older Perch simply ignores them.
 *
 * - Empty nodes named `perch_hat`, `perch_face`, `perch_neck`: where wardrobe items sit (hat, glasses, collar).
 * - Materials whose name starts with `glow`: emissive parts (a reindeer's nose, a lantern) that glow brighter, with a
 *   soft halo, at night or when the system is in dark mode.
 *
 * Pure: no three.js, so the rules are unit-tested (tests/gltf-extras.test.ts).
 */

/** Wardrobe slot → node name in the model. */
export const WEAR_SPOT_NODES = { head: 'perch_hat', face: 'perch_face', neck: 'perch_neck' } as const;

export function isGlowMaterialName(name: string | undefined | null): boolean {
  return typeof name === 'string' && /^glow(?:[_\-\s.]|$)/i.test(name);
}

/** Evening and night, local time: 19:00 to 06:59. */
export function isNightHour(hour: number): boolean {
  return hour >= 19 || hour < 7;
}

/** How much brighter glow materials are than in the model: 1 by day in light mode, more at night or in dark mode. */
export const GLOW_BOOST_NIGHT = 2.4;

export function glowBoost(darkTheme: boolean | undefined, hour: number): number {
  return darkTheme === true || isNightHour(hour) ? GLOW_BOOST_NIGHT : 1;
}

/**
 * Accessory scale for a wear spot: cancels every scale between the rig's root and the spot's parent (the model's
 * normalisation to one unit tall, and any scale in the model), so items are the size they are on a built-in pet. The
 * spot node's own scale still applies on top, which is how a model makes a hat smaller or bigger.
 * `parentScales`: the uniform scale of each ancestor from the spot's parent up to (not including) the rig root.
 */
export function wearSpotScale(parentScales: readonly number[]): number {
  let k = 1;
  for (const s of parentScales) if (Number.isFinite(s) && s > 0) k *= s;
  const inv = 1 / k;
  return Number.isFinite(inv) ? Math.min(1e4, Math.max(1e-4, inv)) : 1;
}
