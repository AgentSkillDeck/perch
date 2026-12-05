import type { PetPalette } from '../../../shared/pet-palette.js';
/**
 * Kangaroo rig (Banjo): big hind feet, strong haunches, a long counterweight tail, short arms held at the chest, tall
 * ears, and a joey in the pouch. See design/species/kangaroo.json.
 *
 * It never walks: walk / run are two-footed bounds driven by pose.gait (crouch, push, air with the body tipped forward
 * and the tail swung up as a balance, a squash on landing). The joey is six tiny low-poly meshes sharing the mum's
 * materials; it is hidden (nothing drawn) except while it peeks: the pouch check, standing tall, thinking, and after a
 * faint, so a resting kangaroo costs the same as any other pet (the overlay draws nothing at rest).
 *
 * Anim map: hop = big boing (deep crouch, straight-up bound, squash and a second little boing; also the throw landing),
 * reach = stand tall on the tail, knead = shadow-box (little red gloves, soft jabs at the air, a bow),
 * groom = pouch check (the joey peeks out and gets a nuzzle), loaf = rest back on the tail, gulp / chomp = graze,
 * melt / coma = side lounge propped on an elbow, stretch = belly scratch, offended = warning foot thump then turns away,
 * stare = freeze, listen = ears swivel, tumble = tucked ball with the tail wrapped round.
 * Sparring (household/roo-spar.ts; gloves on, three-quarter to the partner): sparGuard = tall on the tail, paws up,
 * sparJab = alternating paw jabs, sparPush = a two-paw shove, sparClinch = paws round the neck and shoulders with the
 * head tipped back, sparKick = lean back onto the tail and swing both hind feet out together, sparWin = both paws up,
 * sparShadow = the 3 s cursor shadow-box (rise, jabs, a push, a weave).
 * Micros: blink, earFlick, sniff (nose), tailTwitch (tail tip taps). Each is a short additive bump.
 */
import { gaitCycle } from '../../../shared/gait.js';
import * as THREE from 'three';
import type { PetPose, PetRig, RigDefinition } from './types.js';
import {
  aliasAnim,
  approach,
  capsule,
  chompDip,
  cylinder,
  disposeGroup,
  Eyes,
  glossy,
  lerp,
  mat,
  MicroTwitch,
  overshoot,
  smooth,
  sphere,
  SquashSpring,
  squishScale,
  torus,
} from './rig-utils.js';

interface Preset {
  id: string;
  name: string;
  body: number;
  accent: number;
  belly: number;
  extra: number;
}

const COLORS: readonly Preset[] = [
  { id: 'red', name: 'Red roo', body: 0xc46a3e, accent: 0x9b4f2c, belly: 0xf1d6b8, extra: 0x3a2a24 },
  { id: 'grey', name: 'Eastern grey', body: 0x9a948e, accent: 0x6f6a65, belly: 0xe6e1da, extra: 0x2f2a28 },
  { id: 'sandy', name: 'Sandy wallaby', body: 0xd9b282, accent: 0xb48a5e, belly: 0xf6e8d2, extra: 0x3d2e26 },
  { id: 'albino', name: 'White roo', body: 0xf4efe8, accent: 0xe2d8cc, belly: 0xfbf8f3, extra: 0xe7a2a6 },
];

const OWN_FOOD_ANIMS = ['chomp', 'coma'] as const;
/** hip height (the body pivot and the top of the legs) */
const HIP_Y = 0.22;
/** tail segment length */
const TAIL_SEG = 0.165;
/** rest bend of the three tail segments (radians about x; negative = down): base slopes down, the tip runs along the floor */
const TAIL_REST = [-0.55, -0.2, 0.25] as const;

/** Did `t` pass `at` since the last frame (`loop` > 0: once per loop of that length)? No closure, no allocation. */
function crossed(t: number, prevT: number, at: number, loop = 0): boolean {
  return loop > 0 ? Math.floor((t - at) / loop) > Math.floor((prevT - at) / loop) : prevT < at && t >= at;
}

export function createKangaroo(): PetRig {
  const root = new THREE.Group();
  const bodyM = mat(COLORS[0].body, { roughness: 0.9 });
  const accentM = mat(COLORS[0].accent, { roughness: 0.9 });
  const bellyM = mat(COLORS[0].belly, { roughness: 0.95 });
  const extraM = mat(COLORS[0].extra, { roughness: 0.5 });
  const earInM = mat(0xe8b2a6, { roughness: 0.8 });
  const pouchM = mat(0x000000, { roughness: 1, transparent: true, opacity: 0.28 });
  const gloveM = glossy(0xd8342c, { clearcoat: 0.6 });
  const cuffM = mat(0xfaf6ee, { roughness: 0.7 });
  const mouthM = mat(0x5a2a26, { roughness: 0.8 });

  // ---- hind legs: thigh + shin per side (the gait probe reads rotation.x), long flat feet on the ground ----
  const legs: THREE.Group[] = [];
  const feet: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const leg = new THREE.Group();
    leg.position.set(s * 0.12, HIP_Y, -0.04);
    const thigh = sphere(0.13, bodyM, 0.8, 1.05, 1.25);
    thigh.position.set(0, -0.01, 0.01);
    const shin = capsule(0.035, 0.1, accentM);
    shin.position.set(0, -0.13, -0.05);
    shin.rotation.x = -0.5;
    leg.add(thigh, shin);
    root.add(leg);
    legs.push(leg);
    const foot = new THREE.Group();
    foot.position.set(s * 0.11, 0.032, -0.09);
    const sole = sphere(0.07, accentM, 0.8, 0.42, 2.9, 12);
    sole.position.z = 0.17; // heel at the group origin, toes forward
    foot.add(sole);
    root.add(foot);
    feet.push(foot);
  }

  // ---- body: pivots at the hips, so a hop tips it forward and standing tall rocks it back ----
  const body = new THREE.Group();
  body.position.set(0, HIP_Y, -0.02);
  const torso = sphere(0.2, bodyM, 1.05, 1.15, 1.05);
  torso.position.set(0, 0.12, 0.02);
  const chest = sphere(0.14, bodyM, 1, 1.15, 0.95);
  chest.position.set(0, 0.32, 0.06);
  const belly = sphere(0.16, bellyM, 0.85, 1.15, 0.5);
  belly.position.set(0, 0.17, 0.165);
  // the pouch: a soft shadowed pocket on the belly with a lip along its top edge
  const pocket = sphere(0.085, pouchM, 1.05, 0.75, 0.35, 14);
  pocket.position.set(0, 0.1, 0.232);
  const lip = torus(0.075, 0.014, bellyM, Math.PI);
  lip.position.set(0, 0.145, 0.235);
  lip.rotation.set(-0.35, 0, Math.PI);
  lip.scale.set(1.1, 0.5, 1);
  body.add(torso, chest, belly, pocket, lip);

  // the joey: head, two ears, two eyes, a nose (low poly, mum's materials); hidden while tucked in
  const joey = new THREE.Group();
  const joeyHead = sphere(0.052, bodyM, 1, 0.95, 1, 10);
  joey.add(joeyHead);
  for (const s of [-1, 1]) {
    const ear = sphere(0.018, bodyM, 0.75, 1.9, 0.5, 8);
    ear.position.set(s * 0.028, 0.055, -0.01);
    ear.rotation.z = -s * 0.25;
    const eye = sphere(0.0105, extraM, 1, 1.1, 0.7, 8);
    eye.position.set(s * 0.021, 0.012, 0.046);
    joey.add(ear, eye);
  }
  const joeyNose = sphere(0.011, extraM, 1.3, 0.9, 0.9, 8);
  joeyNose.position.set(0, -0.008, 0.055);
  joey.add(joeyNose);
  joey.position.set(0, 0.08, 0.225);
  joey.visible = false;
  body.add(joey);

  // ---- arms: short, held at the chest; red gloves pop on for the shadow-box ----
  const arms: THREE.Group[] = [];
  const gloves: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const arm = new THREE.Group();
    arm.position.set(s * 0.09, 0.36, 0.165);
    const upper = capsule(0.03, 0.08, bodyM);
    upper.position.y = -0.055;
    const paw = sphere(0.033, accentM, 1, 0.8, 1.1, 10);
    paw.position.set(0, -0.115, 0.012);
    const glove = new THREE.Group();
    glove.position.copy(paw.position);
    const mitt = sphere(0.05, gloveM, 1, 0.95, 1.1, 12);
    const cuff = cylinder(0.034, 0.034, 0.03, cuffM, 10);
    cuff.position.y = 0.045;
    glove.add(mitt, cuff);
    glove.visible = false;
    arm.add(upper, paw, glove);
    body.add(arm);
    arms.push(arm);
    gloves.push(glove);
  }

  // ---- head ----
  const head = new THREE.Group();
  head.position.set(0, 0.5, 0.08);
  const skull = sphere(0.15, bodyM, 1, 0.95, 1.0);
  // a long, soft deer-like muzzle (not the bunny's round face) with a pale chin
  const snout = sphere(0.08, bodyM, 0.78, 0.7, 1.55, 16);
  snout.position.set(0, -0.05, 0.13);
  const muzzle = sphere(0.055, bellyM, 0.9, 0.55, 1.3, 12);
  muzzle.position.set(0, -0.092, 0.15);
  const nose = sphere(0.027, extraM, 1.4, 0.8, 0.8, 10);
  nose.position.set(0, -0.028, 0.252);
  const mouth = sphere(0.03, mouthM, 1.2, 1, 0.5, 10);
  mouth.position.set(0, -0.105, 0.2);
  mouth.visible = false;
  head.add(skull, snout, muzzle, nose, mouth);
  const eyes = new Eyes({ spacing: 0.075, radius: 0.042, pupil: 0.032, y: 0.035, z: 0.115, whiteColor: 0xf6f1ea });
  head.add(eyes.group);
  const mouthAnchor = new THREE.Object3D();
  mouthAnchor.position.set(0, -0.1, 0.24);
  head.add(mouthAnchor);
  // tall ears: a pivot at the base, so they swivel and fold
  const ears: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const ear = new THREE.Group();
    ear.position.set(s * 0.075, 0.1, -0.03);
    // long pointed ovals (a bunny's ears are capsules with round tips)
    const outer = sphere(0.052, bodyM, 1, 2.3, 0.4, 14);
    outer.position.y = 0.11;
    const inner = sphere(0.038, earInM, 0.85, 2.15, 0.3, 10);
    inner.position.set(0, 0.105, 0.013);
    ear.add(outer, inner);
    head.add(ear);
    ears.push(ear);
  }
  body.add(head);

  // ---- tail: three tapering segments from the base of the back; the counterweight ----
  const tailSegs: THREE.Group[] = [];
  {
    let parent: THREE.Object3D = body;
    const radii = [0.085, 0.062, 0.04];
    for (let i = 0; i < 3; i++) {
      const seg = new THREE.Group();
      if (i === 0) seg.position.set(0, 0.02, -0.17);
      else seg.position.z = -TAIL_SEG;
      const m = capsule(radii[i], TAIL_SEG * 0.85, i === 2 ? accentM : bodyM);
      m.rotation.x = Math.PI / 2;
      m.position.z = -TAIL_SEG / 2;
      seg.add(m);
      seg.rotation.x = TAIL_REST[i];
      parent.add(seg);
      parent = seg;
      tailSegs.push(seg);
    }
  }
  root.add(body);

  // ---- state ----
  let yaw = 0;
  let bob = 0;
  let sitK = 0;
  let tallK = 0;
  let grazeK = 0;
  let flopRoll = 0;
  let faintRoll = 0;
  let boxK = 0;
  let leanK = 0;
  let peek = 0;
  let prevT = 0;
  let prevPh = 0;
  let prevAnim = '';
  const tailAng: number[] = [TAIL_REST[0], TAIL_REST[1], TAIL_REST[2]];
  const earYaw = [0, 0];
  const tw = new MicroTwitch();
  const spring = new SquashSpring();

  function setColor(id: string) {
    const c = COLORS.find((x) => x.id === id) ?? COLORS[0];
    bodyM.color.setHex(c.body);
    accentM.color.setHex(c.accent);
    bellyM.color.setHex(c.belly);
    extraM.color.setHex(c.extra);
  }

  /** A custom colour (src/shared/pet-palette.ts derivePalette). */
  function applyPalette(p: PetPalette) {
    bodyM.color.set(p.base);
    accentM.color.set(p.markings);
    bellyM.color.set(p.belly);
    extraM.color.set(p.nose);
    eyes.setColors(p.eye);
  }

  function update(p: PetPose, dt: number) {
    const time = p.time * p.tempo;
    const t = p.t * p.tempo;
    const anim = aliasAnim(p.anim, OWN_FOOD_ANIMS);
    if (anim !== prevAnim) prevT = 0;
    tw.fire(p.micro, time);
    if (p.micro.includes('blink')) eyes.blink(0.12);

    const moving = anim === 'walk' || anim === 'run';
    const running = anim === 'run';
    const boing = anim === 'hop';
    const lounge = anim === 'melt' || anim === 'coma';
    const sleeping = anim === 'sleep';
    const boxing = anim === 'knead';
    const pouch = anim === 'groom';
    const grazing = anim === 'gulp' || anim === 'chomp';
    const thump = anim === 'offended';
    const pleased = anim === 'happy' || p.pet > 0.3;
    const sq = p.squish;
    // --- sparring (household/roo-spar.ts, the cursor shadow-box): gloves on, turned three-quarter to the partner ---
    const spar = anim.startsWith('spar');
    // sparShadow, the cursor routine (3 s): rise 0-0.4, jabs 0.45-1.65, a push 1.7-2.1, a weave 2.1-2.7, guard
    const sh = anim === 'sparShadow' ? t : -1;
    const sparJabbing = anim === 'sparJab' || (sh >= 0.45 && sh < 1.65);
    const pl = t % 0.9;
    const sparPushK = anim === 'sparPush' ? (pl < 0.3 ? smooth(pl / 0.3) : pl < 0.6 ? 1 : 1 - smooth((pl - 0.6) / 0.3)) : sh >= 1.7 && sh < 2.1 ? Math.sin(((sh - 1.7) / 0.4) * Math.PI) : 0;
    const clinch = anim === 'sparClinch';
    const weave = sh >= 2.1 && sh < 2.7 ? Math.sin(((sh - 2.1) / 0.6) * Math.PI * 2) : 0;
    // the tail kick (1.2 s): leans back onto the tail 0-0.35, both hind feet swing out together 0.35-0.7, down by 1.05
    const kt = anim === 'sparKick' ? t : -1;
    const lean = kt < 0 ? 0 : kt < 0.35 ? smooth(kt / 0.35) : kt < 0.8 ? 1 : kt < 1.05 ? 1 - smooth((kt - 0.8) / 0.25) : 0;
    const kick = kt < 0.35 || kt >= 0.95 ? 0 : kt < 0.5 ? smooth((kt - 0.35) / 0.15) : kt < 0.7 ? 1 : 1 - smooth((kt - 0.7) / 0.25);
    const winning = anim === 'sparWin';

    spring.step(dt);

    // --- posture blends ---
    const sitTarget = anim === 'sit' || anim === 'loaf' || anim === 'breathe' || anim === 'think' || sleeping || pouch || anim === 'stretch' ? 1 : 0;
    sitK = approach(sitK, sitTarget, 8, dt);
    const sparTall =
      anim === 'sparGuard' ? 0.75
      : anim === 'sparJab' ? 0.6
      : anim === 'sparPush' ? 0.55
      : clinch ? 0.95
      : kt >= 0 ? 0.5
      : winning ? (t < 0.4 ? overshoot(t / 0.4, 0.1) : 1)
      : sh >= 0 ? (sh < 0.4 ? smooth(sh / 0.4) * 0.7 : sh < 2.1 ? 0.65 : sh < 2.7 ? 0.35 : 0.6)
      : 0;
    const tallTarget = spar ? sparTall : anim === 'reach' ? (t < 0.4 ? overshoot(t / 0.4, 0.1) : 1) : boxing ? 0.45 : anim === 'listen' || anim === 'stare' ? 0.25 : anim === 'wave' ? 0.4 : 0;
    tallK = approach(tallK, tallTarget, 9, dt);
    grazeK = approach(grazeK, grazing ? 1 : 0, 6, dt);
    boxK = approach(boxK, boxing || spar ? 1 : 0, 10, dt);
    leanK = approach(leanK, anim === 'loaf' || anim === 'stretch' ? 1 : 0, 5, dt);
    const flopTarget = lounge ? (Math.PI / 2) * 0.82 * overshoot(t / 0.45, 0.1) : 0;
    flopRoll = approach(flopRoll, flopTarget, lounge ? 24 : 6, dt);
    const faintTarget = anim === 'faint' ? (t < 0.35 ? 0 : (Math.PI / 2) * overshoot((t - 0.35) / 0.4, 0.12)) : 0;
    faintRoll = approach(faintRoll, faintTarget, 14, dt);

    // --- breathing ---
    const breath = anim === 'breathe' ? p.breath : Math.sin(time * (sleeping ? 1.3 : 2.2));
    const breathAmp = anim === 'breathe' ? 0.08 : sleeping ? 0.03 : 0.018;
    torso.scale.set(1.05 + breathAmp * breath, 1.15 + breathAmp * 0.6 * breath, 1.05 + breathAmp * breath);
    chest.scale.set(1 + breathAmp * 0.5 * breath, 1.15, 0.95 + breathAmp * 0.5 * breath);

    // --- the bound: walk / run hops on both feet, tail up behind as the counterweight ---
    let targetY = 0;
    let air = 0; // 0..1 in the air
    let crouch = 0; // 0..1 squatting before a push
    let tuck = 0; // feet drawn up under the body
    if (moving) {
      const ph = gaitCycle(p.gait);
      if (ph < 0.22) crouch = Math.sin((ph / 0.22) * Math.PI);
      else {
        const k = (ph - 0.22) / 0.78;
        air = Math.sin(k * Math.PI);
        targetY = air * (running ? 0.15 : 0.2);
        tuck = k < 0.5 ? 0 : (k - 0.5) * 2;
      }
      // landed: a soft squash (the wrap from the end of one cycle to the start of the next)
      if (ph < prevPh && p.speed > 1) spring.impulse(running ? 0.1 : 0.13);
      prevPh = ph;
    }
    // big boing (bigBoing, the throw landing, a happy double tap fallback): crouch, bound, squash, a second little boing
    const bl = t % 1.8;
    if (boing) {
      if (bl < 0.3) crouch = smooth(bl / 0.3);
      else if (bl < 0.95) {
        const k = (bl - 0.3) / 0.65;
        const hang = k > 0.42 && k < 0.58 ? 0.5 : k; // a short hang at the apex
        targetY = Math.sin(hang * Math.PI) * 0.42;
        air = Math.sin(k * Math.PI);
        tuck = Math.sin(k * Math.PI);
      } else if (bl < 1.3) {
        const k = (bl - 0.95) / 0.35;
        targetY = 0;
        crouch = Math.sin(k * Math.PI) * 0.6;
      } else if (bl < 1.6) {
        const k = (bl - 1.3) / 0.3;
        targetY = Math.sin(k * Math.PI) * 0.09;
        air = Math.sin(k * Math.PI) * 0.4;
      }
      if (crossed(t, prevT, 0.95, 1.8)) spring.impulse(0.3);
      if (crossed(t, prevT, 1.6, 1.8)) spring.impulse(0.12);
    }
    if (anim === 'happy') {
      targetY = Math.abs(Math.sin(t * 7)) * 0.1;
      crouch = Math.max(0, -Math.sin(t * 7)) * 0.4;
    }
    if (anim === 'dance') {
      targetY = Math.abs(Math.sin(time * 6)) * 0.08;
    }
    // shadow-box: bouncing lightly on the tail between jabs
    const bx = t % 2.4;
    const jabbing = boxing && bx < 1.9;
    if (boxing) targetY = jabbing ? Math.abs(Math.sin(time * 7)) * 0.035 : 0;
    // sparring: light on the tail between moves; the winner bounces; the kick lifts the body as the tail takes it
    if (spar) targetY = (anim === 'sparGuard' || sparJabbing ? Math.abs(Math.sin(time * 6)) * 0.025 : 0) + (winning ? Math.abs(Math.sin(time * 5)) * 0.04 : 0) + 0.06 * kick;
    // warning thump: both feet lift and stamp at 0.45 s, then it turns its back
    const tl = t % 1.4;
    if (thump) {
      targetY = tl < 0.45 ? smooth(tl / 0.35) * 0.05 : 0;
      if (crossed(t, prevT, 0.45, 1.4)) spring.impulse(0.2);
    }
    if (p.pet > 0.3) crouch = Math.max(crouch, 0.15 * p.pet);
    bob = approach(bob, targetY, boing || moving ? 40 : 20, dt);
    root.position.y = bob;

    // --- body pitch (+ = tips forward), height ---
    let pitch = 0;
    if (moving) pitch = 0.18 + 0.32 * air + 0.12 * crouch;
    if (boing) pitch = 0.12 * air + 0.2 * crouch;
    pitch += -0.12 * sitK - 0.12 * leanK - 0.18 * tallK + 0.85 * grazeK;
    if (anim === 'bow') pitch += 0.5;
    // each jab and the push lean into it; the grapple leans in chest to chest
    pitch += 0.15 * sparPushK - 0.55 * lean + (clinch ? 0.22 : 0) - (winning ? 0.08 : 0) + (sparJabbing ? 0.06 * Math.abs(Math.sin(time * 12)) : 0);
    if (anim === 'fall' || anim === 'drag') pitch = -0.2;
    if (anim === 'tumble') pitch = 0.6;
    body.rotation.x = approach(body.rotation.x, pitch, 14, dt);
    body.position.y = HIP_Y - 0.05 * crouch - 0.03 * sitK + 0.12 * tallK;

    // --- legs: crouch folds them, the air stretches them back then tucks them forward; tall stretches them ---
    const legStretch = (HIP_Y + 0.12 * tallK - 0.05 * crouch - 0.03 * sitK) / HIP_Y;
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      let rx = 0.45 * air * (1 - tuck) - 0.5 * tuck - 0.15 * crouch;
      let rz = 0;
      if (anim === 'tumble') rx = -1.2;
      if (anim === 'fall') rx = -0.5 + Math.sin(time * 10 + i) * 0.2;
      if (flopRoll > 0.3 || faintRoll > 0.3) {
        rx = -0.4;
        rz = s * 0.25;
      }
      if (anim === 'dizzy') rz = s * 0.12 * Math.sin(time * 5);
      if (kt >= 0) rx = -1.15 * kick - 0.1 * lean; // both thighs swing forward together
      legs[i].rotation.x = approach(legs[i].rotation.x, rx, 18, dt);
      legs[i].rotation.z = approach(legs[i].rotation.z, rz, 14, dt);
      legs[i].position.y = HIP_Y + 0.12 * tallK - 0.05 * crouch - 0.03 * sitK;
      legs[i].scale.y = legStretch;
      // feet: flat on the floor; toes point down in the air, heels lift when standing tall
      let fx = -0.6 * air * (1 - tuck) + 0.35 * tuck;
      if (tallK > 0.01) fx += -0.35 * tallK;
      if (anim === 'tumble') fx = 0.9;
      if (anim === 'fall') fx = -0.7;
      if (kt >= 0) fx = -0.2 * lean - 0.55 * kick; // soles turn to the front as both feet go out
      feet[i].rotation.x = approach(feet[i].rotation.x, fx, kt >= 0 ? 26 : 18, dt);
      feet[i].position.y = 0.032 + 0.05 * tallK + (anim === 'tumble' ? 0.18 : 0) + 0.15 * kick;
      feet[i].position.z = -0.09 + (anim === 'tumble' ? 0.12 : 0) + 0.15 * kick;
    }

    // --- tail: the balance. Up in the air, pressed down when tall (a third leg), wrapped in a tumble ---
    const tailTap = tw.k('tailTwitch', 0.45);
    for (let i = 0; i < 3; i++) {
      let rx: number = TAIL_REST[i];
      if (moving || boing) rx += (i === 0 ? 0.75 : 0.15) * air + (i === 0 ? 0.25 : 0) * crouch - (i === 2 ? 0.2 * air : 0);
      if (running) rx += i === 0 ? 0.25 : -0.1; // streams straight out
      rx += 0.2 * tallK * (i === 0 ? -1 : 0.6) - 0.85 * grazeK * (i === 0 ? 1 : 0) + 0.1 * leanK * (i === 0 ? -1 : 1);
      if (anim === 'tumble') rx = i === 0 ? -1.4 : -0.9;
      if (lean > 0) rx += i === 0 ? -0.3 * lean : 0.15 * lean; // the tail takes his weight for the kick
      if (pleased && i === 2) rx += Math.sin(time * 9) * 0.15;
      tailAng[i] = approach(tailAng[i], rx, 16 - i * 3, dt);
      // the micro tap is additive (no ease), so the pose is exactly back at rest when the twitch ends
      tailSegs[i].rotation.x = tailAng[i] + (i === 2 ? 0.5 * tailTap : 0);
      // at rest the tail curls round to one side (so it shows from the front); straight out behind while hopping
      // (straight again while lying on its side, so it never digs into the floor)
      const flat = 1 - Math.min(1, Math.max(flopRoll, faintRoll) / 0.6);
      const curl = (i === 0 && !moving && !boing && anim !== 'tumble' ? 0.75 * p.facing * (1 - tallK * 0.5) : i > 0 && !moving && !boing ? 0.25 * p.facing : 0) * flat;
      tailSegs[i].rotation.y = approach(tailSegs[i].rotation.y, curl + (thump && i > 0 ? Math.sin(time * 8) * 0.3 : 0), 8, dt);
    }

    // --- arms: tucked to the chest; jabs, wave, scratch, think, graze, dance ---
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      let rx = -0.75;
      let rz = -s * 0.15;
      if (moving || boing) rx = -0.9 - 0.3 * air;
      if (boxing) {
        if (jabbing) {
          // alternate soft jabs at the empty air, about 3.5 a second
          const jab = Math.max(0, Math.sin(time * 11 + i * Math.PI));
          rx = -1.0 - 0.55 * jab;
          rz = -s * (0.35 - 0.25 * jab);
        } else {
          rx = 0.1; // the bow: paws down
          rz = -s * 0.2;
        }
      }
      if (spar) {
        // guard: paws up at the chin
        rx = -1.35 + Math.sin(time * 6 + i) * 0.05;
        rz = -s * 0.25;
        if (sparJabbing) {
          // alternating paw jabs that stop short, about 4 a second
          const jab = Math.max(0, Math.sin(time * 12 + i * Math.PI));
          rx = -1.15 - 0.8 * jab;
          rz = -s * (0.3 - 0.3 * jab);
        }
        if (sparPushK > 0) {
          // both paws together: a shove (a palm touch)
          rx = -1.05 - 0.55 * sparPushK;
          rz = -s * 0.08;
        }
        if (clinch) {
          // the grapple: paws high, round the partner's neck and shoulders, wrestling side to side
          rx = -2.3 + Math.sin(time * 5 + i * Math.PI) * 0.15;
          rz = s * 0.15;
        }
        if (kt >= 0) {
          rx = -1.2 + 0.4 * lean; // arms out for balance while the tail holds him up
          rz = -s * (0.25 - 0.55 * lean);
        }
        if (winning) {
          // both paws up: champion
          rx = -0.3;
          rz = s * (2.2 + Math.sin(time * 8 + i) * 0.15);
        }
      }
      if (anim === 'wave' && i === 1) {
        rz = 2.3 + Math.sin(time * 12) * 0.3;
        rx = -0.3;
      }
      if (anim === 'stretch') {
        rx = -0.35 + Math.sin(time * 16 + i * Math.PI) * 0.25; // belly scratch
        rz = s * 0.35;
      }
      if (anim === 'think' && i === 1) {
        rx = -1.9;
        rz = s * 0.4;
      }
      if (grazing) rx = -0.1;
      if (anim === 'dance') {
        rx = -1.2 + Math.sin(time * 6 + i * Math.PI) * 0.4;
        rz = s * 0.5;
      }
      if (anim === 'fall' || anim === 'drag') {
        rx = -1.4;
        rz = s * (0.9 + Math.sin(time * 11 + i) * 0.3);
      }
      if (anim === 'tumble') rx = -1.6;
      if (flopRoll > 0.3 && i === 0) {
        rx = -0.1; // the elbow the lounge is propped on
        rz = 0.9;
      }
      arms[i].rotation.x = approach(arms[i].rotation.x, rx, boxing || spar ? 30 : 16, dt);
      arms[i].rotation.z = approach(arms[i].rotation.z, rz, 16, dt);
      gloves[i].visible = boxK > 0.5;
      if (gloves[i].visible) gloves[i].scale.setScalar(Math.min(1, (boxK - 0.5) * 2.2));
    }

    // --- head ---
    let headYaw = 0;
    let headPitch = 0.05 * sitK;
    let headRoll = 0;
    if (p.glance && !sleeping) {
      headYaw += p.glance.x * 0.45;
      headPitch += -p.glance.y * 0.25;
    }
    headPitch -= body.rotation.x * 0.6; // keep the face level while the body tips
    if (anim === 'think') {
      headRoll = 0.22;
      headPitch -= 0.2;
    }
    if (anim === 'listen') headRoll = -0.15;
    if (anim === 'dizzy') {
      headRoll = Math.sin(time * 6) * 0.3;
      headYaw = Math.cos(time * 4) * 0.3;
    }
    if (grazing) headPitch += 0.45 + chompDip(t % 1.6) * 0.25 + Math.abs(Math.sin(time * 10)) * 0.05;
    if (jabbing) headPitch += Math.sin(time * 11) * 0.06;
    if (sparJabbing) headPitch += Math.sin(time * 12) * 0.05;
    if (clinch) headPitch -= 0.35; // head tipped back, the face kept clear
    if (winning) headPitch -= 0.15; // chin up
    if (boxing && !jabbing) headPitch += 0.5 * Math.sin(((bx - 1.9) / 0.5) * Math.PI); // the bow
    if (pouch) headPitch += 0.45 + (peek > 0.5 && t % 4 > 1.9 && t % 4 < 2.5 ? 0.2 : 0); // looks down; the nuzzle
    if (anim === 'yawn') headPitch -= 0.35 * Math.sin(Math.min(1, t / 1.5) * Math.PI);
    if (sleeping) headPitch += 0.35;
    if (p.pet > 0.05) headPitch += -0.12 * p.pet;
    if (anim === 'shake') headYaw += Math.sin(t * 18) * 0.4 * Math.max(0, 1 - t / 0.8);
    if (flopRoll > 0.01) headRoll -= flopRoll * 0.55; // the head stays up while lounging
    head.rotation.y = approach(head.rotation.y, headYaw, 10, dt);
    head.rotation.x = approach(head.rotation.x, headPitch, 10, dt);
    head.rotation.z = approach(head.rotation.z, headRoll, 10, dt);
    mouth.visible = anim === 'yawn' && t > 0.3 && t < 1.3;
    if (mouth.visible) mouth.scale.set(1.2, 1 + 0.6 * Math.sin(((t - 0.3) / 1) * Math.PI), 0.5);
    const sniffK = tw.k('sniff', 0.3);
    nose.scale.set(1.35, 0.8 * (1 + 0.15 * sniffK * Math.sin(time * 60)), 0.8);

    // --- ears: up and turning; swivel one at a time when listening, fold back in the air and when squished ---
    const flick = tw.k('earFlick', 0.25);
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      let ex = -0.08;
      let ey = 0;
      let ez = -s * 0.2;
      if (moving || boing) ex += 0.5 * air + (running ? 0.5 : 0);
      if (anim === 'listen' || anim === 'reach' || anim === 'stare') {
        ey = Math.sin(time * 1.6 + i * 2.2) * 0.6; // independent swivels
        ez = -s * 0.1;
      }
      if (p.glance && !sleeping) ey += p.glance.x * 0.25;
      if (sq > 0.1 || anim === 'squish') ex = lerp(ex, 1.1, Math.max(sq, anim === 'squish' ? 1 : 0));
      if (thump || anim === 'yawn') ex = 0.8;
      if (clinch || kt >= 0) ex = 0.55; // ears back while grappling and kicking
      if (sleeping) ex = 0.7;
      if (anim === 'dizzy') ez += Math.sin(time * 9 + i * Math.PI) * 0.5;
      if (pleased) ez += -s * 0.15;
      ears[i].rotation.x = approach(ears[i].rotation.x, ex, 12, dt);
      earYaw[i] = approach(earYaw[i], ey, 12, dt);
      ears[i].rotation.y = earYaw[i] + (i === 1 ? 0.7 * flick : 0); // the flick is additive: back at rest when it ends
      ears[i].rotation.z = approach(ears[i].rotation.z, ez, 12, dt);
    }

    // --- the joey: peeks during the pouch check, when mum stands tall or thinks, and after a faint ---
    let peekTarget = 0;
    let joeyYaw = 0;
    if (pouch) {
      const pk = t % 4;
      peekTarget = pk < 0.3 ? 0 : pk < 3.2 ? 1 : 0;
      joeyYaw = pk > 0.9 && pk < 1.9 ? Math.sin((pk - 0.9) * Math.PI * 2) * 0.6 : 0;
    } else if (anim === 'reach') peekTarget = t > 0.8 ? 0.8 : 0;
    else if (anim === 'think') peekTarget = 0.6;
    else if (anim === 'faint') peekTarget = t > 1.1 ? 0.7 : 0;
    peek = approach(peek, peekTarget, 7, dt);
    joey.visible = peek > 0.02 && flopRoll < 0.3;
    if (joey.visible) {
      joey.position.y = 0.075 + 0.085 * peek;
      joey.rotation.y = joeyYaw;
      joey.rotation.x = -0.2 * peek - body.rotation.x * 0.5;
      joey.scale.setScalar(0.85 + 0.15 * peek);
    }

    // --- eyes ---
    eyes.blinkEnabled = anim !== 'stare';
    let eyeState: Parameters<Eyes['update']>[2] = 'open';
    if (anim === 'faint' || sleeping) eyeState = 'closed';
    else if (winning || pleased || anim === 'dance' || anim === 'breathe' || (boing && air > 0.3) || (boxing && !jabbing)) eyeState = 'happy';
    else if (anim === 'drag' || anim === 'fall' || anim === 'stare' || anim === 'reach') eyeState = 'wide';
    else if (anim === 'dizzy') eyeState = 'dizzy';
    else if (thump || clinch || kick > 0.3 || sq > 0.25 || anim === 'yawn') eyeState = 'squint';
    else if (lounge || anim === 'loaf' || anim === 'stretch') eyeState = 'half';
    // napping through a sleepy stretch or roll-over (touch.ts): it never opens its eyes
    if (p.asleep) eyeState = 'closed';
    eyes.update(dt, p.glance, eyeState, time);

    // --- facing: three-quarter while moving, near-frontal at rest; turns its back after a thump ---
    let yawTarget = p.facing === 1 ? 1.05 : -1.05;
    if (!moving && anim !== 'spin' && anim !== 'tailchase') yawTarget *= boxing ? 0.15 : spar ? 0.85 : 0.3;
    if (anim === 'spin') yawTarget = yaw + dt * 11;
    if (anim === 'tailchase') yawTarget = yaw + dt * 6;
    if (thump) yawTarget += Math.PI * 0.75 * (tl > 0.6 ? smooth((tl - 0.6) / 0.4) : 0);
    yaw = anim === 'spin' || anim === 'tailchase' ? yawTarget : approach(yaw, yawTarget, 7, dt);
    root.rotation.y = yaw;

    // --- whole-body roll: lounge on the side, faint, dizzy wobble, dance sway ---
    let roll = 0;
    if (anim === 'dance') roll = Math.sin(time * 6) * 0.14;
    if (anim === 'dizzy') roll = Math.sin(time * 5) * 0.12;
    if (anim === 'drag') roll = Math.sin(time * 2.5) * 0.08;
    if (clinch) roll = Math.sin(time * 5) * 0.08;
    roll += 0.12 * weave; // the shadow-box weave
    const side = p.facing === 1 ? 1 : -1;
    root.rotation.z = roll + (flopRoll + faintRoll) * side;
    root.rotation.x = anim === 'fall' ? Math.sin(time * 4) * 0.2 : 0;
    const lying = Math.max(flopRoll, faintRoll) / (Math.PI / 2);
    if (lying > 0.01) root.position.y = Math.max(root.position.y, 0.23 * lying);

    // --- squash & stretch + squish ---
    const ss = squishScale(sq, 0.85);
    const st = 1 + 0.1 * air - 0.08 * crouch;
    const sy = ss.sy * spring.sy * st;
    const sxz = (ss.sxz * spring.sxz) / Math.sqrt(st);
    root.scale.set(sxz, sy, sxz);
    if (p.squishPoint && sq > 0.01) {
      root.rotation.z += -p.squishPoint.x * 0.25 * sq;
      root.rotation.x += p.squishPoint.y * 0.15 * sq;
    }
    prevT = t;
    prevAnim = anim;
  }

  return {
    root,
    eyeState: () => eyes.state,
    height: 1.0,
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

export const kangarooRig: RigDefinition = {
  id: 'kangaroo',
  name: 'Banjo the kangaroo',
  species: 'kangaroo',
  personality: 'a sunny, bouncy optimist who hops first and thinks later, stands tall on its tail, and carries a shy joey',
  defaultColor: 'red',
  create: createKangaroo,
};
