/**
 * Distance-driven gait phase (no foot sliding). The renderer advances the
 * phase by the distance the pet actually travelled divided by its stride, so a
 * stopped pet never cycles its legs and a fast pet steps faster. Pure.
 */
export const TAU = Math.PI * 2;

/** Stride length (px per full gait cycle) as a fraction of the pet's on-screen height, per rig. */
export const STRIDE_FRACTION: Record<string, number> = {
  cat: 0.5, // = the paw's ground travel over one cycle at the rig's walk swing (no sliding, two steps a second)
  dog: 0.5,
  retriever: 0.5,
  doodle: 0.5,
  duck: 0.55, // short waddle
  penguin: 0.45,
  frog: 0.38, // one hop per cycle: ~0.85 s per hop at walk speed (1.3 played a hop in ~2.8 s, slow motion)
  dragon: 0.38, // one bound per cycle, ~0.85 s at walk speed
  slime: 1.0,
  bunny: 0.34, // one hop per cycle, a little quicker than the frog's (~0.75 s at walk speed)
  hamster: 0.5, // scurry: two tiny leg cycles per stride
  guineapig: 0.36, // a trot on tiny legs: short strides, quick steps
  kangaroo: 0.42, // one two-footed bound per cycle: a longer bound than the bunny's (~0.8 s at walk speed)
  lyrebird: 0.5, // two long-legged steps per cycle, the head bobbing on each
  cockatoo: 0.5, // a short-legged parrot waddle, rolling from foot to foot
};

export function strideFor(rigId: string, heightPx: number): number {
  const frac = STRIDE_FRACTION[rigId] ?? 0.8;
  return Math.max(8, heightPx * frac);
}

/** gait + 2π·|dx|/stride. Non-finite or zero dx leaves the phase alone. */
export function advanceGait(gait: number, dxPx: number, stridePx: number): number {
  if (!Number.isFinite(dxPx) || !Number.isFinite(stridePx) || stridePx <= 0) return gait;
  return gait + (TAU * Math.abs(dxPx)) / stridePx;
}

/** 0..1 within the current cycle. */
export function gaitCycle(gait: number): number {
  const c = (gait / TAU) % 1;
  return c < 0 ? c + 1 : c;
}

/** The most the drawn phase may advance in one rendered frame: a quarter cycle, so legs never alias into a freeze. */
export const MAX_GAIT_STEP = Math.PI / 2;

/**
 * The phase to draw this frame: walks from `shown` towards `target` (the distance-driven phase), at most
 * MAX_GAIT_STEP per frame. A backlog of whole cycles (a stalled renderer, sparse snapshots) is dropped first, so
 * the legs catch up within a few frames and never spin. Never goes backwards.
 */
export function stepGaitShown(shown: number, target: number, maxStep = MAX_GAIT_STEP): number {
  if (!Number.isFinite(shown)) return Number.isFinite(target) ? target : 0;
  if (!Number.isFinite(target) || target <= shown) return shown;
  let s = shown;
  const behind = target - s;
  if (behind > TAU) s += Math.floor(behind / TAU) * TAU;
  return Math.min(target, s + maxStep);
}

/**
 * One leg of a walking quadruped / biped at phase `gait + offset`.
 * swing: -1..1 around the hip (multiply by the rig's amplitude; negative = foot forward for a leg hanging down -Y
 * and rotating about X). lift: 0..1, non-zero only while the foot travels forward, so each paw visibly leaves the
 * ground and plants again instead of sweeping like a pendulum.
 */
export function legSwing(gait: number, offset = 0): { swing: number; lift: number } {
  const th = gait + offset;
  return { swing: Math.sin(th), lift: Math.max(0, -Math.cos(th)) };
}
