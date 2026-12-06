import type { PetPalette } from '../../../shared/pet-palette.js';
/**
 * Hamster rig (Barnaby): almost a sphere with cheeks. See design/species-additions/bunny-hamster.md §2 and §4.
 *
 * Anim map: gulp = cheek stuff (seed turns twice, goes in, cheeks grow), run while stationary = wheel (prop shown,
 * runs in place), walk = scurry (pose.gait, legs at double frequency), tumble = ball roll, hop = popcorn,
 * sniff = stand and sniff, stare = freeze, groom = face wash + fluff shake, yawn = tiny yawn (mouth y×3),
 * loaf = tucked ball, sleep = burrow nap in the bedding prop, chomp = nibble, refusePush = sniff/freeze/push/wash,
 * coma = burrow nap. `pose.cheeks` (0..3) drives the cheek morph; scale per level [1, 1.35, 1.7, 2.0].
 */
import { gaitCycle } from '../../../shared/gait.js';
import * as THREE from 'three';
import type { PetPose, PetRig, RigDefinition } from './types.js';
import {
  aliasAnim,
  approach,
  box,
  bump,
  capsule,
  clamp01,
  cylinder,
  disposeGroup,
  Eyes,
  glanceAtUser,
  glossy,
  lerp,
  mat,
  MicroTwitch,
  overshoot,
  phase,
  smooth,
  sphere,
  SquashSpring,
  squishScale,
  torus,
} from './rig-utils.js';

const COLORS = [
  { id: 'golden', name: 'Golden', body: 0xe0a85a, accent: 0xc98d3f, belly: 0xfff3dc, extra: 0xe7a6a6, stripe: false, panda: false },
  { id: 'winter-white', name: 'Winter white', body: 0xf2f0ea, accent: 0x9ea3ad, belly: 0xffffff, extra: 0xe9b3b8, stripe: true, panda: false },
  { id: 'panda', name: 'Panda', body: 0xfbf8f3, accent: 0x2b2724, belly: 0xfbf8f3, extra: 0xe3a8ad, stripe: false, panda: true },
  { id: 'grey', name: 'Grey', body: 0xaeb0b6, accent: 0x7b7d85, belly: 0xe8e8ec, extra: 0xe1a4aa, stripe: true, panda: false },
];

export const CHEEK_SCALE: readonly number[] = [1.0, 1.35, 1.7, 2.0];

const OWN_FOOD_ANIMS = ['chomp', 'coma', 'refusePush', 'absorb'] as const;

export function createHamster(): PetRig {
  const root = new THREE.Group();
  const bodyM = mat(COLORS[0].body, { roughness: 0.95 });
  const accentM = mat(COLORS[0].accent, { roughness: 0.95 });
  const bellyM = mat(COLORS[0].belly, { roughness: 0.95 });
  const extraM = mat(COLORS[0].extra, { roughness: 0.6 });
  const whiskerM = mat(0x5a5048, { roughness: 0.6 });
  const seedM = mat(0x3b2f26, { roughness: 0.5 });
  const seedStripeM = mat(0xe8dcc6, { roughness: 0.5 });
  const wheelM = glossy(0xdfe6ee);
  const beddingM = mat(0xf3ead8, { roughness: 1 });

  // ---- body: one fluffy mass with a slight waist ----
  const body = new THREE.Group();
  const torso = sphere(0.36, bodyM, 1.1, 0.95, 1.05);
  torso.position.y = 0.34;
  const belly = sphere(0.27, bellyM, 1.0, 0.8, 0.8);
  belly.position.set(0, 0.26, 0.17);
  const headBump = sphere(0.25, bodyM);
  headBump.position.set(0, 0.6, 0.12);
  const stripe = box(0.05, 0.02, 0.55, accentM);
  stripe.position.set(0, 0.69, -0.08);
  stripe.rotation.x = 0.35;
  const band = torus(0.37, 0.07, accentM); // Panda band around the middle
  band.rotation.x = Math.PI / 2;
  band.position.y = 0.34;
  band.scale.set(1.08, 1.02, 1);
  band.visible = false;
  body.add(torso, belly, headBump, stripe, band);
  const tailNub = sphere(0.035, bellyM, 1, 1, 1, 8);
  tailNub.position.set(0, 0.22, -0.37);
  body.add(tailNub);

  // ---- face ----
  const face = new THREE.Group();
  face.position.set(0, 0.6, 0.12);
  const muzzle = sphere(0.12, bellyM, 1.1, 0.8, 0.9, 12);
  muzzle.position.set(0, -0.05, 0.2);
  const nose = sphere(0.028, extraM, 1, 0.8, 0.8, 8);
  nose.position.set(0, -0.01, 0.31);
  const mouth = box(0.04, 0.012, 0.01, mat(0x3a2e28));
  mouth.position.set(0, -0.09, 0.3);
  face.add(muzzle, nose, mouth);
  const eyes = new Eyes({ spacing: 0.1, radius: 0.045, pupil: 0.042, y: 0.06, z: 0.2, whiteColor: 0x1a1512, color: 0x0c0a09 });
  face.add(eyes.group);
  const eyePatches: THREE.Mesh[] = [];
  for (const s of [-1, 1]) {
    const patch = sphere(0.075, accentM, 1.1, 1.3, 0.5, 10);
    patch.position.set(s * 0.1, 0.06, 0.19);
    patch.visible = false;
    face.add(patch);
    eyePatches.push(patch);
  }
  const whiskers: THREE.Mesh[] = [];
  for (const s of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const w = box(0.16, 0.005, 0.005, whiskerM);
      w.position.set(s * 0.14, -0.03 + (i - 1) * 0.02, 0.26);
      w.rotation.z = s * (i - 1) * 0.18;
      w.rotation.y = -s * 0.5;
      face.add(w);
      whiskers.push(w);
    }
  }
  // cheeks: the signature morph
  const cheeks: THREE.Mesh[] = [];
  for (const s of [-1, 1]) {
    const c = sphere(0.11, bodyM, 1, 0.9, 1, 14);
    c.position.set(s * 0.17, -0.06, 0.12);
    face.add(c);
    cheeks.push(c);
  }
  // ears: small round discs, 1-link follow
  const earGroups: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const g = new THREE.Group();
    g.position.set(s * 0.15, 0.2, -0.02);
    const outer = sphere(0.07, accentM, 1, 1, 0.35);
    const inner = sphere(0.045, extraM, 1, 1, 0.3, 10);
    inner.position.z = 0.015;
    g.add(outer, inner);
    g.rotation.z = -s * 0.25;
    face.add(g);
    earGroups.push(g);
  }
  body.add(face);
  const mouthAnchor = new THREE.Object3D();
  mouthAnchor.position.set(0, -0.09, 0.33);
  face.add(mouthAnchor);

  // ---- paws: 4 stubby capsules ----
  const frontPaws: THREE.Group[] = [];
  const hindPaws: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const fp = new THREE.Group();
    fp.position.set(s * 0.12, 0.2, 0.22);
    const a = capsule(0.035, 0.07, extraM);
    a.position.y = -0.05;
    fp.add(a);
    body.add(fp);
    frontPaws.push(fp);
    const hp = new THREE.Group();
    hp.position.set(s * 0.16, 0.08, 0.05);
    const b = capsule(0.04, 0.06, extraM);
    b.position.y = -0.04;
    hp.add(b);
    body.add(hp);
    hindPaws.push(hp);
  }
  root.add(body);

  // ---- seed sprite (cheek stuff) ----
  const seed = new THREE.Group();
  const seedBody = sphere(0.035, seedM, 0.7, 1.3, 0.5, 8);
  const seedStripe = box(0.012, 0.07, 0.02, seedStripeM);
  seedStripe.position.z = 0.012;
  seed.add(seedBody, seedStripe);
  seed.visible = false;
  root.add(seed);

  // ---- wheel prop: rim + rungs + stand, behind the pet, centred so it runs on the inside bottom ----
  const wheel = new THREE.Group();
  const wheelSpin = new THREE.Group();
  const R = 0.42;
  for (const z of [-0.11, 0.11]) {
    const rim = torus(R, 0.025, wheelM);
    rim.position.z = z;
    wheelSpin.add(rim);
  }
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    const rung = cylinder(0.012, 0.012, 0.22, wheelM, 6);
    rung.rotation.x = Math.PI / 2;
    rung.position.set(Math.cos(a) * R, Math.sin(a) * R, 0);
    wheelSpin.add(rung);
  }
  wheel.add(wheelSpin);
  const standBase = box(0.5, 0.03, 0.3, wheelM);
  standBase.position.set(0, -R - 0.02, -0.2);
  const standPost = cylinder(0.02, 0.025, R + 0.02, wheelM, 8);
  standPost.position.set(0, -R / 2, -0.2);
  const axle = cylinder(0.02, 0.02, 0.1, wheelM, 8);
  axle.rotation.x = Math.PI / 2;
  axle.position.z = -0.16;
  wheel.add(standBase, standPost, axle);
  wheel.position.set(0, R + 0.02, -0.12);
  wheel.scale.setScalar(0.001);
  wheel.visible = false;
  root.add(wheel);

  // ---- bedding prop: 36 cream paper shreds ----
  const bedding = new THREE.Group();
  const shreds: THREE.Mesh[] = [];
  for (let i = 0; i < 36; i++) {
    const s = box(0.1 + Math.random() * 0.08, 0.012, 0.04 + Math.random() * 0.03, beddingM);
    const a = Math.random() * Math.PI * 2;
    const r = Math.random() * 0.42;
    s.position.set(Math.cos(a) * r, 0.01 + Math.random() * 0.28 * (1 - r / 0.5), Math.sin(a) * r * 0.8);
    s.rotation.set(Math.random() * 0.6 - 0.3, Math.random() * Math.PI, Math.random() * 0.6 - 0.3);
    bedding.add(s);
    shreds.push(s);
  }
  const hatShred = box(0.12, 0.012, 0.05, beddingM);
  hatShred.visible = false;
  bedding.add(hatShred);
  bedding.scale.setScalar(0.001);
  bedding.visible = false;
  root.add(bedding);

  // ---- state ----
  let yaw = 0;
  let bob = 0;
  let sitK = 0;
  let tuckK = 0;
  let standK = 0;
  let rollK = 0;
  let rollAngle = 0;
  let faintRoll = 0;
  let stretchK = 0;
  let wheelK = 0;
  let wheelAngle = 0;
  let bedK = 0;
  let wakeHat = 0;
  let cheekK = 0;
  let cheekPop = 0;
  let prevAnim = '';
  let prevT = 0;
  let bedWasOn = false;
  let shakeK = 0;
  let stripeOn = false;
  let pandaOn = false;
  const tw = new MicroTwitch();
  const spring = new SquashSpring();

  function setColor(id: string) {
    const c = COLORS.find((x) => x.id === id) ?? COLORS[0];
    bodyM.color.setHex(c.body);
    accentM.color.setHex(c.accent);
    bellyM.color.setHex(c.belly);
    extraM.color.setHex(c.extra);
    stripeOn = c.stripe;
    pandaOn = c.panda;
    stripe.visible = c.stripe;
    band.visible = c.panda;
    for (const p of eyePatches) p.visible = c.panda;
  }

  /** A custom colour (src/shared/pet-palette.ts derivePalette). The only colour code added for custom colours. */
  function applyPalette(p: PetPalette) {
    bodyM.color.set(p.base);
    accentM.color.set(p.markings);
    bellyM.color.set(p.belly);
    extraM.color.set(p.nose);
    stripeOn = false;
    pandaOn = false;
    stripe.visible = false;
    band.visible = false;
    for (const e of eyePatches) e.visible = false;
    eyes.setColors(p.eye, p.eye); // beady eyes: the whole eye takes the colour
  }

  function update(p: PetPose, dt: number) {
    const time = p.time * p.tempo;
    const t = p.t * p.tempo;
    const anim = aliasAnim(p.anim, OWN_FOOD_ANIMS);
    const started = anim !== prevAnim;
    tw.fire(p.micro, time);
    if (p.micro.includes('blink')) eyes.blink(0.12);
    const crossed = (at: number, loop = 0): boolean =>
      loop > 0 ? Math.floor((t - at) / loop) > Math.floor((prevT - at) / loop) : prevT < at && t >= at;

    const moving = anim === 'walk' || anim === 'run';
    const onWheel = anim === 'run' && p.speed < 6;
    const scurry = moving && !onWheel;
    const popcorn = anim === 'hop';
    const freeze = anim === 'stare';
    const stand = anim === 'sniff' || (anim === 'refusePush' && t < 0.7);
    const stuff = anim === 'gulp';
    const nibble = anim === 'chomp';
    const rolling = anim === 'tumble';
    const burrow = anim === 'sleep' || anim === 'coma';
    const groom = anim === 'groom' || (anim === 'refusePush' && t >= 1.4);
    const pleased = anim === 'happy' || p.pet > 0.3;
    const sq = p.squish;
    const fill = Math.max(0, Math.min(3, Math.round(p.cheeks ?? 0)));
    const sl = t % 1.8; // stuff loop
    const gl = t % 2.2; // groom loop
    const pl = t % 0.7; // popcorn loop
    const absorbing = anim === 'absorb';

    spring.step(dt);

    // --- posture blends ---
    const sitTarget = anim === 'sit' || anim === 'breathe' || anim === 'listen' || anim === 'think' || groom || stuff || nibble ? 1 : 0;
    sitK = approach(sitK, sitTarget, 8, dt);
    tuckK = approach(tuckK, anim === 'loaf' || burrow ? 1 : 0, 5, dt);
    standK = approach(standK, stand ? (t < 0.3 ? overshoot(t / 0.3, 0.12) : 1) : 0, 12, dt);
    rollK = approach(rollK, rolling || anim === 'fall' ? 1 : 0, 14, dt);
    const faintTarget = anim === 'faint' ? (t < 0.4 ? 0 : Math.PI) : 0;
    faintRoll = approach(faintRoll, faintTarget, 6, dt);
    wheelK = approach(wheelK, onWheel ? 1 : 0, onWheel ? 12 : 16, dt);
    bedK = approach(bedK, burrow ? 1 : 0, burrow ? 6 : 10, dt);
    if (bedWasOn && !burrow) wakeHat = 2;
    bedWasOn = burrow;
    wakeHat = Math.max(0, wakeHat - dt);

    // --- breathing (stops in a freeze) ---
    const breath = anim === 'breathe' ? p.breath : Math.sin(time * (burrow ? 1.2 : 2.6));
    const breathAmp = freeze ? 0 : anim === 'breathe' ? 0.1 : burrow ? 0.03 : 0.025;
    // jiggle micro: a fluff ripple
    const jiggle = tw.k('jiggle', fill > 1 ? 0.5 : 0.3) * 0.04;
    torso.scale.set(1.1 + breathAmp * breath + jiggle, 0.95 + breathAmp * 0.6 * breath - jiggle + 0.08 * tuckK, 1.05 + breathAmp * breath + 0.06 * tuckK);
    torso.position.y = 0.34 - 0.06 * tuckK;

    // --- locomotion: scurry (double leg frequency, body low), popcorn, wheel ---
    let targetY = 0;
    let stretch = 0;
    let legSwing = 0;
    if (scurry) {
      const ph = gaitCycle(p.gait);
      legSwing = Math.sin(ph * Math.PI * 4); // two leg cycles per stride: tiny legs
      targetY = Math.abs(Math.sin(ph * Math.PI * 4)) * 0.015;
    }
    if (onWheel) {
      // runs in place; the wheel turns at leg cycle × stride / radius so the feet do not slide
      legSwing = Math.sin(time * Math.PI * 2 * 5);
      const stridePerCycle = 0.22;
      wheelAngle -= (5 * stridePerCycle) / R * dt;
      targetY = Math.abs(legSwing) * 0.012;
    }
    if (popcorn) {
      // straight-up jumps, no anticipation
      const k = pl / 0.7;
      targetY = k < 0.5 ? Math.sin(k * Math.PI) * 0.22 : 0;
      stretch = k < 0.5 ? 0.1 : 0;
      if (crossed(0.35, 0.7)) spring.impulse(0.2);
    }
    if (anim === 'happy') {
      targetY = Math.abs(Math.sin(t * 8)) * 0.08;
      stretch = Math.sin(t * 8) * 0.05;
    }
    if (anim === 'dance') {
      targetY = Math.abs(Math.sin(time * 6)) * 0.07;
      stretch = Math.sin(time * 12) * 0.04;
    }
    if (p.pet > 0.3) stretch = Math.sin(time * 5) * 0.03 * p.pet;
    bob = approach(bob, targetY, 40, dt);
    stretchK = approach(stretchK, stretch, 22, dt);
    root.position.y = bob;

    // --- ball roll: curl into a sphere, hide legs and ears, roll one turn ---
    if (rolling) {
      if (started) rollAngle = 0;
      const k = clamp01((t - 0.3) / 0.6);
      rollAngle = (t < 0.3 ? 0 : smooth(k)) * Math.PI * 2 * (p.facing === 1 ? -1 : 1);
      if (t > 0.9 && t < 1.3) rollAngle += Math.sin((t - 0.9) * 8) * 0.3 * (1 - (t - 0.9) / 0.4); // overshoot and settle
    } else rollAngle = approach(rollAngle, 0, 10, dt);
    // roll about the screen's x axis whatever the yaw: split the angle between the body's local x and z
    body.rotation.x = rolling ? rollAngle * Math.cos(yaw) : 0;
    body.rotation.z = rolling ? -rollAngle * Math.sin(yaw) : 0;
    body.position.y = 0.05 * rollK;

    // stand (sniff): the body pitches to vertical on the hind feet, paws dangling
    body.rotation.x += -1.1 * standK;
    body.position.y += 0.22 * standK;

    // --- paws ---
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      const dir = i === 0 ? 1 : -1;
      let frx = 0;
      let frz = -s * 0.1;
      let hrx = 0;
      if (scurry || onWheel) {
        frx = legSwing * dir * 0.9;
        hrx = -legSwing * dir * 0.9;
      }
      if (standK > 0.1) frx = lerp(frx, 0.6, standK); // dangling
      if (groom) {
        frx = -2.3 + Math.sin(time * 14 + i * Math.PI) * 0.3;
        frz = -s * 0.35;
      }
      if (stuff || nibble || anim === 'think') {
        frx = -1.9;
        frz = -s * 0.45;
      }
      if (anim === 'wave' && i === 1) {
        frz = 2.2 + Math.sin(time * 12) * 0.3;
        frx = -0.4;
      }
      if (anim === 'dance') {
        frz = s * (0.8 + Math.sin(time * 6 + i * Math.PI) * 0.5);
        frx = -0.8;
      }
      if (anim === 'fall' || anim === 'drag') {
        frz = s * 1.2;
        frx = Math.sin(time * 10 + i) * 0.4;
      }
      if (anim === 'refusePush' && t >= 0.7 && t < 1.4) frx = -0.9 - 0.6 * bump((t - 0.7) / 0.7); // pushes the food away
      frontPaws[i].rotation.x = approach(frontPaws[i].rotation.x, frx, 18, dt);
      frontPaws[i].rotation.z = approach(frontPaws[i].rotation.z, frz, 18, dt);
      hindPaws[i].rotation.x = approach(hindPaws[i].rotation.x, hrx, 18, dt);
      // hidden under the fluff while sitting, tucked or rolling
      const hide = Math.max(tuckK, rollK, sitK * 0.6);
      frontPaws[i].position.y = 0.2 - 0.05 * hide;
      hindPaws[i].position.y = 0.08 - 0.06 * hide;
      frontPaws[i].visible = rollK < 0.8;
      hindPaws[i].visible = rollK < 0.8;
    }

    // --- cheeks: morph level, stuff overshoot, pop-back-out at 3, squish bulge, absorb ---
    let cheekTarget = CHEEK_SCALE[fill];
    if (stuff) {
      // the seed goes in at 1.2 s of each loop; the cheeks grow one level with a 12 % overshoot
      const k = phase(sl, 1.2, 0.5);
      if (fill >= 3) cheekPop = k >= 0 ? bump(k) : 0; // pops back out: a bulge that collapses
      else if (k >= 0) cheekTarget = lerp(CHEEK_SCALE[fill], CHEEK_SCALE[Math.min(3, fill + 1)], overshoot(k, 0.12));
    } else cheekPop = 0;
    if (sq > 0.01 && fill > 0) cheekTarget *= 1 + 0.15 * sq;
    if (absorbing) cheekTarget = 2.0;
    cheekK = approach(cheekK, cheekTarget, 14, dt);
    const wobble = (scurry || onWheel) && fill > 0 ? Math.sin(time * 18) * 0.03 * fill : 0;
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      const cs = cheekK + (i === 0 ? cheekPop * 0.5 : 0) + wobble;
      cheeks[i].scale.set(cs, cs * 0.9, cs);
      cheeks[i].position.x = s * (0.17 + 0.03 * (cs - 1));
    }
    // seed sprite: sits in the paws, turns twice, goes into the mouth
    if (stuff && sl < 1.4) {
      seed.visible = true;
      const k = sl / 1.4;
      seed.position.set(0, 0.46 + 0.06 * Math.sin(k * Math.PI), 0.42 - 0.1 * clamp01((sl - 1.1) / 0.3));
      seed.rotation.z = k * Math.PI * 4;
      const shrink = 1 - 0.8 * clamp01((sl - 1.1) / 0.3);
      seed.scale.setScalar(shrink);
    } else seed.visible = false;

    // --- face ---
    let faceYaw = 0;
    let facePitch = 0.05 * sitK;
    let faceRoll = 0;
    const glanceSnap = tw.k('glance', 0.25); // nervous snap glance
    if (p.glance && !freeze) {
      faceYaw += p.glance.x * (0.3 + 0.25 * glanceSnap);
      facePitch += -p.glance.y * 0.2;
    }
    if (anim === 'think') {
      faceRoll = 0.22;
      facePitch -= 0.25;
    }
    if (anim === 'listen') {
      faceRoll = -0.2;
      facePitch -= 0.1;
    }
    if (anim === 'dizzy') {
      faceRoll = Math.sin(time * 6) * 0.3;
      faceYaw = Math.cos(time * 4) * 0.3;
    }
    if (stand) facePitch += 0.9 * standK - 0.15; // counter the body pitch so it looks forward/up
    if (groom) facePitch += 0.3;
    if (stuff) facePitch += sl < 1.4 ? 0.35 : 0.1;
    if (nibble) facePitch += 0.25 + Math.abs(Math.sin(time * 16)) * 0.06;
    if (anim === 'refusePush' && t >= 0.7 && t < 1.4) faceYaw += p.facing * 0.5;
    if (anim === 'shake') faceYaw += Math.sin(t * 18) * 0.35 * Math.max(0, 1 - t / 0.8);
    // fluff shake at the end of a wash
    if (groom && gl > 1.8) shakeK = 1;
    shakeK = Math.max(0, shakeK - dt * 3);
    faceYaw += Math.sin(time * 40) * 0.15 * shakeK;
    if (burrow) facePitch += 0.3;
    if (p.pet > 0.05) facePitch += -0.12 * p.pet;
    face.rotation.y = approach(face.rotation.y, faceYaw, 12, dt);
    face.rotation.x = approach(face.rotation.x, facePitch, 12, dt);
    face.rotation.z = approach(face.rotation.z, faceRoll, 12, dt);
    face.position.y = 0.6 - 0.08 * tuckK;
    // mouth: tiny yawn = mouth scale y 3
    const yawnK = anim === 'yawn' ? bump(phase(t % 2.4, 0.2, 1.2)) : 0;
    mouth.scale.set(1 + 0.5 * yawnK, 1 + 2 * yawnK + (pleased ? 0.6 : 0), 1);
    mouth.position.y = -0.09 - 0.02 * yawnK;

    // whiskers: vibrate for the sniff micro and the stand-sniff (12 Hz); stop in a freeze
    const sniffK = Math.max(tw.k('sniff', 0.3), stand ? 1 : 0);
    const vib = freeze ? 0 : Math.sin(time * Math.PI * 2 * 12) * 0.12 * sniffK;
    for (let i = 0; i < whiskers.length; i++) {
      const s = i < 3 ? -1 : 1;
      const base = s * ((i % 3) - 1) * 0.18;
      whiskers[i].rotation.z = base + vib * (i % 2 === 0 ? 1 : -1);
    }
    nose.scale.y = 0.8 + 0.15 * Math.sin(time * Math.PI * 2 * 12) * sniffK;

    // ears: 1-link follow
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      let rz = -s * 0.25;
      let rx = -(targetY - bob) * 6;
      if (freeze || anim === 'listen') rx -= 0.3;
      if (sq > 0.1) rx = lerp(rx, 1.0, sq);
      if (burrow) rx = 0.6;
      if (rollK > 0.5) rx = 1.4; // hidden in the ball
      earGroups[i].rotation.x = approach(earGroups[i].rotation.x, rx, 14, dt);
      earGroups[i].rotation.z = approach(earGroups[i].rotation.z, rz, 14, dt);
      earGroups[i].visible = rollK < 0.8;
    }

    // --- eyes: small shiny beads; wide for freeze and bonk1; only the pupils move in a freeze ---
    eyes.blinkEnabled = !freeze;
    let eyeState: Parameters<Eyes['update']>[2] = 'open';
    if (anim === 'faint' || burrow) eyeState = 'closed';
    else if (pleased || anim === 'dance' || anim === 'breathe' || popcorn) eyeState = 'happy';
    else if (freeze || anim === 'drag' || anim === 'fall' || anim === 'listen') eyeState = 'wide';
    else if (anim === 'dizzy') eyeState = 'dizzy';
    else if (sq > 0.25 || anim === 'offended') eyeState = 'squint';
    else if (anim === 'loaf') eyeState = 'half';
    eyes.lidOverride = -1;
    // napping through a sleepy stretch or roll-over (touch.ts): it never opens its eyes
    if (p.asleep) eyeState = 'closed';
    eyes.update(dt, p.glance, eyeState, time);

    // --- facing ---
    let yawTarget = p.facing === 1 ? 1.05 : -1.05;
    if (!scurry && anim !== 'spin' && anim !== 'tailchase') yawTarget *= 0.3;
    if (onWheel) yawTarget = p.facing * 1.45; // side-on so the wheel reads
    if (anim === 'spin') yawTarget = yaw + dt * 11;
    if (anim === 'tailchase') yawTarget = yaw + dt * 7;
    if (rolling) yawTarget = p.facing * 1.4;
    if (popcorn) yawTarget = lerp(yawTarget, 0, glanceAtUser(pl, 0.4, 0.3));
    if (anim === 'offended') yawTarget += Math.PI;
    yaw = anim === 'spin' || anim === 'tailchase' ? yawTarget : approach(yaw, yawTarget, 7, dt);
    root.rotation.y = yaw;

    // --- roll / pitch ---
    let roll = 0;
    let pitch = 0;
    if (anim === 'dance') roll = Math.sin(time * 6) * 0.18;
    if (anim === 'dizzy') roll = Math.sin(time * 5) * 0.12;
    if (anim === 'drag') {
      roll = Math.sin(time * 2.5) * 0.08;
      pitch = -0.3;
    }
    if (scurry) pitch = 0.08; // body low and level, nose a touch down
    root.rotation.z = roll + faintRoll;
    root.rotation.x = pitch;
    if (anim === 'faint' && t < 0.4) root.position.y = Math.sin(t * Math.PI * 2.5) * 0.1 + 0.02;
    if (faintRoll > 0.3) root.position.y = 0.5 * (faintRoll / Math.PI);

    // --- wheel prop: scale 0 → 1 with overshoot over 0.3 s, 1 → 0 over 0.25 s ---
    wheel.visible = wheelK > 0.01;
    if (wheel.visible) {
      const ws = onWheel ? overshoot(wheelK, 0.1) : wheelK;
      wheel.scale.setScalar(Math.max(0.001, ws));
      wheelSpin.rotation.z = wheelAngle;
    }

    // --- bedding prop: appears on nap start, breathes with pose.breath; one shred stays on the head for 2 s ---
    bedding.visible = bedK > 0.01 || wakeHat > 0;
    if (bedding.visible) {
      const bs = burrow ? overshoot(bedK, 0.08) : bedK;
      bedding.scale.set(Math.max(0.001, bs), Math.max(0.001, bs * (1 + 0.04 * breath)), Math.max(0.001, bs));
      bedding.position.y = 0;
      hatShred.visible = wakeHat > 0;
      if (wakeHat > 0) {
        bedding.scale.setScalar(Math.max(bedding.scale.x, 0.001));
        hatShred.scale.setScalar(1 / Math.max(0.001, bedding.scale.x));
        hatShred.position.set(0.02, 0.86, 0.1);
        hatShred.rotation.set(0.2, 0.6, 0.1);
      }
    }
    // the rig hides everything except the ears while burrowed
    const buried = bedK > 0.6;
    torso.visible = !buried;
    belly.visible = !buried;
    headBump.visible = !buried;
    stripe.visible = !buried && stripeOn;
    band.visible = !buried && pandaOn;
    tailNub.visible = !buried;
    // the paws too: the body sinks into the bedding, and paws left visible poked out under the pile, through the floor
    // (only hides: a tumble hides them too, above)
    if (buried) for (const paw of [...frontPaws, ...hindPaws]) paw.visible = false;
    for (const c of face.children) c.visible = !buried || earGroups.includes(c as THREE.Group);
    for (const patch of eyePatches) patch.visible = !buried && pandaOn;
    body.position.y -= 0.2 * bedK;

    // --- squash & stretch + squish ---
    const ss = squishScale(sq, 0.85);
    const st = Math.max(0.2, 1 + stretchK);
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
    height: 0.78,
    colors: COLORS.map((c) => ({ id: c.id, name: c.name })),
    setColor,
    applyPalette,
    update,
    mouth: mouthAnchor,
    head: face,
    dispose: () => disposeGroup(root),
  };
}

export const hamsterRig: RigDefinition = {
  id: 'hamster',
  name: 'Barnaby the hamster',
  species: 'hamster',
  personality: 'a tiny anxious entrepreneur, stuffs his cheeks, runs the wheel, guards the stash',
  defaultColor: 'golden',
  create: createHamster,
};
