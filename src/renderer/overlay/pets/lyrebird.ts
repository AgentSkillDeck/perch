import type { PetPalette } from '../../../shared/pet-palette.js';
/**
 * Lyrebird rig (Echo): a brown-grey ground bird on long strong legs, a long neck, a small head with a sharp beak and
 * a rufous throat, short round wings, and the famous tail: two broad banded outer feathers (the lyrates), two thin
 * dark medians and twelve filmy silver plumes. See design/species/lyrebird.json.
 *
 * The tail is sixteen flat ribbons whose shape is computed from one number, `fan` (0 = folded and trailing behind
 * like a train, 1 = the full display: thrown up and forward over the head in a silver canopy, the lyrates curving out
 * to the sides like the arms of a lyre). The ribbons' vertices are only rewritten when the tail's shape changes (the
 * fan moving, a quiver, a sway), so a resting bird costs the same as any other pet.
 *
 * Anim map: puff = the tail display (fan up, plumes shimmer, side-steps), dance = a half-raised tail and a step dance,
 * peck = forage (one foot rakes the leaf litter, then pecks), reach = song (head up, beak working, throat pulsing),
 * fly = the flutter-hop climb (strong beats, the wrist folding on each upstroke, legs trailing, tail hanging behind),
 * glide = the way down (wings held spread in a shallow V, primaries fanned, a little banking, tail streaming), fall = a
 * throw (a startled burst of beats, then a glide with a heavy beat now and then; the end of a glide stays a glide),
 * landing from any of them = wings settle in and the tail flicks up once, flap = wings beat in place, groom = preens the tail,
 * stretch = wing and leg stretch, loaf / sit / breathe / think = settled down over the legs, melt / coma = flat and
 * fluffed with the tail spread, sleep = head tucked into the back feathers, offended = an alarm (tail snaps shut,
 * turns away), stare / listen = neck up, head cocked, tumble = wings out, tail streaming.
 * Micros: blink, glance (head snap), tailTwitch (the plumes quiver), feather (a fluff).
 */
import { gaitCycle } from '../../../shared/gait.js';
import * as THREE from 'three';
import type { PetPose, PetRig, RigDefinition } from './types.js';
import {
  aliasAnim,
  approach,
  bump,
  capsule,
  cone,
  cylinder,
  disposeGroup,
  Eyes,
  lerp,
  mat,
  MicroTwitch,
  overshoot,
  phase,
  smooth,
  sphere,
  SquashSpring,
  squishScale,
} from './rig-utils.js';

interface Preset {
  id: string;
  name: string;
  body: number;
  accent: number;
  belly: number;
  extra: number;
  /** the silver underside of the filmy plumes (the veil) */
  plume: number;
}

const COLORS: readonly Preset[] = [
  // superb: dark brownish-grey above, a red-brown cast on the folded wings, light grey below, deep rufous lyrate notches
  // and throat; the filmy plumes are silver underneath (research/lyrebird palette, HANZAB colour names)
  { id: 'superb', name: 'Superb', body: 0x5d5650, accent: 0x7a4b33, belly: 0xa7a39c, extra: 0x9a4421, plume: 0xc8c9c6 },
  { id: 'rufous', name: 'Rufous', body: 0x6b4330, accent: 0x8a4a2a, belly: 0xa5826a, extra: 0xb5531f, plume: 0xc9bcb0 },
  { id: 'mist', name: 'Mountain mist', body: 0x7d7e82, accent: 0x6d5c52, belly: 0xb9b9bc, extra: 0xa2603b, plume: 0xd6d8da },
  { id: 'moonlight', name: 'Moonlight', body: 0xc9c4bc, accent: 0xa49e95, belly: 0xe6e2db, extra: 0xc0703f, plume: 0xf0eeea },
];

const OWN_FOOD_ANIMS = ['chomp', 'coma'] as const;
/** hip height: the body pivot and the top of the legs */
const HIP_Y = 0.36;
/** segments per tail ribbon */
const SEG = 18;
/** tail strand kinds */
type StrandKind = 'lyrate' | 'median' | 'plume';

interface Strand {
  kind: StrandKind;
  mesh: THREE.Mesh;
  pos: THREE.BufferAttribute;
  /** -1..1 place in the fan (the lyrates are the outermost) */
  fan: number;
  side: number;
  len: number;
  width: number;
  /** quiver phase offset */
  ph: number;
}

/** Did `t` pass `at` since the last frame (`loop` > 0: once per loop of that length)? No closure, no allocation. */
function crossed(t: number, prevT: number, at: number, loop = 0): boolean {
  return loop > 0 ? Math.floor((t - at) / loop) > Math.floor((prevT - at) / loop) : prevT < at && t >= at;
}

/** A flat ribbon of SEG segments (two vertices per station); positions are written by shapeStrand. */
function ribbonGeometry(bands: boolean): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const n = (SEG + 1) * 2;
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  const col = new Float32Array(n * 3);
  for (let i = 0; i <= SEG; i++) {
    const u = i / SEG;
    // the lyrates' notched bands: light translucent windows on the dark vane from a third of the way out
    const light = bands && u > 0.3 && Math.floor(u * 14) % 2 === 0 ? 1.0 : bands ? 0.62 : 1;
    for (let s = 0; s < 2; s++) col.set([light, light, light], (i * 2 + s) * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const idx: number[] = [];
  for (let i = 0; i < SEG; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  g.setIndex(idx);
  return g;
}

/** Half width of a ribbon at u (0 base .. 1 tip). */
function taper(kind: StrandKind, u: number): number {
  if (kind === 'lyrate') return 0.35 + 0.65 * Math.sin(Math.min(1, u * 1.15 + 0.05) * Math.PI * 0.5) * (u > 0.9 ? 1 - (u - 0.9) * 6 : 1);
  if (kind === 'median') return 0.6 + 0.4 * (1 - u);
  return 0.5 + 0.5 * Math.sin(u * Math.PI);
}

/**
 * Write one strand's ribbon for a fan amount `k` (0 trailing, 1 full display), a droop (extra downward bend at rest),
 * a quiver amplitude and the time. Tail space: the base at the origin, -z = straight back, +y = up, +z = forward.
 */
export function shapeStrand(s: Strand, k: number, droop: number, quiver: number, time: number, spread = 1): void {
  const a = s.pos.array as Float32Array;
  // pitch of the strand at its base (0 = straight back, π/2 = straight up, more = forward over the head) and how much
  // it bends toward the tip (rest: the train sags to the floor; display: arches forward like a canopy)
  const th0 = lerp(-0.12 - droop, s.kind === 'lyrate' ? 1.15 : 1.25, k);
  const bend = lerp(-0.42, s.kind === 'lyrate' ? 1.0 : 1.3, k);
  // the frontal fan: a roll about the body's long axis; a little sideways spread at rest
  const roll = s.fan * lerp(0.1, 1.15 * spread, k);
  const yawSpread = s.fan * 0.12 * (1 - k);
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  const cyw = Math.cos(yawSpread);
  const syw = Math.sin(yawSpread);
  const ds = s.len / SEG;
  let y = 0;
  let z = 0;
  for (let i = 0; i <= SEG; i++) {
    const u = i / SEG;
    const th = th0 + bend * u * u + (quiver > 0 ? quiver * u * Math.sin(time * 26 + s.ph + u * 7) * 0.09 : 0);
    if (i > 0) {
      y += Math.sin(th) * ds;
      z -= Math.cos(th) * ds;
    }
    // the lyrates bow out to the sides and curl back in at the tips (the lyre's arms)
    const xl = s.kind === 'lyrate' ? s.side * k * spread * (0.2 * Math.sin(Math.PI * u * 0.85) - 0.09 * smooth((u - 0.72) / 0.28)) : 0;
    // roll about z, then the small yaw spread about y
    const px0 = xl * cr - y * sr;
    const py = xl * sr + y * cr;
    const px = px0 * cyw + z * syw;
    const pz = -px0 * syw + z * cyw;
    // the flat side faces sideways at rest (a tall train, seen from the side) and frontwards in the display (a fan)
    const nx = -Math.sin(th) * 0; // the in-plane normal has no x part before the roll
    const ny = Math.cos(th);
    const nz = Math.sin(th);
    const vx0 = lerp(nx * cr - ny * sr, cr, Math.sqrt(k));
    const vy0 = lerp(nx * sr + ny * cr, sr, Math.sqrt(k));
    const vz0 = lerp(nz, 0, Math.sqrt(k));
    const vl = Math.hypot(vx0, vy0, vz0) || 1;
    const hw = (s.width * taper(s.kind, u)) / vl;
    const vx = vx0 * hw;
    const vy = vy0 * hw;
    const vz = vz0 * hw;
    const o = i * 6;
    a[o] = px - vx;
    a[o + 1] = py - vy;
    a[o + 2] = pz - vz;
    a[o + 3] = px + vx;
    a[o + 4] = py + vy;
    a[o + 5] = pz + vz;
  }
  s.pos.needsUpdate = true;
  s.mesh.geometry.computeVertexNormals();
  s.mesh.geometry.computeBoundingSphere();
}

/** One wing: the shoulder (droop), the joint (twist, sweep, beat: Euler 'ZYX'), the hand and its primaries. */
interface Wing {
  s: number;
  shoulder: THREE.Group;
  joint: THREE.Group;
  hand: THREE.Group;
  prims: THREE.Group[];
  /** 0 folded on the flank .. 1 spread out to the side */
  spr: number;
  /** beat angle, radians, + = up */
  flap: number;
  /** wrist fold, 0 open .. 1 tucked back (the upstroke) */
  fold: number;
  /** primaries fanned, 0..1 */
  fan: number;
}

/** Folded: swept back along the flank (a hair outward) and turned on edge, the tip drooping. */
const FOLD_SWEEP = Math.PI / 2 - 0.16;
const SPREAD_SWEEP = 0.18;
/** the glide's lean towards the viewer (the top of the wings shows) */
const BANK = -0.2;

/** Write a wing's angles from its four numbers. */
export function poseWing(w: Wing): void {
  const s = w.s;
  const k = w.spr;
  // folded on edge with the top (the red-brown cast) facing out, not the pale underside
  w.joint.rotation.x = lerp(Math.PI / 2, -0.08, k);
  w.joint.rotation.y = s * (lerp(FOLD_SWEEP, SPREAD_SWEEP, k) + 0.35 * w.fold * k);
  w.joint.rotation.z = s * w.flap;
  w.shoulder.rotation.x = -0.32 * (1 - k);
  w.hand.rotation.y = s * 0.75 * w.fold;
  // folded, the hand tucks under the arm: a short round wing on the flank
  w.hand.scale.setScalar(lerp(0.45, 1, k));
  for (let i = 0; i < w.prims.length; i++) w.prims[i].rotation.y = s * w.fan * (0.05 + 0.24 * i) * (1 - 0.7 * w.fold);
}

/**
 * The beat: a quick downstroke (40 % of the cycle) and a slower upstroke with the wrist folding in. `u` in 0..1;
 * returns -1 (wings down) .. 1 (up) and the wrist fold.
 */
export function wingBeat(u: number): { pos: number; fold: number } {
  const f = u - Math.floor(u);
  if (f < 0.4) return { pos: Math.cos((Math.PI * f) / 0.4), fold: 0 };
  const g = (f - 0.4) / 0.6;
  return { pos: -Math.cos(Math.PI * g), fold: Math.sin(Math.PI * g) };
}

export function createLyrebird(): PetRig {
  const root = new THREE.Group();
  const bodyM = mat(COLORS[0].body, { roughness: 0.9 });
  const accentM = mat(COLORS[0].accent, { roughness: 0.9 });
  const bellyM = mat(COLORS[0].belly, { roughness: 0.95 });
  const throatM = mat(COLORS[0].extra, { roughness: 0.85 });
  const legM = mat(0x4a4430, { roughness: 0.7 }); // dark olive-brown
  const beakM = mat(0x1c1a18, { roughness: 0.5 });
  const mouthM = mat(0x8a4a44, { roughness: 0.8 });
  const lyrateM = new THREE.MeshStandardMaterial({ color: COLORS[0].extra, roughness: 0.75, vertexColors: true, side: THREE.DoubleSide });
  const medianM = new THREE.MeshStandardMaterial({ color: COLORS[0].accent, roughness: 0.8, side: THREE.DoubleSide });
  const plumeM = new THREE.MeshStandardMaterial({ color: COLORS[0].plume, roughness: 0.6, transparent: true, opacity: 0.62, side: THREE.DoubleSide, depthWrite: false });

  // ---- legs: a thigh (rotation.x is the gait probe), a long shank, and a tarsus hinged at the backward "knee" ----
  const legs: THREE.Group[] = [];
  const shins: THREE.Group[] = [];
  const feet: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const leg = new THREE.Group();
    leg.position.set(s * 0.055, HIP_Y, 0.0);
    const thigh = sphere(0.055, bodyM, 0.9, 1.2, 1.1, 12);
    thigh.position.set(0, -0.02, 0.01);
    const shank = cylinder(0.016, 0.013, 0.17, legM, 8);
    shank.position.set(0, -0.09, -0.01);
    shank.rotation.x = 0.12;
    leg.add(thigh, shank);
    const shin = new THREE.Group();
    shin.position.set(0, -0.17, -0.025);
    const tarsus = cylinder(0.013, 0.012, 0.17, legM, 8);
    tarsus.position.set(0, -0.085, 0.012);
    tarsus.rotation.x = -0.14;
    shin.add(tarsus);
    const foot = new THREE.Group();
    foot.position.set(0, -0.165, 0.02);
    // three long forward toes and a hind toe: the big feet it rakes the leaf litter with
    for (const [yaw, len] of [[-0.45, 0.075], [0, 0.09], [0.45, 0.075], [Math.PI, 0.05]] as const) {
      const toe = capsule(0.009, len, legM);
      toe.rotation.set(Math.PI / 2, 0, 0);
      const pivot = new THREE.Group();
      pivot.rotation.y = yaw;
      toe.position.set(0, 0, len / 2);
      pivot.add(toe);
      foot.add(pivot);
    }
    shin.add(foot);
    leg.add(shin);
    root.add(leg);
    legs.push(leg);
    shins.push(shin);
    feet.push(foot);
  }

  // ---- body: pivots at the hips; an oval, chest up, the pale breast in front ----
  const body = new THREE.Group();
  body.position.set(0, HIP_Y, 0);
  const torso = sphere(0.15, bodyM, 0.92, 0.95, 1.38);
  torso.position.set(0, 0.07, -0.03);
  torso.rotation.x = -0.32;
  const breast = sphere(0.115, bellyM, 0.95, 1.05, 0.8);
  breast.position.set(0, 0.075, 0.1);
  body.add(torso, breast);

  // wings: short, broad, round wings (a weak flier's). Each is built spread out to the side (span along x, the
  // surface flat, the leading edge forward) and posed by three angles at the shoulder (see poseWing): folded it is
  // swept back and turned on edge against the flank; spread it reaches out to the side and beats about the body's
  // long axis, so the up and down strokes read from the side. An arm (the secondaries, pale underneath) and a hand
  // hinged at the wrist with three primaries that fan out when it spreads and fold on the upstroke.
  const wings: Wing[] = [];
  for (const s of [-1, 1]) {
    const shoulder = new THREE.Group();
    shoulder.position.set(s * 0.1, 0.135, 0.06);
    const joint = new THREE.Group();
    joint.rotation.order = 'ZYX';
    const arm = sphere(0.1, accentM, 1.3, 0.14, 1.05, 14);
    arm.position.set(s * 0.12, 0, -0.045);
    const under = sphere(0.1, bellyM, 1.15, 0.09, 0.9, 12);
    under.position.set(s * 0.115, -0.01, -0.04);
    const hand = new THREE.Group();
    hand.position.set(s * 0.23, 0, -0.01);
    const prims: THREE.Group[] = [];
    for (let i = 0; i < 3; i++) {
      const pv = new THREE.Group();
      const f = sphere(0.1, i === 1 ? accentM : bodyM, 1.0, 0.1, 0.34, 10);
      f.position.set(s * 0.09, -0.002 * i, -0.015 - 0.03 * i);
      pv.add(f);
      hand.add(pv);
      prims.push(pv);
    }
    joint.add(arm, under, hand);
    shoulder.add(joint);
    body.add(shoulder);
    wings.push({ s, shoulder, joint, hand, prims, spr: 0, flap: 0, fold: 0, fan: 0 });
  }

  // ---- neck + head ----
  const neck = new THREE.Group();
  neck.position.set(0, 0.16, 0.1);
  const neckM = capsule(0.05, 0.14, bodyM);
  neckM.position.set(0, 0.08, 0.02);
  neckM.rotation.x = 0.28;
  const throat = sphere(0.045, throatM, 0.95, 1.35, 0.6, 12);
  throat.position.set(0, 0.09, 0.055);
  throat.rotation.x = 0.28;
  neck.add(neckM, throat);
  body.add(neck);

  const head = new THREE.Group();
  head.position.set(0, 0.2, 0.05);
  const skull = sphere(0.08, bodyM, 0.95, 0.92, 1.1);
  const cheek = sphere(0.05, throatM, 0.9, 0.7, 0.7, 10);
  cheek.position.set(0, -0.04, 0.035);
  // a short sharp beak: the upper half fixed, the lower jaw hinged so it can sing and yawn
  const beakTop = cone(0.017, 0.07, beakM, 8);
  beakTop.rotation.x = Math.PI / 2;
  beakTop.position.set(0, -0.005, 0.1);
  const jaw = new THREE.Group();
  jaw.position.set(0, -0.016, 0.068);
  const beakLow = cone(0.013, 0.055, beakM, 8);
  beakLow.rotation.x = Math.PI / 2;
  beakLow.position.set(0, -0.002, 0.027);
  const mouth = sphere(0.014, mouthM, 1, 0.6, 1.6, 8);
  mouth.position.set(0, 0.004, 0.012);
  jaw.add(beakLow, mouth);
  head.add(skull, cheek, beakTop, jaw);
  const eyes = new Eyes({ spacing: 0.056, radius: 0.032, pupil: 0.024, y: 0.022, z: 0.066, whiteColor: 0xf3ede4 });
  head.add(eyes.group);
  const mouthAnchor = new THREE.Object3D();
  mouthAnchor.position.set(0, -0.01, 0.14);
  head.add(mouthAnchor);
  neck.add(head);

  // ---- the tail: sixteen ribbons from the rump ----
  const tail = new THREE.Group();
  tail.position.set(0, 0.075, -0.2);
  const strands: Strand[] = [];
  const addStrand = (kind: StrandKind, fan: number, side: number, len: number, width: number, m: THREE.Material) => {
    const g = ribbonGeometry(kind === 'lyrate');
    const mesh = new THREE.Mesh(g, m);
    mesh.renderOrder = kind === 'plume' ? 2 : 1;
    tail.add(mesh);
    strands.push({ kind, mesh, pos: g.getAttribute('position') as THREE.BufferAttribute, fan, side, len, width, ph: strands.length * 1.7 });
  };
  for (let i = 0; i < 12; i++) {
    const f = -0.86 + (i / 11) * 1.72;
    addStrand('plume', f, Math.sign(f) || 1, 0.78 + 0.06 * Math.cos(f * 2), 0.024, plumeM);
  }
  addStrand('median', -0.12, -1, 0.86, 0.008, medianM);
  addStrand('median', 0.12, 1, 0.86, 0.008, medianM);
  addStrand('lyrate', -1, -1, 0.9, 0.034, lyrateM);
  addStrand('lyrate', 1, 1, 0.9, 0.034, lyrateM);
  body.add(tail);
  root.add(body);

  // ---- state ----
  let yaw = 0;
  let bob = 0;
  let sitK = 0;
  let sleepK = 0;
  let fan = 0;
  let droop = 0;
  let quiver = 0;
  /** the fan's width while raised: 1 = the full veil, ~0.2 = the C-song mohawk */
  let spread = 1;
  let peckK = 0;
  let tallK = 0;
  let flyK = 0;
  /** seconds since it came down out of the air (the landing: wings settle, a tail flick) */
  let landT = 99;
  /** this `fall` is the last hair of a glide (the flight's end), not a throw: keep the glide pose */
  let fallFromFlight = false;
  let faintRoll = 0;
  let flatK = 0;
  let jawOpen = 0;
  let prevT = 0;
  let prevAnim = '';
  // last tail shape written (fan, droop, quiver, time bucket), so an unchanged tail is not rewritten
  const shaped = { fan: -1, droop: -1, quiver: -1, tb: -1, spread: -1 };
  const tw = new MicroTwitch();
  const spring = new SquashSpring();

  function setColor(id: string) {
    const c = COLORS.find((x) => x.id === id) ?? COLORS[0];
    bodyM.color.setHex(c.body);
    accentM.color.setHex(c.accent);
    bellyM.color.setHex(c.belly);
    throatM.color.setHex(c.extra);
    lyrateM.color.setHex(c.extra);
    medianM.color.setHex(c.accent);
    plumeM.color.setHex(c.plume);
  }

  /** A custom colour (src/shared/pet-palette.ts derivePalette): the beak and legs keep the species grey. */
  function applyPalette(p: PetPalette) {
    bodyM.color.set(p.base);
    accentM.color.set(p.dark);
    bellyM.color.set(p.belly);
    throatM.color.set(p.markings);
    lyrateM.color.set(p.markings);
    medianM.color.set(p.dark);
    plumeM.color.set(p.belly);
    beakM.color.set(p.beak ?? '#1c1a18');
    legM.color.set(p.feet ?? '#4a4430');
    eyes.setColors(p.eye);
  }

  function writeTail(time: number) {
    // quivering plumes move every frame; a still tail is written only when its shape changed
    const tb = quiver > 0.002 ? time : -1;
    if (
      Math.abs(fan - shaped.fan) < 0.0015 && Math.abs(droop - shaped.droop) < 0.0015 && Math.abs(quiver - shaped.quiver) < 0.002 &&
      Math.abs(spread - shaped.spread) < 0.002 && tb === shaped.tb
    )
      return;
    shaped.fan = fan;
    shaped.droop = droop;
    shaped.quiver = quiver;
    shaped.spread = spread;
    shaped.tb = tb;
    for (const s of strands) shapeStrand(s, fan, droop, quiver, time, spread);
  }

  function update(p: PetPose, dt: number) {
    const time = p.time * p.tempo;
    const t = p.t * p.tempo;
    const anim = aliasAnim(p.anim, OWN_FOOD_ANIMS);
    const airborne = anim === 'fly' || anim === 'glide' || anim === 'fall' || anim === 'tumble';
    if (anim !== prevAnim) {
      prevT = 0;
      if (anim === 'fall') fallFromFlight = prevAnim === 'glide' || prevAnim === 'fly';
      const wasAir = prevAnim === 'fly' || prevAnim === 'glide' || prevAnim === 'fall' || prevAnim === 'tumble';
      // down out of the air: a soft squash, the wings settle in, the tail flicks up once (below)
      if (wasAir && !airborne && anim !== 'drag' && prevAnim !== '') {
        landT = 0;
        spring.impulse(0.1);
      }
    }
    landT = Math.min(99, landT + dt);
    tw.fire(p.micro, time);
    if (p.micro.includes('blink')) eyes.blink(0.12);
    spring.step(dt);

    const moving = anim === 'walk' || anim === 'run';
    const running = anim === 'run';
    const display = anim === 'puff';
    const dancing = anim === 'dance';
    const singing = anim === 'reach';
    const sleeping = anim === 'sleep';
    const flying = anim === 'fly' || anim === 'glide' || anim === 'tumble' || anim === 'fall' || anim === 'drag';
    const flapping = anim === 'flap';
    // the flutter-hop climb (beating), the glide down (wings held spread), a throw (a startled burst, then gliding)
    const climbing = anim === 'fly';
    const gliding = anim === 'glide' || (anim === 'fall' && fallFromFlight);
    const thrown = (anim === 'fall' && !fallFromFlight) || anim === 'tumble';
    const burst = thrown && t < 0.8;
    const beat = climbing ? wingBeat(time * 4.2) : burst ? wingBeat(time * 5.5) : flapping ? wingBeat(time * 5) : null;
    const landK = landT < 0.7 ? bump(landT / 0.7) : 0;
    const foraging = anim === 'peck' || anim === 'gulp' || anim === 'chomp';
    const grooming = anim === 'groom';
    const alarm = anim === 'offended';
    const pleased = anim === 'happy' || p.pet > 0.3;
    const lounge = anim === 'melt' || anim === 'coma';
    const sq = p.squish;

    // --- posture blends ---
    const sitTarget = anim === 'sit' || anim === 'loaf' || anim === 'breathe' || anim === 'think' || lounge || sleeping ? 1 : 0;
    sitK = approach(sitK, sitTarget, 7, dt);
    sleepK = approach(sleepK, sleeping ? 1 : 0, 4, dt);
    flatK = approach(flatK, lounge ? 1 : 0, 5, dt);
    peckK = approach(peckK, foraging ? 1 : 0, 6, dt);
    tallK = approach(tallK, singing || anim === 'stare' || anim === 'listen' ? 1 : 0, 8, dt);
    flyK = approach(flyK, flying || flapping ? 1 : 0, 10, dt);
    const faintTarget = anim === 'faint' ? (t < 0.35 ? 0 : (Math.PI / 2) * overshoot((t - 0.35) / 0.45, 0.12)) : 0;
    faintRoll = approach(faintRoll, faintTarget, 12, dt);

    // --- the tail fan: the display throws it up over the head; dancing half; happy flicks; an alarm snaps it shut ---
    // the display's clock (the same as tricks/reactions.ts lyredance): A-song 0-3.4 s (the veil, side-steps), C-song
    // 3.4-5.6 s (the tail narrowed into a mohawk, wing flaps, two-legged bobs), then D-song as the tail folds down
    const songA = display && t < 3.4;
    const songC = display && t >= 3.4 && t < 5.6;
    const songD = display && t >= 5.6;
    let fanTarget = 0;
    if (display) fanTarget = t < 0.5 ? overshoot(t / 0.5, 0.06) : songD ? 0 : 1;
    else if (dancing) fanTarget = 0.5;
    else if (anim === 'happy') fanTarget = 0.22 * bump(Math.min(1, t / 0.6));
    else if (anim === 'faint') fanTarget = t > 0.8 ? 0.35 : 0; // a curtain-call fan as it topples
    else if (sq > 0.2) fanTarget = 0.12 * sq;
    else if (anim === 'wave') fanTarget = 0.2;
    else if (gliding) fanTarget = 0.05; // spread a little as a brake
    if (landK > 0 && !display) fanTarget = Math.max(fanTarget, 0.3 * landK); // the landing flick
    fan = approach(fan, fanTarget, display || dancing ? 4.5 : alarm ? 18 : landK > 0 ? 14 : 6, dt);
    spread = approach(spread, songC ? 0.22 : 1, 6, dt);
    // the train droops to the floor at rest and when settled, lifts level while walking, streams out in flight
    const droopTarget = moving ? (running ? -0.05 : 0.05) : climbing ? 0.08 : flying ? -0.12 : sitK > 0.5 ? 0.1 : 0.16;
    droop = approach(droop, droopTarget + 0.1 * flatK, 6, dt);
    const tailTw = tw.k('tailTwitch', 0.45);
    const quiverTarget = display ? (songD ? 0.3 : t > 0.45 ? 1 : 0.4) : dancing ? 0.45 : grooming ? 0.25 : gliding ? 0.18 : tailTw * 0.6;
    quiver = approach(quiver, quiverTarget, 10, dt);
    if (quiver < 0.003 && quiverTarget === 0) quiver = 0;
    writeTail(time);

    // --- breathing ---
    const breath = anim === 'breathe' ? p.breath : Math.sin(time * (sleeping ? 1.3 : 2.4));
    const breathAmp = anim === 'breathe' ? 0.07 : sleeping ? 0.03 : 0.015;
    const fluff = 1 + 0.05 * tw.k('feather', 0.4) + 0.06 * sitK + 0.05 * sleepK;
    torso.scale.set((0.92 + breathAmp * breath) * fluff, (0.95 + breathAmp * 0.6 * breath) * fluff, 1.38 * fluff);

    // --- steps: walk / run (head bobs with each step), the display's side-steps, the forage rake ---
    let targetY = 0;
    let headBob = 0;
    const ph = moving ? gaitCycle(p.gait) : 0;
    let legSwing = [0, 0];
    let knee = [0, 0];
    if (moving) {
      const a = ph * Math.PI * 2;
      const amp = running ? 0.75 : 0.5;
      legSwing = [Math.sin(a) * amp, Math.sin(a + Math.PI) * amp];
      knee = [Math.max(0, Math.cos(a)) * (running ? 0.9 : 0.7), Math.max(0, Math.cos(a + Math.PI)) * (running ? 0.9 : 0.7)];
      targetY = Math.abs(Math.sin(a)) * (running ? 0.025 : 0.012);
      // the bird head-bob: the head thrusts forward, then holds still while the body catches up (twice a cycle)
      headBob = Math.sin(a * 2) * 0.025;
    }
    const sideStep = songA || dancing ? Math.sin(time * (dancing ? 7 : 5)) : 0;
    if (songA || dancing) {
      legSwing = [0.15 * sideStep, -0.15 * sideStep];
      knee = [Math.max(0, sideStep) * 0.5, Math.max(0, -sideStep) * 0.5];
      targetY = Math.abs(sideStep) * 0.012;
    }
    // forage: one foot rakes back twice (0-1.2 s of a 3 s loop), then three pecks
    const fl = t % 3;
    const rake = foraging ? (fl < 1.2 ? Math.sin((fl / 0.6) * Math.PI * 2) : 0) : 0;
    const pecks = foraging && fl >= 1.3 ? bump(phase(fl, 1.3, 1.5)) * Math.abs(Math.sin((fl - 1.3) * Math.PI * 4)) : 0;
    if (foraging && fl < 1.2) {
      legSwing[1] = -0.55 * Math.max(0, rake) + 0.2;
      knee[1] = 0.6 * Math.max(0, -rake);
    }
    if (foraging && crossed(t, prevT, 0.3, 3)) spring.impulse(0.05);
    if (anim === 'happy') targetY = Math.abs(Math.sin(t * 8)) * 0.05 * Math.max(0, 1 - t / 0.8);
    // flap in place: a crouch, a hop with beating wings, a landing squash
    const fp = t % 2;
    if (flapping) {
      targetY = fp > 0.2 && fp < 0.75 ? Math.sin(((fp - 0.2) / 0.55) * Math.PI) * 0.1 : 0;
      if (crossed(t, prevT, 0.75, 2)) spring.impulse(0.14);
    }
    // the body heaves against the beat (up on the downstroke); a glide rides level
    if (climbing && beat) targetY = 0.03 - beat.pos * 0.015;
    if (gliding) targetY = 0.03;
    // C-song: two-legged bobs, about three a second
    if (songC) targetY = Math.max(0, Math.sin((t - 3.4) * Math.PI * 6)) * 0.035;
    if (songC && crossed(t, prevT, 3.4, 1 / 3)) spring.impulse(0.06);
    bob = approach(bob, targetY, 30, dt);
    root.position.y = bob;

    // --- body pitch (+ = tips forward) and height ---
    let pitch = 0.05 + 0.15 * peckK + (foraging ? 0.12 * pecks : 0) - 0.2 * tallK;
    if (moving) pitch += running ? 0.32 : 0.14;
    if (climbing) pitch = 0.05; // scrambling up: the body fairly upright
    if (gliding || (thrown && !burst)) pitch = 0.2; // planing down, nose a little low
    if (anim === 'bow' || (display && t > 3.4)) pitch += 0.35;
    if (display) pitch += 0.12 * fan; // the bird leans into the display, its body half hidden under the fan
    if (anim === 'stretch') pitch += 0.25;
    pitch -= 0.1 * sitK;
    body.rotation.x = approach(body.rotation.x, pitch, 12, dt);
    body.position.y = HIP_Y - 0.17 * sitK - 0.05 * sleepK - 0.06 * flatK + 0.03 * tallK;

    // --- legs: thigh swing (the gait probe reads rotation.x), the knee bends back, folded away when sitting ---
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      let rx = legSwing[i];
      let kx = knee[i];
      let rz = 0;
      if (climbing) {
        // legs still half down from the spring, trailing as it scrambles up
        rx = -0.5;
        kx = 1.1;
      }
      if (gliding || anim === 'tumble' || (thrown && !burst)) {
        rx = -1.15;
        kx = 1.5;
      }
      if ((anim === 'fall' && burst) || anim === 'drag') {
        rx = -0.3 + Math.sin(time * 14 + i * Math.PI) * 0.4;
        kx = 0.4;
        rz = s * 0.25;
      }
      if (flapping && fp > 0.2 && fp < 0.75) kx = Math.max(kx, 0.8);
      if (anim === 'stretch' && i === 1) {
        rx = -0.9 * bump(phase(t % 3, 0.4, 1.4));
        kx = 0;
      }
      if (sitK > 0.01) {
        rx = lerp(rx, 0.9, sitK);
        kx = lerp(kx, 2.2, sitK);
      }
      if (faintRoll > 0.3) {
        rx = -0.4;
        kx = 0.5;
        rz = s * 0.2;
      }
      legs[i].rotation.x = approach(legs[i].rotation.x, rx, 20, dt);
      legs[i].rotation.z = approach(legs[i].rotation.z, rz, 14, dt);
      legs[i].position.y = HIP_Y - 0.17 * sitK;
      shins[i].rotation.x = approach(shins[i].rotation.x, -kx, 20, dt);
      // the foot stays flat on the floor: undo the thigh and knee
      feet[i].rotation.x = -(legs[i].rotation.x + shins[i].rotation.x) * (climbing || gliding ? 0.3 : 1);
      legs[i].visible = sitK < 0.97;
    }

    // --- wings: folded on the flanks; beating up on the climb and in a startled burst; held spread in a shallow V on
    // the glide (a beat now and then after a throw); a wing lifts to wave, stretches down and back, flaps in the dance ---
    for (let i = 0; i < 2; i++) {
      const w = wings[i];
      let spr = 0;
      let flap = 0;
      let fold = 0;
      let wfan = 0;
      let rate = landT < 0.6 ? 7 : 14;
      if (beat && (climbing || burst || (flapping && fp > 0.1 && fp < 0.95))) {
        spr = 1;
        flap = (burst ? 0.25 : 0.3) + (burst ? 1.0 : 0.85) * beat.pos;
        fold = beat.fold;
        wfan = 1 - 0.5 * beat.fold;
        rate = 45;
      } else if (gliding || (thrown && !burst)) {
        spr = 1;
        // a raised V, so the far wing shows over the back from the side
        flap = 0.62 + 0.05 * Math.sin(time * 2.2 + i);
        fold = 0.06;
        wfan = 1;
        rate = 10;
        // thrown: once it has steadied, a heavy beat every 1.4 s
        if (thrown) {
          const u = ((t - 0.8) % 1.4) / 0.3;
          if (u < 1) {
            const b = wingBeat(u);
            flap = 0.45 + 0.8 * b.pos;
            fold = b.fold;
            rate = 45;
          }
        }
      } else if (anim === 'drag') {
        spr = 0.85;
        flap = 0.35 + 0.5 * Math.sin(time * 14 + i);
        wfan = 0.8;
        rate = 30;
      }
      if (anim === 'wave' && i === 1) {
        spr = 0.75;
        flap = 0.75 + Math.sin(time * 10) * 0.25;
        wfan = 0.6;
      }
      if (anim === 'stretch' && i === 1) {
        const k = bump(phase(t % 3, 0.4, 1.4));
        spr = 0.95 * k;
        flap = -0.45 * k;
        wfan = k;
      }
      if (songA) spr = 0.15 * fan; // wings droop open a little under the veil
      if (songC) {
        spr = 0.5;
        flap = 0.05 + 0.6 * Math.max(0, Math.sin((t - 3.4) * Math.PI * 6)); // both wings flap with the bobs
        wfan = 0.5;
        rate = 30;
      }
      if (alarm && t < 0.5) {
        spr = 0.3;
        flap = 0.25;
      }
      w.spr = approach(w.spr, spr, rate === 45 ? 20 : rate, dt);
      w.flap = approach(w.flap, flap, rate, dt);
      w.fold = approach(w.fold, fold, rate, dt);
      w.fan = approach(w.fan, wfan, rate === 45 ? 20 : rate, dt);
      poseWing(w);
    }

    // --- neck and head ---
    let neckPitch = 0.1 * sitK - 0.3 * tallK + 0.7 * peckK + (foraging ? 0.45 * pecks : 0);
    let headYaw = 0;
    let headPitch = 0;
    let headRoll = 0;
    if (p.glance && !sleeping) {
      headYaw += p.glance.x * 0.5;
      headPitch += -p.glance.y * 0.3;
    }
    const glanceK = tw.k('glance', 0.3);
    headYaw += glanceK * 0.5 * p.facing;
    headPitch -= body.rotation.x * 0.7 + neckPitch * 0.5; // keep the face level while the body tips and the neck reaches
    if (foraging) headPitch += 0.5 * peckK + 0.4 * pecks;
    if (singing) headPitch -= 0.45;
    if (anim === 'stare' || anim === 'listen') headRoll = 0.35;
    if (anim === 'think') {
      headRoll = 0.25;
      headPitch -= 0.15;
    }
    if (anim === 'dizzy') {
      headRoll = Math.sin(time * 6) * 0.35;
      headYaw = Math.cos(time * 4) * 0.35;
    }
    if (grooming) {
      // preens the tail: the head turns right round to the rump, nibbling
      const gk = smooth(Math.min(1, (t % 4) / 0.4)) * (t % 4 < 3.4 ? 1 : 1 - smooth((t % 4 - 3.4) / 0.5));
      headYaw = lerp(headYaw, 2.3 * p.facing, gk);
      headPitch += 0.3 * gk + Math.sin(time * 14) * 0.05 * gk;
      neckPitch += 0.3 * gk;
    }
    if (sleeping) {
      headYaw = lerp(headYaw, 2.4, sleepK);
      headPitch += 0.4 * sleepK;
      neckPitch += 0.4 * sleepK;
    }
    if (display) headPitch += 0.25 * fan + Math.sin(time * 10) * 0.05 * fan; // singing under the canopy
    if (moving) neck.position.z = 0.1 + headBob;
    else neck.position.z = approach(neck.position.z, 0.1, 10, dt);
    if (p.pet > 0.05) headPitch += -0.1 * p.pet;
    if (anim === 'shake') headYaw += Math.sin(t * 18) * 0.4 * Math.max(0, 1 - t / 0.8);
    neck.rotation.x = approach(neck.rotation.x, neckPitch, 12, dt);
    head.rotation.y = approach(head.rotation.y, headYaw, grooming || sleeping ? 6 : 12, dt);
    head.rotation.x = approach(head.rotation.x, headPitch, 12, dt);
    head.rotation.z = approach(head.rotation.z, headRoll, 10, dt);
    neck.scale.y = 1 + 0.12 * tallK;

    // --- the beak: works with the song, opens wide for a yawn, a chip when squeezed or alarmed ---
    let jawTarget = 0;
    if (singing || display || dancing) jawTarget = 0.25 + 0.25 * Math.max(0, Math.sin(time * (display ? 13 : 9)));
    if (anim === 'yawn') jawTarget = 0.9 * bump(Math.min(1, t / 1.5));
    if (alarm && t < 0.6) jawTarget = 0.5;
    if (sq > 0.4) jawTarget = 0.3;
    if (anim === 'faint' && t < 0.6) jawTarget = 0.4;
    jawOpen = approach(jawOpen, jawTarget, 25, dt);
    jaw.rotation.x = jawOpen * 0.6;
    throat.scale.set(1, 1 + (singing ? 0.12 * Math.max(0, Math.sin(time * 9)) : 0), 1);

    // --- tail sway: a little swing with each step, a swish when alarmed ---
    let tailYaw = 0;
    let tailPitch = 0;
    if (moving) tailYaw = Math.sin(ph * Math.PI * 2) * 0.06;
    if (alarm) tailYaw = Math.sin(time * 9) * 0.25 * (t > 0.6 ? 1 : 0);
    if (climbing) tailPitch = 0.3; // trailing down behind as it climbs
    if (gliding) tailPitch = 0.12; // streaming out behind
    // settled (sit, loaf, sleep): the body drops, so the train lifts at the base and lies along the floor behind it
    // instead of sloping down through it
    tailPitch += 0.3 * sitK;
    tail.rotation.y = approach(tail.rotation.y, tailYaw, 10, dt);
    tail.rotation.x = approach(tail.rotation.x, tailPitch, 10, dt);

    // --- eyes ---
    eyes.blinkEnabled = anim !== 'stare';
    let eyeState: Parameters<Eyes['update']>[2] = 'open';
    if (anim === 'faint' || sleeping) eyeState = 'closed';
    else if (pleased || display || dancing || anim === 'breathe') eyeState = 'happy';
    else if (anim === 'drag' || thrown || anim === 'stare') eyeState = 'wide';
    else if (anim === 'dizzy') eyeState = 'dizzy';
    else if (alarm || sq > 0.25 || anim === 'yawn') eyeState = 'squint';
    else if (lounge || anim === 'loaf') eyeState = 'half';
    if (p.asleep) eyeState = 'closed';
    eyes.update(dt, p.glance, eyeState, time);

    // --- facing: side-on while walking or flying, three-quarter at rest (so the tail shows), frontal in the display ---
    let yawTarget = p.facing === 1 ? 1.2 : -1.2;
    if (!moving && anim !== 'fly' && anim !== 'spin' && anim !== 'tailchase') yawTarget *= display ? 0.08 * (1 - 0) : dancing ? 0.2 : 0.5;
    // in the air a little more towards the viewer, so both wings read (the far one over the back)
    if (climbing) yawTarget = p.facing === 1 ? 1.1 : -1.1;
    if (gliding || thrown) yawTarget = p.facing === 1 ? 1.15 : -1.15;
    if (anim === 'spin') yawTarget = yaw + dt * 11;
    if (anim === 'tailchase') yawTarget = yaw + dt * 6;
    if (alarm) yawTarget += Math.PI * 0.7 * (t > 0.6 ? smooth((t - 0.6) / 0.4) : 0) * (p.facing === 1 ? 1 : -1);
    yaw = anim === 'spin' || anim === 'tailchase' ? yawTarget : approach(yaw, yawTarget, 6, dt);
    root.rotation.y = yaw;

    // --- whole-body roll: the faint, a dizzy wobble, dancing ---
    let roll = 0;
    if (dancing) roll = sideStep * 0.08;
    if (display) roll = sideStep * 0.04;
    if (anim === 'dizzy') roll = Math.sin(time * 5) * 0.12;
    if (anim === 'drag') roll = Math.sin(time * 2.5) * 0.08;
    const side = p.facing === 1 ? 1 : -1;
    // a little banking on the glide: a slow lean one way and the other, the near wing dipping
    if (gliding) roll = Math.sin(time * 1.3) * 0.1 + BANK * side;
    root.rotation.z = roll + faintRoll * side;
    root.rotation.x = anim === 'fall' && !fallFromFlight ? Math.sin(time * 4) * 0.2 : 0;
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

  // the first shape of the tail, so a rig that is never updated still has one
  for (const s of strands) shapeStrand(s, 0, 0.16, 0, 0);
  Object.assign(shaped, { fan: 0, droop: 0.16, quiver: 0, tb: -1, spread: 1 });

  return {
    root,
    eyeState: () => eyes.state,
    height: 0.9,
    colors: COLORS.map((c) => ({ id: c.id, name: c.name })),
    setColor,
    applyPalette,
    update,
    mouth: mouthAnchor,
    head,
    legs,
    dispose: () => disposeGroup(root),
  };
}

export const lyrebirdRig: RigDefinition = {
  id: 'lyrebird',
  name: 'Echo the lyrebird',
  species: 'lyrebird',
  personality: 'a vain, theatrical mimic who copies every sound it hears, fans a lyre-shaped tail over its head to show off, and scratches the leaf litter between performances',
  defaultColor: 'superb',
  create: createLyrebird,
};
