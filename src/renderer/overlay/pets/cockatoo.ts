import type { PetPalette } from '../../../shared/pet-palette.js';
/**
 * Cockatoo rig (Sunny): a sulphur-crested cockatoo. A white egg of a body held fairly upright, a round head, a short,
 * deep, hooked dark beak with a hinged lower mandible (it talks), a pale bare eye-ring, short dark legs and zygodactyl
 * feet (two toes forward, two back), broad white wings with a sulphur-yellow wash underneath, a short square tail with
 * a yellow underside, and the crest: seven long, narrow, recurved yellow feathers. See
 * research/cockatoo-behaviour.md (in the bot's research folder) and design/species/cockatoo.json.
 *
 * The crest is its main expression, one number `crest` (0 = flat back along the crown, only a yellow streak showing;
 * 1 = fanned right up and forward, the tips curling over). Its feathers are flat ribbons rewritten only when the
 * crest's shape changes (as the lyrebird's tail is), so a resting bird costs no more than any other pet.
 *
 * Moods: flat when calm, eating, asleep; half when curious, listening, hovered; full when happy, dancing, talking,
 * startled, landing, squawking. It sweeps up fast and settles slowly.
 *
 * Anim map: fly = strong flaps with short glides, a double flap now and then; hang = upside down from the top of the
 * screen (the controller flies it up there, src/shared/cockatoo/hang.ts), swinging, a flap, crest up; dance = head-bobs
 * on a steady beat with moves that change every two bars (bobs, foot lifts, side sweeps, headbanging, a body roll, a
 * raised-foot vogue), after Snowball (Patel et al. 2009, Keehn et al. 2019); reach = talking (beak working, head
 * bobbing, crest up); peck / chomp / gulp = holds the food up in its LEFT foot and nibbles (all wild sulphur-crested
 * cockatoos in Brown & Magat's sample were left-footed); groom = preens under a wing; puff = a full crest-up display
 * with wings half out and a squawk; offended = crest up, leans back, a hiss; flap = wings beat in place; listen /
 * stare = head cocked, crest half; sleep = one foot tucked, head turned back, crest flat. Hovering the cursor over its
 * head (pose.glance close to 0) bows the head for a scratch, crest up; being rubbed (pose.pet) keeps it there.
 * Micros: blink, glance (a head tilt), feather (a fluff), tailTwitch (a tail wag), earFlick (a crest flick).
 */
import { gaitCycle } from '../../../shared/gait.js';
import * as THREE from 'three';
import type { PetPose, PetRig, RigDefinition } from './types.js';
import { aliasAnim, approach, bump, capsule, cone, cylinder, disposeGroup, Eyes, lerp, mat, MicroTwitch, overshoot, phase, smooth, sphere, SquashSpring, squishScale, torus } from './rig-utils.js';

interface Preset {
  id: string;
  name: string;
  /** body and wings */
  body: number;
  /** wing coverts, a touch warmer or greyer than the body */
  accent: number;
  /** breast */
  belly: number;
  /** the crest and the underwing / undertail wash */
  extra: number;
}

const COLORS: readonly Preset[] = [
  // sulphur-crested: white, the crest sulphur-yellow, a pale lemon wash under the wings and tail (BirdLife Australia)
  { id: 'sulphur', name: 'Sulphur-crested', body: 0xfdfdfb, accent: 0xf1f1ec, belly: 0xffffff, extra: 0xf5cf1f },
  // a pinker bird with a red-and-yellow crest, after the Major Mitchell's (pink) cockatoo
  { id: 'majormitchell', name: 'Pink cockatoo', body: 0xf4dfe0, accent: 0xead0d2, belly: 0xf6c9c9, extra: 0xe8643c },
  // a galah-ish rose-and-grey, crest pale pink
  { id: 'galah', name: 'Galah', body: 0xa9abb1, accent: 0x9c9ea5, belly: 0xe28aa0, extra: 0xf3c2cf },
  // a dusky little corella cast: white with a faint peach face and a short pale crest
  { id: 'corella', name: 'Corella', body: 0xf3f1ea, accent: 0xe6e3da, belly: 0xf7f4ee, extra: 0xf1c7b8 },
];

const OWN_FOOD_ANIMS = ['chomp', 'gulp'] as const;
/** hip height: the body pivot and the top of the legs (short parrot legs) */
const HIP_Y = 0.2;
/** how much the plumage glows in its own colour (white reads white under the stage light) */
const PLUMAGE_GLOW = 0.28;
/** crest feathers and segments per feather */
const CREST_N = 7;
const SEG = 10;
/** dance tempo, beats per second (~116 bpm, the middle of Snowball's tested range) */
export const DANCE_BPS = 116 / 60;
/** the dance moves, two bars (8 beats) each */
export const DANCE_MOVES = ['bob', 'footLift', 'sideSweep', 'headbang', 'bodyRoll', 'vogue'] as const;
export type DanceMove = (typeof DANCE_MOVES)[number];

/** Which move the dance is on at `t` seconds: changes every two bars, never the same move twice running. */
export function danceMove(t: number, seed = 0): DanceMove {
  const block = Math.floor((t * DANCE_BPS) / 8);
  if (block === 0) return 'bob';
  // a small hash, so the order is varied (Keehn et al. 2019: no segment repeated across trials) but deterministic
  let prev: number = 0;
  for (let b = 1; b <= block; b++) {
    let h = Math.imul((b + 1) ^ (seed * 2654435761), 2246822519) >>> 0;
    h = (h ^ (h >>> 13)) >>> 0;
    let m = h % DANCE_MOVES.length;
    if (m === prev) m = (m + 1 + (h >>> 8) % (DANCE_MOVES.length - 1)) % DANCE_MOVES.length;
    prev = m;
  }
  return DANCE_MOVES[prev]!;
}

/**
 * Head items that leave the crest free: a bow or clip at one side, and the ring of a crown, tiara or flower crown (the
 * crest rises out of the middle). Every other head item covers the crown (the floating halo too: a raised crest went
 * straight through it): under it the crest folds flat and tucks in under the brim, whatever the mood, and rises again
 * once the hat comes off.
 */
export const CREST_FREE_HATS: ReadonlySet<string> = new Set(['bow', 'golden-bow', 'gum-leaf', 'flower-crown', 'tiny-crown', 'opal-tiara']);

/** Hover-scratch: how close the cursor's glance must be (0 = right on the head) for it to bow its head. */
export const SCRATCH_GLANCE = 0.38;

interface Feather {
  mesh: THREE.Mesh;
  pos: THREE.BufferAttribute;
  /** -1..1 across the fan */
  f: number;
  len: number;
  width: number;
}

function ribbon(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array((SEG + 1) * 2 * 3), 3));
  const idx: number[] = [];
  for (let i = 0; i < SEG; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  g.setIndex(idx);
  return g;
}

/**
 * Write one crest feather for a crest amount `k` (0 flat, 1 full fan). Crest space: the base on the crown at the
 * origin, +y up, +z forward (the beak side), -z back. Flat: the feather lies back along the crown with only the tip
 * lifting a little. Raised: it stands up and leans forward, the tip recurving forward (the sulphur-crested's curl), and
 * the seven feathers fan sideways.
 */
export function shapeFeather(s: Feather, k: number, flick = 0): void {
  const a = s.pos.array as Float32Array;
  // pitch in the bird's mid-plane: from lying back along the crown (≈0) to standing up (π/2) and leaning forward
  const th0 = lerp(0.12, 1.25 + 0.2 * (1 - Math.abs(s.f)), k) + flick * 0.3;
  // the recurve: the tip curls forward (towards the beak) when raised, lifts a little when flat
  const bend = lerp(0.3, 1.35, k);
  // the fan: each feather rolls out sideways about the forward axis, the outer ones furthest (a yellow semicircle
  // seen from the front); flat, they lie close together along the crown
  const roll = s.f * lerp(0.22, 1.05, k);
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  const ds = s.len / SEG;
  let y = 0;
  let z = 0;
  for (let i = 0; i <= SEG; i++) {
    const u = i / SEG;
    const th = th0 + bend * u * u;
    if (i > 0) {
      y += Math.sin(th) * ds;
      z -= Math.cos(th) * ds;
    }
    const hw = s.width * (0.5 + 0.5 * Math.sin(Math.min(1, u * 1.4) * Math.PI * 0.5)) * (u > 0.8 ? 1 - (u - 0.8) * 4.2 : 1);
    // rotate the mid-plane point (0, y, z) about z by the roll; the feather's width lies across, perpendicular to it
    const px = -y * sr;
    const py = y * cr;
    const o = i * 6;
    a[o] = px - hw * cr;
    a[o + 1] = py - hw * sr;
    a[o + 2] = z;
    a[o + 3] = px + hw * cr;
    a[o + 4] = py + hw * sr;
    a[o + 5] = z;
  }
  s.pos.needsUpdate = true;
  s.mesh.geometry.computeVertexNormals();
  s.mesh.geometry.computeBoundingSphere();
}

export function createCockatoo(): PetRig {
  const root = new THREE.Group();
  // `pose` holds everything below the root, so the hang can flip the bird about its middle without touching the root
  const rig = new THREE.Group();
  root.add(rig);
  // white plumage reads grey under the soft stage light: each plumage material glows a little in its own colour
  // (glow), so white stays white and a pink or galah coat stays its colour instead of going pale
  const bodyM = mat(COLORS[0].body, { roughness: 0.8 });
  const accentM = mat(COLORS[0].accent, { roughness: 0.85 });
  const bellyM = mat(COLORS[0].belly, { roughness: 0.85 });
  const glow = () => {
    bodyM.emissive.copy(bodyM.color).multiplyScalar(PLUMAGE_GLOW);
    accentM.emissive.copy(accentM.color).multiplyScalar(PLUMAGE_GLOW * 0.85);
    bellyM.emissive.copy(bellyM.color).multiplyScalar(PLUMAGE_GLOW);
    crestM.emissive.copy(crestM.color).multiplyScalar(PLUMAGE_GLOW);
  };
  const washM = mat(COLORS[0].extra, { roughness: 0.85 });
  const crestM = new THREE.MeshStandardMaterial({ color: COLORS[0].extra, roughness: 0.7, side: THREE.DoubleSide });
  glow();
  const beakM = mat(0x2a2b2e, { roughness: 0.45 });
  const legM = mat(0x55575c, { roughness: 0.7 });
  const ringM = mat(0xf1f4f6, { roughness: 0.6 });
  const tongueM = mat(0x3a3236, { roughness: 0.7 });

  // ---- legs: short; a thigh (rotation.x is the gait probe), a scaly tarsus, zygodactyl feet ----
  const legs: THREE.Group[] = [];
  const shins: THREE.Group[] = [];
  const feet: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const leg = new THREE.Group();
    leg.position.set(s * 0.06, HIP_Y, 0.02);
    // feathered "trousers" hang over the top of the tarsus: a parrot's legs barely show
    const thigh = sphere(0.05, bodyM, 0.95, 1.3, 1.0, 12);
    thigh.position.set(0, -0.025, 0);
    leg.add(thigh);
    const shin = new THREE.Group();
    shin.position.set(0, -0.06, 0.005);
    const tarsus = cylinder(0.017, 0.015, 0.1, legM, 8);
    tarsus.position.set(0, -0.05, 0);
    shin.add(tarsus);
    const foot = new THREE.Group();
    foot.position.set(0, -0.11, 0.0);
    // two toes forward (2 and 3), two back (1 and 4): the parrot grip
    for (const [yaw, len] of [[-0.3, 0.06], [0.3, 0.065], [Math.PI - 0.35, 0.05], [Math.PI + 0.35, 0.045]] as const) {
      const toe = capsule(0.011, len, legM);
      toe.rotation.set(Math.PI / 2, 0, 0);
      const pivot = new THREE.Group();
      pivot.rotation.y = yaw;
      toe.position.set(0, 0, len / 2);
      pivot.add(toe);
      foot.add(pivot);
    }
    shin.add(foot);
    leg.add(shin);
    rig.add(leg);
    legs.push(leg);
    shins.push(shin);
    feet.push(foot);
  }
  // the food the left foot holds up (a nut), shown only while eating
  const nut = sphere(0.032, mat(0x9a6a3a, { roughness: 0.8 }), 1, 0.85, 1.1, 10);
  nut.position.set(0, -0.06, 0.05);
  nut.visible = false;
  feet[0]!.add(nut);

  // ---- body: pivots at the hips; an upright egg, the breast in front ----
  const body = new THREE.Group();
  body.position.set(0, HIP_Y, 0);
  const torso = sphere(0.16, bodyM, 0.95, 1.12, 1.0);
  torso.position.set(0, 0.14, -0.01);
  const breast = sphere(0.125, bellyM, 0.95, 1.0, 0.75);
  breast.position.set(0, 0.12, 0.07);
  body.add(torso, breast);

  // wings: broad, folded on the flanks, hinged at the shoulder; a yellow wash on the underside
  const wings: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const w = new THREE.Group();
    w.position.set(s * 0.13, 0.24, 0.0);
    const blade = sphere(0.15, accentM, 0.22, 0.62, 1.15, 14);
    blade.position.set(s * 0.012, -0.08, -0.06);
    blade.rotation.x = -0.45;
    const under = sphere(0.13, washM, 0.12, 0.5, 0.95, 12);
    under.position.set(-s * 0.012, -0.08, -0.06);
    under.rotation.x = -0.45;
    w.add(blade, under);
    body.add(w);
    wings.push(w);
  }

  // the tail: short and square, white above, the yellow wash underneath
  const tail = new THREE.Group();
  tail.position.set(0, 0.03, -0.13);
  const tailTop = sphere(0.09, bodyM, 0.8, 0.18, 1.3, 12);
  tailTop.position.set(0, 0, -0.09);
  const tailUnder = sphere(0.08, washM, 0.7, 0.12, 1.15, 10);
  tailUnder.position.set(0, -0.015, -0.08);
  tail.add(tailTop, tailUnder);
  tail.rotation.x = 0.65;
  body.add(tail);

  // ---- neck + head ----
  const neck = new THREE.Group();
  neck.position.set(0, 0.29, 0.03);
  const neckM = sphere(0.112, bodyM, 1, 0.95, 1.0, 14);
  neckM.position.set(0, 0.0, -0.005);
  neck.add(neckM);
  body.add(neck);

  const head = new THREE.Group();
  head.position.set(0, 0.085, 0.02);
  const skull = sphere(0.115, bodyM, 1, 0.98, 1.02);
  // the cheeks fluff out over the beak when it is scratched or annoyed
  const cheeks: THREE.Mesh[] = [];
  for (const s of [-1, 1]) {
    const c = sphere(0.055, bodyM, 0.8, 0.9, 0.9, 10);
    c.position.set(s * 0.06, -0.04, 0.06);
    head.add(c);
    cheeks.push(c);
  }
  // the beak: a deep hooked upper mandible (a squashed sphere and a down-curved tip), a hinged lower one
  const beakTop = new THREE.Group();
  beakTop.position.set(0, -0.015, 0.1);
  const culmen = sphere(0.038, beakM, 0.8, 0.95, 0.95, 12);
  culmen.position.set(0, 0.002, 0.004);
  const hook = cone(0.02, 0.055, beakM, 10);
  hook.position.set(0, -0.032, 0.03);
  hook.rotation.x = Math.PI * 0.82;
  beakTop.add(culmen, hook);
  const jaw = new THREE.Group();
  jaw.position.set(0, -0.04, 0.085);
  const beakLow = sphere(0.034, beakM, 0.9, 0.6, 0.85, 10);
  beakLow.position.set(0, -0.005, 0.02);
  const tongue = sphere(0.016, tongueM, 1, 0.6, 1.1, 8);
  tongue.position.set(0, 0.008, 0.02);
  jaw.add(beakLow, tongue);
  head.add(skull, beakTop, jaw);
  // eyes and the pale bare eye-ring
  const eyes = new Eyes({ spacing: 0.062, radius: 0.026, pupil: 0.021, y: 0.022, z: 0.085, whiteColor: 0x2a2220, color: 0x0e0c0c });
  head.add(eyes.group);
  for (const s of [-1, 1]) {
    const ring = torus(0.03, 0.009, ringM);
    ring.position.set(s * 0.062, 0.022, 0.09);
    ring.rotation.y = s * 0.45;
    head.add(ring);
  }
  const mouthAnchor = new THREE.Object3D();
  mouthAnchor.position.set(0, -0.04, 0.16);
  head.add(mouthAnchor);

  // the crest: seven recurved feathers rooted along the crown, longest in the middle
  const crestG = new THREE.Group();
  crestG.position.set(0, 0.095, 0.03);
  crestG.name = 'crest';
  const feathers: Feather[] = [];
  for (let i = 0; i < CREST_N; i++) {
    const f = -1 + (2 * i) / (CREST_N - 1);
    const g = ribbon();
    const mesh = new THREE.Mesh(g, crestM);
    crestG.add(mesh);
    feathers.push({ mesh, pos: g.getAttribute('position') as THREE.BufferAttribute, f, len: 0.15 + 0.08 * (1 - f * f), width: 0.022 });
  }
  head.add(crestG);
  neck.add(head);
  rig.add(body);

  // ---- state ----
  let yaw = 0;
  let bob = 0;
  let sitK = 0;
  let sleepK = 0;
  let crest = 0.1;
  // under a covering hat: 1 = the crest folded and tucked under the brim
  let covered = false;
  let tuck = 0;
  let flyK = 0;
  let hangK = 0;
  let scratchK = 0;
  let hoverK = 0;
  let eatK = 0;
  let faintRoll = 0;
  let jawOpen = 0;
  let prevT = 0;
  let prevAnim = '';
  let danceSeed = 0;
  const shaped = { crest: -1, flick: -1 };
  const tw = new MicroTwitch();
  const spring = new SquashSpring();

  function setColor(id: string) {
    const c = COLORS.find((x) => x.id === id) ?? COLORS[0];
    bodyM.color.setHex(c.body);
    accentM.color.setHex(c.accent);
    bellyM.color.setHex(c.belly);
    washM.color.setHex(c.extra);
    crestM.color.setHex(c.extra);
    glow();
  }

  /** A custom colour (src/shared/pet-palette.ts derivePalette): the beak and feet keep the species' dark grey. */
  function applyPalette(p: PetPalette) {
    bodyM.color.set(p.base);
    accentM.color.set(p.dark);
    bellyM.color.set(p.belly);
    washM.color.set(p.markings);
    crestM.color.set(p.markings);
    glow();
    beakM.color.set(p.beak ?? '#2a2b2e');
    legM.color.set(p.feet ?? '#55575c');
    eyes.setColors(p.eye);
  }

  /** Folded under a hat the crest also shortens and drops a little, so not even its tips show past the brim. */
  function tuckCrest() {
    crestG.scale.setScalar(1 - 0.65 * tuck);
    crestG.position.y = 0.095 - 0.025 * tuck;
  }

  /** Dressing is instant: a covering hat folds the crest at once (no frame of crest through the hat). */
  function setHeadwear(id: string | null) {
    covered = !!id && !CREST_FREE_HATS.has(id);
    if (covered) {
      crest = 0;
      tuck = 1;
    }
    tuckCrest();
    writeCrest(0);
  }

  function writeCrest(flick: number) {
    if (Math.abs(crest - shaped.crest) < 0.002 && Math.abs(flick - shaped.flick) < 0.01) return;
    shaped.crest = crest;
    shaped.flick = flick;
    for (const f of feathers) shapeFeather(f, crest, flick);
  }

  function update(p: PetPose, dt: number) {
    const time = p.time * p.tempo;
    const t = p.t * p.tempo;
    const anim = aliasAnim(p.anim, OWN_FOOD_ANIMS);
    if (anim !== prevAnim) {
      prevT = 0;
      if (anim === 'dance') danceSeed = Math.floor(p.time * 7) & 0xff;
    }
    tw.fire(p.micro, time);
    if (p.micro.includes('blink')) eyes.blink(0.12);
    spring.step(dt);

    const moving = anim === 'walk' || anim === 'run';
    const running = anim === 'run';
    const flying = anim === 'fly' || anim === 'tumble' || anim === 'fall' || anim === 'drag';
    const flapping = anim === 'flap';
    const hanging = anim === 'hang';
    const dancing = anim === 'dance';
    const talking = anim === 'reach';
    const display = anim === 'puff';
    const sleeping = anim === 'sleep';
    const eating = anim === 'peck' || anim === 'chomp' || anim === 'gulp';
    const grooming = anim === 'groom';
    const alarm = anim === 'offended';
    const curious = anim === 'listen' || anim === 'stare' || anim === 'think' || anim === 'sniff';
    const lounge = anim === 'melt' || anim === 'coma';
    const sq = p.squish;
    // hover-scratch: the cursor resting right over its head (a glance near zero), or being rubbed
    const near = !!p.glance && Math.hypot(p.glance.x, p.glance.y) < SCRATCH_GLANCE && !moving && !flying && !hanging && !sleeping && !dancing;
    hoverK = approach(hoverK, near ? 1 : 0, near ? 2.5 : 4, dt);
    const scratchTarget = Math.max(p.pet, hoverK > 0.35 ? hoverK : 0);
    scratchK = approach(scratchK, scratchTarget, 6, dt);

    // --- posture blends ---
    const sitTarget = anim === 'sit' || anim === 'loaf' || anim === 'breathe' || lounge || sleeping ? 1 : 0;
    sitK = approach(sitK, sitTarget, 6, dt);
    sleepK = approach(sleepK, sleeping ? 1 : 0, 4, dt);
    flyK = approach(flyK, flying || flapping ? 1 : 0, 10, dt);
    hangK = approach(hangK, hanging ? 1 : 0, 5, dt);
    eatK = approach(eatK, eating ? 1 : 0, 6, dt);
    nut.visible = eatK > 0.5;
    const faintTarget = anim === 'faint' ? (t < 0.35 ? 0 : (Math.PI / 2) * overshoot((t - 0.35) / 0.45, 0.12)) : 0;
    faintRoll = approach(faintRoll, faintTarget, 12, dt);

    // --- the crest: the mood dial ---
    let crestTarget = 0.25; // at rest the crest lies back but a yellow streak still shows
    if (sleeping || eating || lounge || anim === 'loaf') crestTarget = 0;
    else if (curious || grooming || anim === 'wave') crestTarget = 0.5;
    if (anim === 'happy' || dancing || talking || display || alarm || hanging || anim === 'tumble' || anim === 'drag' || anim === 'fall' || anim === 'dizzy') crestTarget = 1;
    if (dancing) crestTarget = 0.75 + 0.25 * Math.max(0, Math.sin(time * DANCE_BPS * Math.PI * 2)); // pumps on the beat
    if (anim === 'fly') crestTarget = 0.05; // sleeked back in flight
    if (sq > 0.2) crestTarget = Math.max(crestTarget, 0.8);
    crestTarget = Math.max(crestTarget, 0.55 * hoverK, scratchK);
    if (covered) crestTarget = 0; // a hat on: the crest stays folded under it whatever the mood
    // up fast, down slowly
    crest = approach(crest, crestTarget, crestTarget > crest ? 14 : covered ? 14 : 2.5, dt);
    tuck = approach(tuck, covered ? 1 : 0, 10, dt);
    tuckCrest();
    const flick = tw.k('earFlick', 0.35) * (1 - tuck);
    writeCrest(flick);
    root.userData.crest = crest;
    root.userData.scratch = scratchK;
    root.userData.hang = hangK;
    // still easing towards a hover or scratch pose: the overlay keeps drawing until it settles (at rest it draws only on
    // keyframes, which would freeze the bow half-way)
    root.userData.tuck = tuck;
    root.userData.settling = Math.abs(crest - crestTarget) > 0.02 || Math.abs(tuck - (covered ? 1 : 0)) > 0.02 || Math.abs(scratchK - scratchTarget) > 0.02 || (near ? hoverK < 0.98 : hoverK > 0.02);

    // --- breathing and fluff ---
    const breath = anim === 'breathe' ? p.breath : Math.sin(time * (sleeping ? 1.3 : 2.4));
    const breathAmp = anim === 'breathe' ? 0.06 : sleeping ? 0.03 : 0.012;
    const fluff = 1 + 0.05 * tw.k('feather', 0.4) + 0.05 * sitK + 0.06 * sleepK + 0.04 * scratchK;
    torso.scale.set((0.95 + breathAmp * breath) * fluff, (1.12 + breathAmp * 0.6 * breath) * fluff, 1.0 * fluff);
    const cheekPuff = 1 + 0.35 * scratchK + (alarm ? 0.3 : 0);
    for (const c of cheeks) c.scale.set(0.8 * cheekPuff, 0.9 * cheekPuff, 0.9 * cheekPuff);

    // --- steps: the parrot waddle, the dance ---
    let targetY = 0;
    let rollBody = 0;
    let headBob = 0;
    let headSweep = 0;
    const ph = moving ? gaitCycle(p.gait) : 0;
    let legSwing = [0, 0];
    let lift = [0, 0];
    if (moving) {
      const a = ph * Math.PI * 2;
      const amp = running ? 0.6 : 0.4;
      legSwing = [Math.sin(a) * amp, Math.sin(a + Math.PI) * amp];
      lift = [Math.max(0, Math.cos(a)) * 0.5, Math.max(0, Math.cos(a + Math.PI)) * 0.5];
      targetY = Math.abs(Math.sin(a)) * (running ? 0.02 : 0.01);
      rollBody = Math.sin(a) * 0.12; // a parrot rolls from foot to foot
    }
    // the dance: bobs on the beat, the move changing every two bars
    let move: DanceMove | null = null;
    if (dancing) {
      move = danceMove(t, danceSeed);
      const beat = t * DANCE_BPS;
      const onBeat = Math.max(0, Math.sin(beat * Math.PI * 2));
      headBob = -0.05 * onBeat;
      if (move === 'headbang') headBob = -0.09 * Math.pow(onBeat, 0.6);
      if (move === 'footLift') {
        const which = Math.floor(beat) % 2;
        lift[which] = 0.9 * onBeat;
        legSwing[which] = -0.5 * onBeat;
        rollBody = (which === 0 ? -1 : 1) * 0.12 * onBeat;
      }
      if (move === 'sideSweep') headSweep = Math.sin(beat * Math.PI) * 0.55;
      if (move === 'bodyRoll') rollBody = Math.sin(beat * Math.PI) * 0.2;
      if (move === 'vogue') {
        lift[1] = 1.1;
        legSwing[1] = -0.7;
        headSweep = 0.35 * Math.sign(Math.sin(beat * Math.PI * 0.5));
      }
      targetY = 0.012 * onBeat;
      if (crossed(beat, prevT * DANCE_BPS, 0, 1)) spring.impulse(0.03);
    }
    // talking: little head bobs with the words
    if (talking) headBob = -0.02 * Math.max(0, Math.sin(time * 9));
    if (anim === 'happy') targetY = Math.abs(Math.sin(t * 8)) * 0.05 * Math.max(0, 1 - t / 0.8);
    // flap in place: a hop with beating wings
    const fp = t % 2;
    if (flapping) {
      targetY = fp > 0.2 && fp < 0.75 ? Math.sin(((fp - 0.2) / 0.55) * Math.PI) * 0.08 : 0;
      if (crossed(t, prevT, 0.75, 2)) spring.impulse(0.12);
    }
    if (anim === 'fly') targetY = 0.04 + Math.sin(time * 3) * 0.015;
    bob = approach(bob, targetY, 30, dt);

    // --- body pitch (+ = tips forward) ---
    let pitch = 0.02 + 0.25 * scratchK + 0.1 * eatK;
    if (moving) pitch += running ? 0.25 : 0.1;
    if (anim === 'fly') pitch = 1.05; // flat out in flight
    if (anim === 'bow') pitch += 0.4;
    if (alarm) pitch -= 0.25 * (t < 1 ? 1 : 0.6);
    if (display) pitch -= 0.1;
    if (move === 'bodyRoll') pitch += 0.12 * Math.cos(t * DANCE_BPS * Math.PI);
    pitch -= 0.05 * sitK;
    body.rotation.x = approach(body.rotation.x, pitch, 12, dt);
    body.rotation.z = approach(body.rotation.z, rollBody, 14, dt);
    body.position.y = HIP_Y - 0.08 * sitK - 0.03 * sleepK;

    // --- legs ---
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      let rx = legSwing[i]!;
      let kx = lift[i]!;
      let rz = 0;
      if (anim === 'fly' || anim === 'tumble') {
        // tucked back in flight
        rx = 1.2;
        kx = 0.9;
      }
      if (anim === 'fall' || anim === 'drag') {
        rx = -0.3 + Math.sin(time * 14 + i * Math.PI) * 0.4;
        kx = 0.4;
        rz = s * 0.2;
      }
      // eating: the left foot comes up holding the nut to the beak
      if (i === 0 && eatK > 0.01) {
        rx = lerp(rx, -1.2, eatK);
        kx = lerp(kx, 1.6, eatK);
      }
      if (sleeping && i === 1) {
        rx = lerp(rx, -0.6, sleepK);
        kx = lerp(kx, 2.0, sleepK); // one foot tucked up into the belly feathers
      }
      if (sitK > 0.01) kx = lerp(kx, 0.8, sitK);
      if (faintRoll > 0.3) {
        rx = -0.4;
        kx = 0.5;
        rz = s * 0.2;
      }
      // hanging: both feet straight up over the body, gripping the edge
      if (hangK > 0.01) {
        rx = lerp(rx, 0, hangK);
        kx = lerp(kx, 0, hangK);
      }
      legs[i]!.rotation.x = approach(legs[i]!.rotation.x, rx, 20, dt);
      legs[i]!.rotation.z = approach(legs[i]!.rotation.z, rz, 14, dt);
      legs[i]!.position.y = HIP_Y - 0.06 * sitK;
      shins[i]!.rotation.x = approach(shins[i]!.rotation.x, -kx, 20, dt);
      // the foot stays flat on the floor (or curled round the nut / the edge)
      feet[i]!.rotation.x = eatK > 0.5 && i === 0 ? -1.2 : -(legs[i]!.rotation.x + shins[i]!.rotation.x) * (anim === 'fly' ? 0.2 : 1);
    }

    // --- wings: folded; strong flaps with short glides in flight; flapping while hanging now and then ---
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      let rz = 0;
      let rx = 0;
      let rate = 14;
      if (anim === 'fly' || anim === 'tumble') {
        // a cycle of 1.6 s: ~1 s of strong beats, then a short glide (wings held out), a double flap now and then
        const c = time % 1.6;
        const glide = c > 1.0 && Math.floor(time / 1.6) % 3 !== 2;
        rz = glide ? s * 1.25 : s * (0.65 + Math.sin(time * 17) * 0.85);
        rate = 40;
      }
      if (flapping && fp < 0.95) {
        rz = s * (0.6 + Math.sin(time * 20) * 0.8);
        rate = 40;
      }
      if (anim === 'fall' || anim === 'drag') {
        rz = s * (0.9 + Math.sin(time * 18 + i) * 0.4);
        rate = 30;
      }
      if (hanging) {
        // mostly folded while it swings; a burst of flapping every few seconds
        const hb = t % 3.2;
        rz = hb > 2.2 ? s * (0.7 + Math.sin(time * 18) * 0.7) : s * 0.2;
        rate = 30;
      }
      if (display || (alarm && t < 0.8)) rz = s * 0.55; // wings half out, showing the yellow underneath
      if (anim === 'wave' && i === 1) rz = s * (1.1 + Math.sin(time * 10) * 0.25);
      if (grooming && i === 1) {
        const gk = bump(phase(t % 4, 0.2, 3.2));
        rz = s * 0.7 * gk;
        rx = 0.3 * gk;
      }
      if (anim === 'stretch' && i === 1) {
        rz = s * 1.0 * bump(phase(t % 3, 0.4, 1.4));
        rx = 0.4 * bump(phase(t % 3, 0.4, 1.4));
      }
      if (move === 'vogue' && i === 0) rz = s * 0.5;
      wings[i]!.rotation.z = approach(wings[i]!.rotation.z, rz, rate, dt);
      wings[i]!.rotation.x = approach(wings[i]!.rotation.x, rx, rate, dt);
    }

    // --- neck and head ---
    let headYaw = 0;
    let headPitch = 0;
    let headRoll = 0;
    if (p.glance && !sleeping && !hanging) {
      headYaw += p.glance.x * 0.55;
      headPitch += -p.glance.y * 0.3;
    }
    headRoll += tw.k('glance', 0.3) * 0.4 * p.facing; // a parrot tilts its head to look with one eye
    headPitch -= body.rotation.x * 0.8; // keep the face level while the body tips
    if (curious) headRoll = 0.45;
    if (anim === 'think') headPitch -= 0.15;
    if (anim === 'dizzy') {
      headRoll = Math.sin(time * 6) * 0.35;
      headYaw = Math.cos(time * 4) * 0.35;
    }
    if (eatK > 0.01) headPitch += 0.35 * eatK + Math.sin(time * 11) * 0.06 * eatK; // nibbling from the foot
    if (grooming) {
      // preens under the raised wing
      const gk = smooth(Math.min(1, (t % 4) / 0.4)) * (t % 4 < 3.4 ? 1 : 1 - smooth((t % 4 - 3.4) / 0.5));
      headYaw = lerp(headYaw, 1.4 * p.facing, gk);
      headPitch += 0.6 * gk + Math.sin(time * 14) * 0.05 * gk;
    }
    if (sleeping) {
      headYaw = lerp(headYaw, 2.3, sleepK);
      headPitch += 0.4 * sleepK;
    }
    // the head-scratch: head bowed right down to show the crown and nape, a little rub side to side
    if (scratchK > 0.01) {
      headPitch = lerp(headPitch, 1.0, scratchK);
      headRoll = lerp(headRoll, 0.25 * Math.sin(time * 2.2), scratchK);
      headYaw = lerp(headYaw, 0, scratchK);
    }
    headPitch += headBob * 6;
    headYaw += headSweep;
    if (anim === 'shake') headYaw += Math.sin(t * 18) * 0.4 * Math.max(0, 1 - t / 0.8);
    neck.position.z = approach(neck.position.z, 0.03 - headBob * 0.6, 20, dt);
    neck.rotation.x = approach(neck.rotation.x, 0.25 * scratchK, 10, dt);
    head.rotation.y = approach(head.rotation.y, headYaw, grooming || sleeping ? 6 : 14, dt);
    head.rotation.x = approach(head.rotation.x, headPitch, dancing ? 30 : 12, dt);
    head.rotation.z = approach(head.rotation.z, headRoll, 10, dt);

    // --- the beak: works with the words, squawks, nibbles ---
    let jawTarget = 0;
    if (talking) jawTarget = 0.2 + 0.45 * Math.max(0, Math.sin(time * 11)) * (0.6 + 0.4 * Math.sin(time * 3.1));
    if (display) jawTarget = t < 0.8 ? 0.8 : 0.15;
    if (dancing) jawTarget = 0.1 * Math.max(0, Math.sin(time * DANCE_BPS * Math.PI * 2));
    if (anim === 'yawn') jawTarget = 0.9 * bump(Math.min(1, t / 1.5));
    if (alarm && t < 0.7) jawTarget = 0.6;
    if (eatK > 0.5) jawTarget = 0.25 * Math.max(0, Math.sin(time * 11));
    if (sq > 0.4) jawTarget = 0.4;
    if (anim === 'faint' && t < 0.6) jawTarget = 0.4;
    jawOpen = approach(jawOpen, jawTarget, 25, dt);
    jaw.rotation.x = jawOpen * 0.55;

    // --- tail: a wag (the micro), bobs while talking, fanned in flight ---
    let tailPitch = 0.65 + 0.2 * tw.k('tailTwitch', 0.35) * Math.sin(time * 30);
    if (anim === 'fly') tailPitch = 0.2;
    if (talking) tailPitch += 0.08 * Math.max(0, Math.sin(time * 9));
    tail.rotation.x = approach(tail.rotation.x, tailPitch, 16, dt);
    tail.scale.x = 1 + 0.4 * (anim === 'fly' ? 1 : 0) + 0.3 * (display ? 1 : 0);

    // --- eyes ---
    eyes.blinkEnabled = anim !== 'stare';
    let eyeState: Parameters<Eyes['update']>[2] = 'open';
    if (anim === 'faint' || sleeping) eyeState = 'closed';
    else if (scratchK > 0.4) eyeState = 'half';
    else if (anim === 'happy' || dancing || p.pet > 0.3 || anim === 'breathe') eyeState = 'happy';
    else if (anim === 'drag' || anim === 'fall' || anim === 'stare' || anim === 'tumble' || display) eyeState = 'wide';
    else if (anim === 'dizzy') eyeState = 'dizzy';
    else if (alarm || sq > 0.25 || anim === 'yawn') eyeState = 'squint';
    else if (lounge || anim === 'loaf') eyeState = 'half';
    if (p.asleep) eyeState = 'closed';
    eyes.update(dt, hanging ? null : p.glance, eyeState, time);

    // --- facing: side-on while walking or flying, three-quarter at rest, front-on to dance and to be scratched ---
    let yawTarget = p.facing === 1 ? 1.2 : -1.2;
    if (!moving && anim !== 'fly' && anim !== 'spin' && anim !== 'tailchase') yawTarget *= dancing || scratchK > 0.3 ? 0.15 : talking ? 0.3 : 0.5;
    if (anim === 'spin') yawTarget = yaw + dt * 11;
    if (anim === 'tailchase') yawTarget = yaw + dt * 6;
    if (alarm) yawTarget *= 0.3;
    yaw = anim === 'spin' || anim === 'tailchase' ? yawTarget : approach(yaw, yawTarget, 6, dt);
    root.rotation.y = yaw;

    // --- the hang: upside down from the top edge, feet up, swinging a little ---
    // the rig turns over about a point above the feet so the toes end up at the top of the pet box and a little past it
    // (the flight bounds keep the pet box 24 px below the work area's top; the stage grows the canvas for the overhang)
    const swing = hangK * Math.sin(time * 2.1) * 0.18;
    rig.rotation.z = hangK * Math.PI + swing;
    rig.position.y = hangK * HANG_LIFT;

    // --- whole-body roll: the faint, a dizzy wobble ---
    let roll = 0;
    if (anim === 'dizzy') roll = Math.sin(time * 5) * 0.12;
    if (anim === 'drag') roll = Math.sin(time * 2.5) * 0.08;
    const side = p.facing === 1 ? 1 : -1;
    root.rotation.z = roll + faintRoll * side;
    root.rotation.x = anim === 'fall' ? Math.sin(time * 4) * 0.2 : 0;
    root.position.y = bob;
    const lying = faintRoll / (Math.PI / 2);
    if (lying > 0.01) root.position.y = Math.max(root.position.y, 0.16 * lying);

    // --- squash & stretch + squish ---
    const ss = squishScale(sq, 0.85);
    const sy = ss.sy * spring.sy;
    const sxz = ss.sxz * spring.sxz;
    root.scale.set(sxz, sy, sxz);
    if (p.squishPoint && sq > 0.01) {
      root.rotation.z += -p.squishPoint.x * 0.25 * sq;
      root.rotation.x += p.squishPoint.y * 0.15 * sq;
    }
    prevT = t;
    prevAnim = anim;
  }

  for (const f of feathers) shapeFeather(f, crest, 0);
  shaped.crest = crest;
  shaped.flick = 0;

  return {
    root,
    eyeState: () => eyes.state,
    height: 0.78,
    colors: COLORS.map((c) => ({ id: c.id, name: c.name })),
    setColor,
    applyPalette,
    update,
    mouth: mouthAnchor,
    head,
    setHeadwear,
    legs,
    dispose: () => disposeGroup(root),
  };
}

/**
 * How far the upside-down bird is lifted (rig units). Turned over about its feet the bird would hang below the floor
 * line; lifted by about twice its height it hangs from the top of its own box, with its toes ~the flight bounds' top
 * margin above that (so they touch the top of the work area at the default size).
 */
export const HANG_LIFT = 1.15;

/** Did `t` pass `at` since the last frame (`loop` > 0: once per loop of that length)? */
function crossed(t: number, prevT: number, at: number, loop = 0): boolean {
  return loop > 0 ? Math.floor((t - at) / loop) > Math.floor((prevT - at) / loop) : prevT < at && t >= at;
}

/** The crest amount a rig would settle on for an anim (for tests and the menu's preview). */
export function crestFor(rig: PetRig, anim: string, seconds = 2): number {
  const pose = { anim, facing: 1 as const, t: 0, time: 0, speed: 0, gait: 0, glance: null, squish: 0, squishPoint: null, pet: 0, breath: 0, dizzy: 0, tempo: 1, micro: [] as string[] };
  for (let i = 0; i < seconds * 30; i++) {
    pose.t += 1 / 30;
    pose.time += 1 / 30;
    rig.update(pose, 1 / 30);
  }
  return rig.root.userData.crest as number;
}

export const cockatooRig: RigDefinition = {
  id: 'cockatoo',
  name: 'Sunny the cockatoo',
  species: 'cockatoo',
  personality: 'a loud, cheeky, clever sulphur-crested cockatoo who talks back in a raspy parrot voice, dances to any beat, raises its yellow crest at everything, and bows its head for a scratch',
  defaultColor: 'sulphur',
  create: createCockatoo,
};
