import type { PetPalette } from '../../../shared/pet-palette.js';
import { gaitCycle } from '../../../shared/gait.js';
import * as THREE from 'three';
import type { PetPose, PetRig, RigDefinition } from './types.js';
import type { EyeState } from './rig-utils.js';
import {
  aliasAnim,
  applyComa,
  approach,
  bump,
  capsule,
  chompDip,
  clamp01,
  cone,
  disposeGroup,
  Eyes,
  glanceAtUser,
  lerp,
  mat,
  MicroTwitch,
  overshoot,
  phase,
  smooth,
  sphere,
  SquashSpring,
  squishScale,
  tailChain,
  torus,
} from './rig-utils.js';

const COLORS = [
  { id: 'ember', name: 'Ember', body: 0xe0523a, belly: 0xffd58a, wing: 0xb53a2c, horn: 0xfff1d6, spike: 0xffb347 },
  { id: 'jade', name: 'Jade', body: 0x4fb37a, belly: 0xeaf7c2, wing: 0x2f8a5b, horn: 0xfff6e0, spike: 0xbfe06b },
  { id: 'frost', name: 'Frost', body: 0x7cc6ec, belly: 0xf0fbff, wing: 0x4d9fd1, horn: 0xffffff, spike: 0xcfefff },
  { id: 'violet', name: 'Violet', body: 0x9b6fd6, belly: 0xf4dcff, wing: 0x6f48ad, horn: 0xfff3e6, spike: 0xd9b8ff },
];

const TAU = Math.PI * 2;
const OWN_FOOD_ANIMS = ['chomp', 'coma'] as const;

export function createDragon(): PetRig {
  const root = new THREE.Group();
  const bodyM = mat(COLORS[0].body);
  const bellyM = mat(COLORS[0].belly);
  const wingM = mat(COLORS[0].wing, { side: THREE.DoubleSide });
  const hornM = mat(COLORS[0].horn, { roughness: 0.5 });
  const spikeM = mat(COLORS[0].spike);
  const darkM = mat(0x2a2320, { roughness: 0.4 });
  const cheekM = mat(0xff9a9a, { transparent: true, opacity: 0.5 });

  // ---- body: round belly ----
  const body = new THREE.Group();
  const belly = sphere(0.32, bodyM, 1, 1.02, 0.95);
  belly.position.y = 0.4;
  const plate = sphere(0.25, bellyM, 0.8, 1, 0.55);
  plate.position.set(0, 0.36, 0.18);
  body.add(belly, plate);

  // spine spikes down the back
  const spikes: THREE.Mesh[] = [];
  for (let i = 0; i < 3; i++) {
    const sp = cone(0.045 - i * 0.008, 0.11 - i * 0.02, spikeM, 4);
    sp.position.set(0, 0.68 - i * 0.1, -0.16 - i * 0.1);
    sp.rotation.x = -0.6;
    sp.rotation.y = Math.PI / 4;
    body.add(sp);
    spikes.push(sp);
  }

  // ---- head ----
  const head = new THREE.Group();
  head.position.set(0, 0.82, 0.1);
  const skull = sphere(0.28, bodyM, 1.05, 0.95, 0.95);
  const snout = sphere(0.14, bodyM, 1.25, 0.7, 0.95);
  snout.position.set(0, -0.08, 0.22);
  const snoutPlate = sphere(0.1, bellyM, 1.15, 0.5, 0.8);
  snoutPlate.position.set(0, -0.13, 0.24);
  for (const s of [-1, 1]) {
    const nostril = sphere(0.018, darkM, 1, 0.8, 0.6, 8);
    nostril.position.set(s * 0.05, -0.04, 0.345);
    head.add(nostril);
    const cheek = sphere(0.05, cheekM, 1.4, 0.9, 0.5, 8);
    cheek.position.set(s * 0.19, -0.05, 0.19);
    head.add(cheek);
    const horn = cone(0.045, 0.17, hornM, 8);
    horn.position.set(s * 0.15, 0.27, -0.04);
    horn.rotation.z = -s * 0.5;
    horn.rotation.x = -0.25;
    head.add(horn);
  }
  const mouthLine = torus(0.055, 0.011, darkM, Math.PI);
  mouthLine.rotation.z = Math.PI;
  mouthLine.position.set(0, -0.165, 0.33);
  mouthLine.rotation.x = -0.5;
  mouthLine.scale.y = 0.5;
  const eyes = new Eyes({ spacing: 0.12, radius: 0.08, pupil: 0.052, y: 0.05, z: 0.21 });
  head.add(skull, snout, snoutPlate, mouthLine, eyes.group);
  body.add(head);

  const mouthAnchor = new THREE.Object3D();
  mouthAnchor.position.set(0, -0.1, 0.37);
  head.add(mouthAnchor);

  // tiny grey smoke puff from one nostril (smokePuff micro + the puff anim)
  const smokeM = mat(0x9a9a9a, { transparent: true, opacity: 0, roughness: 1 });
  const smoke = sphere(0.045, smokeM, 1, 1, 1, 10);
  smoke.position.set(0.05, -0.04, 0.37);
  smoke.visible = false;
  head.add(smoke);

  // ---- wings: two segments, flat membranes ----
  const wings: THREE.Group[] = [];
  const wingTips: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const wing = new THREE.Group();
    wing.position.set(s * 0.17, 0.6, -0.2);
    const bone1 = capsule(0.025, 0.2, bodyM);
    bone1.rotation.z = Math.PI / 2;
    bone1.position.x = s * 0.11;
    const mem1 = new THREE.Mesh(new THREE.CircleGeometry(0.22, 3), wingM);
    mem1.position.set(s * 0.1, -0.06, -0.01);
    mem1.rotation.z = s > 0 ? -Math.PI / 2 : Math.PI / 2;
    mem1.scale.set(0.75, 1, 1);
    wing.add(bone1, mem1);
    const tip = new THREE.Group();
    tip.position.x = s * 0.22;
    const bone2 = capsule(0.02, 0.2, bodyM);
    bone2.rotation.z = Math.PI / 2;
    bone2.position.x = s * 0.1;
    const mem2 = new THREE.Mesh(new THREE.CircleGeometry(0.2, 3), wingM);
    mem2.position.set(s * 0.08, -0.07, -0.01);
    mem2.rotation.z = s > 0 ? -Math.PI / 2 : Math.PI / 2;
    mem2.scale.set(0.8, 1, 1);
    tip.add(bone2, mem2);
    wing.add(tip);
    wing.rotation.y = s * -0.6;
    body.add(wing);
    wings.push(wing);
    wingTips.push(tip);
  }

  // ---- arms + feet ----
  const arms: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const arm = new THREE.Group();
    arm.position.set(s * 0.27, 0.42, 0.16);
    const a = capsule(0.05, 0.1, bodyM);
    a.position.y = -0.07;
    const hand = sphere(0.055, bodyM, 1, 0.8, 1, 10);
    hand.position.set(0, -0.15, 0.02);
    arm.add(a, hand);
    arm.rotation.z = -s * 0.35;
    arm.rotation.x = -0.4;
    body.add(arm);
    arms.push(arm);
  }
  const feet: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const foot = new THREE.Group();
    foot.position.set(s * 0.17, 0.09, 0.06);
    const f = sphere(0.1, bodyM, 1.05, 0.7, 1.25, 12);
    for (let i = -1; i <= 1; i++) {
      const toe = sphere(0.035, hornM, 1, 0.7, 1.2, 8);
      toe.position.set(i * 0.06, -0.015, 0.11);
      foot.add(toe);
    }
    foot.add(f);
    body.add(foot);
    feet.push(foot);
  }

  // ---- tail: one smooth tapered tube on four bending joints (rig-utils tailChain), finished with the spade ----
  const tail = new THREE.Group();
  tail.position.set(0, 0.3, -0.24);
  const chain = tailChain({ segs: 4, segLen: 0.11, radius: (u) => 0.088 - 0.05 * u, material: () => bodyM });
  const tailSegs: THREE.Group[] = chain.joints;
  tail.add(chain.joints[0]);
  const parent = chain.joints[3];
  const spade = cone(0.08, 0.14, bodyM, 4);
  spade.rotation.x = -Math.PI / 2;
  spade.rotation.y = Math.PI / 4;
  spade.scale.set(1, 1, 0.45);
  spade.position.z = -0.11 - 0.06;
  parent.add(spade);
  body.add(tail);

  root.add(body);

  // ---- animation state ----
  let yaw = 0;
  let bob = 0;
  let faintRoll = 0;
  let sitK = 0;
  let sleepK = 0;
  let perchK = 0;
  let hopSquash = 0;
  let flapA = 0;
  let hover = 0;
  /** anim-driven smoke puff timer in seconds, -1 when idle (the micro one lives in `tw`) */
  let smokeT = -1;
  let lastKick = '';
  let lastSmoke = '';
  let comaK = 0; // feeding: on its back, very full
  const spring = new SquashSpring();
  const tw = new MicroTwitch();
  /** one impulse per unique key (key should include the anim start / loop index) */
  const kick = (key: string, a: number) => {
    if (lastKick === key) return;
    lastKick = key;
    spring.impulse(a);
  };
  const puffSmoke = (key: string) => {
    if (lastSmoke === key) return;
    lastSmoke = key;
    smokeT = 0;
  };

  function setColor(id: string) {
    const c = COLORS.find((x) => x.id === id) ?? COLORS[0];
    bodyM.color.setHex(c.body);
    bellyM.color.setHex(c.belly);
    wingM.color.setHex(c.wing);
    hornM.color.setHex(c.horn);
    spikeM.color.setHex(c.spike);
  }

  /** A custom colour (src/shared/pet-palette.ts derivePalette). The only colour code added for custom colours. */
  function applyPalette(p: PetPalette) {
    bodyM.color.set(p.base);
    bellyM.color.set(p.belly);
    wingM.color.set(p.dark);
    hornM.color.set(p.light);
    spikeM.color.set(p.markings);
    eyes.setColors(p.eye);
  }

  function update(p: PetPose, dt: number) {
    const time = p.time * p.tempo;
    const t = p.t * p.tempo;
    const anim = aliasAnim(p.anim, OWN_FOOD_ANIMS);
    tw.fire(p.micro, time);
    if (p.micro.includes('blink')) eyes.blink();
    spring.step(dt);
    // feeding: chomp = three head dips at the treat (a little puff of smoke on the last one)
    const chomp = anim === 'chomp';
    const chompK = chomp ? chompDip(t) : 0;
    comaK = approach(comaK, anim === 'coma' ? 1 : 0, 5, dt);
    if (smokeT >= 0) {
      smokeT += dt;
      if (smokeT > 0.6) smokeT = -1;
    }
    const moving = anim === 'walk' || anim === 'run';
    const pleased = anim === 'happy' || p.pet > 0.3;
    // fly (temperament skyGlide / hover): big slow wing beats, arms and feet tucked, tail streaming, leaning in
    const flying = anim === 'fly';
    const hopFreq = anim === 'run' ? 5.5 : 3.4;
    const side = p.facing === 1 ? 1 : -1;
    /** stable id of this anim instance, so one-shot kicks fire once per play */
    const animStart = Math.round((time - t) * 10);

    // ---- choreography clocks for the recipe anims ----
    const flapT = anim === 'flap' ? t % 3 : -1;
    const flapCycle = Math.floor(t / 3);
    const puffT = anim === 'puff' ? t % 2.6 : -1;
    const puffCycle = Math.floor(t / 2.6);
    const isOff = anim === 'offended';
    const isShrug = anim === 'shrug';
    const isStretch = anim === 'stretch';

    // flap: rise 0..1.5 with a wobble, drop and land at 1.8
    let flapAir = 0;
    if (flapT >= 0) {
      flapAir = smooth(flapT / 0.35) * (flapT < 1.5 ? 1 : 1 - smooth((flapT - 1.5) / 0.3));
      if (flapT >= 1.8) kick(`flap-${animStart}-${flapCycle}`, 0.3);
    }
    const flapGlance = flapT >= 0 ? glanceAtUser(flapT, 1.9, 0.4) : 0;
    const dustOff = flapT >= 0 ? bump(phase(flapT, 2.2, 0.7)) : 0;

    // puff: head back in 2 beats (0-0.6), hold to 1.2, snap forward
    let puffBack = 0;
    let puffSnap = 0;
    if (puffT >= 0) {
      if (puffT < 0.3) puffBack = 0.5 * smooth(puffT / 0.3);
      else if (puffT < 0.6) puffBack = 0.5 + 0.5 * smooth((puffT - 0.3) / 0.3);
      else if (puffT < 1.2) puffBack = 1;
      else {
        const k = (puffT - 1.2) / 0.5;
        puffSnap = k < 0.12 ? smooth(k / 0.12) : 1 - smooth((k - 0.12) / 0.88);
        kick(`puff-${animStart}-${puffCycle}`, 0.35);
        puffSmoke(`puff-${animStart}-${puffCycle}`);
      }
    }
    const cheekPuff = puffT >= 0 ? bump(phase(puffT, 1.1, 0.35)) : 0;

    // offended: huff at 0.2, turn the back after 0.5, glance over the shoulder at 1.0
    const huff = isOff ? bump(phase(t, 0.1, 0.4)) : 0;
    if (isOff && t >= 0.2) puffSmoke(`off-${animStart}`);
    const offBack = isOff && t >= 0.5 ? 1 : 0;
    const offGlance = isOff ? glanceAtUser(t, 1.0, 0.4) : 0;

    // shrug: landing squash at 0, double flap 0.5-0.9, heroic pose from 1.0
    if (isShrug) kick(`shrug-${animStart}`, 0.3);
    const heroK = isShrug && t >= 1 ? overshoot((t - 1) / 0.45, 0.12) : 0;
    const fluff = isShrug && t >= 0.5 && t < 0.9;

    // stretch: yawn 0-0.8, wings out 0.4-1.4
    const yawnK = isStretch ? bump(phase(t, 0, 0.8)) : 0;
    const wingStretch = isStretch ? bump(phase(t, 0.4, 1.0)) : 0;

    // micro-idles
    const gRaw = tw.raw('glance', 0.4);
    const gEyes = gRaw < 0 ? 0 : bump(gRaw);
    const gHead = gRaw < 0 ? 0 : bump((gRaw - 0.15) / 0.85);
    const tailFlick = tw.k('tailTwitch', 0.25);

    let sitTarget = anim === 'sit' || anim === 'breathe' || anim === 'listen' || anim === 'think' ? 1 : 0;
    if (anim === 'faint' || comaK > 0.01) sitTarget = 0;
    const sleepTarget = anim === 'sleep' ? 1 : 0;
    sitK = approach(sitK, sitTarget, 8, dt);
    sleepK = approach(sleepK, sleepTarget, 4, dt);
    perchK = approach(perchK, anim === 'sit' ? 1 : 0, 8, dt);

    // body pose: sit = plop down on the belly, legs out front; sleep = curl, head down
    body.position.y = -0.06 * sitK - 0.12 * sleepK;
    body.position.z = -0.06 * (puffT >= 0 ? bump(phase(puffT, 1.2, 0.5)) : 0); // startled hop backwards
    body.rotation.x = 0.1 * sitK + 0.25 * sleepK - 0.08 * heroK;
    body.scale.set(1 + 0.06 * sitK + 0.1 * sleepK, 1 - 0.08 * sitK - 0.22 * sleepK + 0.05 * wingStretch, 1 + 0.05 * sleepK);

    // breathing (big round belly makes this obvious)
    const breath = anim === 'breathe' ? p.breath : Math.sin(time * (anim === 'sleep' ? 1.4 : 2.2));
    const breathAmp = anim === 'breathe' ? 0.16 : anim === 'sleep' ? 0.05 : 0.03;
    const chest = (1 + 0.05 * perchK) * (1 + 0.1 * heroK) * (1 + 0.06 * huff);
    belly.scale.set(1 + breathAmp * breath, 1.02 + breathAmp * 0.7 * breath, (0.95 + breathAmp * breath) * chest);
    if (comaK > 0) belly.scale.multiplyScalar(1 + 0.15 * comaK); // rounder belly
    plate.scale.set(0.8 + breathAmp * breath, 1, 0.55 * chest);

    // hop-walk: both feet together, crouch then stretch
    let targetY = 0;
    let stretch = 0;
    if (moving) {
      const ph = gaitCycle(p.gait); // 0..1 per hop
      const air = Math.sin(ph * Math.PI);
      targetY = air * (anim === 'run' ? 0.22 : 0.14);
      // squash just before take-off and on landing, stretch at apex
      stretch = Math.sin(ph * Math.PI * 2) * 0.12 + (ph < 0.12 || ph > 0.88 ? -0.12 : 0);
    }
    if (anim === 'happy') targetY = 0.18 + Math.sin(t * 7) * 0.06;
    if (anim === 'dance') targetY = Math.abs(Math.sin(time * 7)) * 0.12;
    if (anim === 'tailchase') targetY = Math.abs(Math.sin(time * 9)) * 0.05;
    if (p.pet > 0.3) targetY = 0.05 * p.pet + Math.sin(time * 6) * 0.03 * p.pet;
    // rise 0.06..0.17 with a wobble (the overlay canvas clips anything higher)
    if (flapT >= 0) targetY = flapAir * (0.115 + 0.04 * Math.sin(time * 13) + 0.015 * Math.sin(time * 31));
    if (puffT >= 0) targetY = 0.08 * bump(phase(puffT, 1.2, 0.3));
    if (flying) targetY = 0.04 + Math.sin(flapA) * 0.03; // each beat lifts it
    bob = flapT >= 0 || puffT >= 0 ? targetY : approach(bob, targetY, 18, dt);
    hopSquash = approach(hopSquash, stretch, 22, dt);
    root.position.y = bob;
    hover = approach(hover, anim === 'happy' || p.pet > 0.3 ? 1 : 0, 6, dt);

    // wings: slow idle flap, fast flap when excited / falling / dancing
    const fast = anim === 'happy' || anim === 'fall' || anim === 'dance' || anim === 'drag' || p.pet > 0.3 ? 1 : 0;
    let flapRate = fast ? 16 : moving ? 7 : anim === 'sleep' ? 0 : 2.2;
    let flapAmp = fast ? 0.7 : moving ? 0.35 : 0.18;
    let base = fast ? 0.35 : 0.1;
    const bigFlap = flapT >= 0 && flapT < 1.8;
    if (bigFlap) {
      flapRate = 9 * TAU;
      flapAmp = 1.0;
      base = 0.3;
    } else if (flying) {
      // big slow beats, swept back so they stay visible from the side
      flapRate = 3.2 * TAU;
      flapAmp = 1.1;
      base = 0.65;
    } else if (fluff) {
      flapRate = 5 * TAU;
      flapAmp = 0.8;
      base = 0.3;
    }
    flapA += dt * p.tempo * flapRate;
    const fold = anim === 'sleep' ? 1 : anim === 'faint' ? 0.8 : 0;
    const spread = clamp01((p.squish - 0.15) * 2); // squish: wings pop out sideways
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      const flap = Math.sin(flapA) * flapAmp;
      let rz = s * (-(base + flap) + 0.9 * fold);
      let ry = s * (-0.6 - 0.5 * fold + 0.3 * fast);
      let tz = s * (-0.25 - flap * 0.8 + 1.4 * fold);
      let rate = bigFlap || fluff || flying ? 40 : 20;
      if (flying) {
        // wings raised over the back (the membranes reach up, not out at the camera) and beating from there
        rz = s * (0.95 + Math.sin(flapA) * 0.65);
        ry = s * -1.2; // turned so the membrane faces sideways: seen from the side, not edge-on
        tz = s * (0.25 + Math.sin(flapA - 0.7) * 0.45);
      }
      if (spread > 0) {
        rz = lerp(rz, s * 0.15, spread);
        ry = lerp(ry, s * 0.1, spread);
        tz = lerp(tz, 0, spread);
        rate = 30;
      }
      if (wingStretch > 0) {
        rz = lerp(rz, s * 0.15, wingStretch);
        ry = lerp(ry, 0, wingStretch);
        tz = lerp(tz, 0, wingStretch);
      }
      if (heroK > 0) {
        rz = lerp(rz, s * 0.3, heroK);
        ry = lerp(ry, s * -0.25, heroK);
        tz = lerp(tz, s * -0.1, heroK);
      }
      if (isOff) {
        // wings swung forward and crossed like arms; after the turn one wing is raised like a cape
        rz = s * 0.25;
        ry = s * 1.25;
        tz = s * 0.9;
        if (offBack && i === 1) {
          rz = 1.5;
          ry = 0.3;
          tz = 0.4;
        }
        rate = 14;
      }
      wings[i].rotation.z = approach(wings[i].rotation.z, rz, rate, dt);
      wings[i].rotation.y = approach(wings[i].rotation.y, ry, 10, dt);
      wingTips[i].rotation.z = approach(wingTips[i].rotation.z, tz, rate, dt);
    }

    // arms: little paddle when hovering, flail when falling, wave
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      let rz = s * 0.1;
      let rx = -0.4;
      if (anim === 'fall') {
        rz = s * 1.6;
        rx = Math.sin(time * 12 + i) * 0.5;
      }
      if (anim === 'drag') {
        rz = s * 0.9;
        rx = Math.sin(time * 3 + i) * 0.2 - 0.2;
      }
      if (anim === 'happy' || hover > 0.5) {
        rz = s * (0.5 + Math.sin(time * 10 + i * Math.PI) * 0.25);
      }
      if (anim === 'dance') {
        rz = s * (0.8 + Math.sin(time * 7 + i * Math.PI) * 0.6);
        rx = -0.6;
      }
      if (anim === 'wave' && i === 1) {
        rz = 2.4 + Math.sin(time * 14) * 0.35;
        rx = -0.3;
      }
      if (anim === 'sleep') {
        rz = -s * 0.15;
        rx = -0.9;
      }
      if (anim === 'think' && i === 1) {
        rz = -1.1;
        rx = -1.6; // hand to chin
      }
      if (flying) {
        rz = s * 0.25;
        rx = -0.9;
      }
      if (flapT >= 0) {
        // arms tucked while airborne; right arm brushes the chest for the dust-off
        if (flapAir > 0) rz = s * (0.1 + 0.4 * flapAir);
        if (dustOff > 0 && i === 1) {
          rz = -0.6 * dustOff + Math.sin(time * TAU * 4.5) * 0.35 * dustOff;
          rx = -1.3 * dustOff;
        }
      }
      if (isOff) {
        rz = s * 0.9; // crossed arms
        rx = -1.4;
      }
      if (heroK > 0) {
        rz = lerp(rz, s * 0.85, heroK); // fists on hips
        rx = lerp(rx, -0.1, heroK);
      }
      if (wingStretch > 0) {
        rz = lerp(rz, s * 1.3, wingStretch);
        rx = lerp(rx, -0.2, wingStretch);
      }
      arms[i].rotation.z = approach(arms[i].rotation.z, rz, 16, dt);
      arms[i].rotation.x = approach(arms[i].rotation.x, rx, 16, dt);
    }

    // feet: tuck when airborne / dragged, splay on fall, out front when sitting
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      let rx = 0;
      let rz = 0;
      let fy = 0.09;
      if (moving) rx = -0.6 * (bob / 0.2);
      if (anim === 'drag' || anim === 'happy' || hover > 0.5) rx = -0.7 + Math.sin(time * 4 + i) * 0.1;
      if (anim === 'fall') {
        rx = -1.1;
        rz = s * 0.6;
      }
      // pose weights blend over the gait (never replace it): a weight still fading out must not freeze the hop
      if (sitK > 0) {
        rx = lerp(rx, -1.2, sitK);
        rz = lerp(rz, s * 0.5, sitK);
        fy = lerp(fy, 0.15, sitK);
      }
      if (sleepK > 0) {
        rx = lerp(rx, -1.3, sleepK);
        rz = lerp(rz, s * 0.3, sleepK);
        // the body drops 0.12 and squashes as it curls up: the feet come up with it instead of sinking through the floor
        fy = lerp(fy, 0.2, sleepK);
      }
      if (anim === 'dance') rx = Math.sin(time * 7 + i * Math.PI) * 0.6;
      if (flapAir > 0) rx = -0.8 * flapAir;
      if (flying) rx = -1.2 + Math.sin(time * 2 + i) * 0.08;
      if (heroK > 0) rz = lerp(rz, s * 0.3, heroK);
      if (comaK > 0) {
        rx = lerp(rx, -0.9 + 0.2 * Math.sin(time * 1.5 + i), comaK); // feet in the air
        rz = lerp(rz, s * 0.4, comaK);
      }
      feet[i].rotation.x = approach(feet[i].rotation.x, rx, 16, dt);
      feet[i].rotation.z = approach(feet[i].rotation.z, rz, 16, dt);
      feet[i].position.y = fy;
    }

    // tail: lazy sway, whip when excited, curl when sleeping (and around the feet when perched)
    const tailRate = pleased || anim === 'dance' ? 9 : moving ? 6 : anim === 'tailchase' ? 10 : 1.8;
    const tailAmp = pleased || anim === 'tailchase' ? 0.5 : moving ? 0.3 : 0.18;
    const curl = anim === 'sleep' ? 1 : 0.6 * perchK;
    const droop = anim === 'drag' || anim === 'fall' || flying ? 1 : 0;
    for (let i = 0; i < tailSegs.length; i++) {
      const seg = tailSegs[i];
      const ry = Math.sin(time * tailRate - i * 0.7) * tailAmp * (i === 0 ? 0.5 : 1) * 0.6 + curl * 0.55;
      const rx = i === 0 ? -0.15 + 0.5 * droop : 0.18 - 0.08 * curl + 0.12 * droop;
      seg.rotation.y = approach(seg.rotation.y, ry, 12, dt);
      seg.rotation.x = approach(seg.rotation.x, rx, 8, dt);
    }
    // tailTwitch micro: the spade flicks
    tailSegs[3].rotation.z = tailFlick * 0.6;
    spade.rotation.z = tailFlick * 0.9;

    // head
    let headYaw = 0;
    let headPitch = -0.25 * sleepK - 0.17 * perchK; // perch: chin up 10°
    let headRoll = 0;
    let headRate = 10;
    if (p.glance) {
      headYaw += p.glance.x * (0.5 + 0.5 * gHead);
      headPitch += -p.glance.y * (0.3 + 0.3 * gHead);
      headRate += 20 * gHead;
    }
    if (anim === 'think') {
      headRoll = 0.3;
      headPitch -= 0.3;
    }
    if (anim === 'listen') {
      headRoll = -0.3;
      headPitch -= 0.1;
    }
    if (anim === 'dizzy') {
      headRoll = Math.sin(time * 6) * 0.35;
      headYaw = Math.cos(time * 4) * 0.3;
    }
    if (anim === 'dance') {
      headRoll = Math.sin(time * 7) * 0.3;
      headPitch += Math.abs(Math.sin(time * 7)) * -0.15;
    }
    if (anim === 'tailchase') headYaw = -1.2;
    if (flying) headPitch += -0.2; // chin up, looking where it goes
    if (anim === 'sleep') headPitch += 0.55;
    if (anim === 'happy') headPitch += -0.1 + Math.sin(t * 7) * 0.08;
    if (p.pet > 0.05) headPitch += -0.25 * p.pet;
    if (anim === 'drag') headPitch -= 0.15;
    if (moving) headPitch += -hopSquash * 0.6;
    if (flapT >= 0) {
      if (bigFlap) {
        headPitch += -0.15 * flapAir + Math.sin(time * 13) * 0.05 * flapAir; // strained
        headRoll = Math.sin(time * 9) * 0.06 * flapAir;
      }
      if (flapGlance > 0) {
        headYaw = lerp(headYaw, -yaw, flapGlance);
        headPitch = lerp(headPitch, -0.1, flapGlance);
        headRate = 30;
      }
      if (dustOff > 0) headPitch += 0.25 * dustOff; // looks down at the brushing
    }
    if (puffT >= 0) {
      headPitch += -0.5 * puffBack + 0.6 * puffSnap;
      headRoll = 0.08 * puffBack;
      headRate = puffSnap > 0 ? 45 : 14;
    }
    if (isOff) {
      headPitch += -0.3 * huff + 0.1 * offBack; // nose in the air
      headYaw = offBack ? -side * 0.2 : 0;
      if (offGlance > 0) {
        headYaw = lerp(headYaw, side * 1.3, offGlance); // over the shoulder
        headPitch = lerp(headPitch, -0.05, offGlance);
        headRate = 30;
      }
    }
    if (heroK > 0) {
      headPitch = lerp(headPitch, -0.3, heroK); // chin up
      headYaw = lerp(headYaw, side * 0.25, heroK);
    }
    if (isStretch) {
      headPitch += -0.4 * yawnK + 0.1 * wingStretch;
      headRoll = side * 0.1 * wingStretch;
    }
    if (chomp) {
      headPitch += 0.35 + 0.3 * chompK; // nose down to the treat, three dips
      if (t > 1.0) puffSmoke(`chomp-${animStart}`);
    }
    head.rotation.y = approach(head.rotation.y, headYaw, headRate, dt);
    head.rotation.x = approach(head.rotation.x, headPitch, headRate, dt);
    head.rotation.z = approach(head.rotation.z, headRoll, headRate, dt);
    head.position.y = lerp(0.82, 0.78, sitK) - 0.12 * sleepK;
    head.position.z = 0.1 + 0.12 * sleepK;
    // puff: nose wrinkle + cheeks
    snoutPlate.scale.y = 0.5 * (1 - 0.35 * puffBack);
    snoutPlate.position.y = -0.13 + 0.02 * puffBack;
    snout.scale.set(1.25, 0.7 * (1 - 0.15 * puffBack), 0.95);
    skull.scale.set(1.05 * (1 + 0.1 * cheekPuff + 0.04 * huff), 0.95, 0.95);

    // eyes
    let eyeState: EyeState = 'open';
    if (anim === 'sleep' || anim === 'faint' || comaK > 0.5) eyeState = 'closed';
    else if (pleased || anim === 'dance' || anim === 'breathe' || (chomp && t > 1.2)) eyeState = 'happy';
    else if (anim === 'drag' || anim === 'fall' || anim === 'listen') eyeState = 'wide';
    else if (anim === 'dizzy') eyeState = 'dizzy';
    else if (p.squish > 0.25) eyeState = 'squint';
    if (bigFlap) eyeState = 'squint';
    if (puffT >= 0) eyeState = phase(puffT, 1.15, 0.35) >= 0 ? 'closed' : puffT > 0.3 && puffT < 1.2 ? 'squint' : 'open';
    if (isOff) eyeState = 'squint';
    if (isStretch) eyeState = yawnK > 0.4 ? 'closed' : t < 1.4 ? 'half' : 'open';
    const faceUser = Math.max(flapGlance, offGlance);
    let look = p.glance ? { x: p.glance.x * (1 + 0.6 * gEyes), y: p.glance.y * (1 + 0.6 * gEyes) } : null;
    if (faceUser > 0) look = { x: lerp(look?.x ?? 0, 0, faceUser), y: lerp(look?.y ?? 0, 0, faceUser) };
    // napping through a sleepy stretch or roll-over (touch.ts): it never opens its eyes
    if (p.asleep) eyeState = 'closed';
    eyes.update(dt, look, eyeState, time);
    let mouthY = pleased || anim === 'dance' ? 1.4 : anim === 'fall' ? 1.7 : 0.5;
    if (yawnK > 0) mouthY = 0.5 + 1.7 * yawnK; // yawn wide
    if (puffSnap > 0) mouthY = 0.5 + 1.2 * puffSnap;
    if (heroK > 0) mouthY = lerp(mouthY, 1.1, heroK);
    if (chompK > 0) mouthY = 0.5 + 1.8 * chompK;
    mouthLine.scale.y = mouthY;
    mouthLine.scale.x = anim === 'fall' ? 0.6 : 1;

    // smoke puff (micro or anim driven): scales up, fades and drifts up 0.1 over 0.6 s
    const sk = Math.max(tw.raw('smokePuff', 0.6), smokeT >= 0 ? smokeT / 0.6 : -1);
    if (sk >= 0) {
      smoke.visible = true;
      smoke.scale.setScalar(0.5 + 1.5 * sk);
      smoke.position.set(0.05 + 0.02 * sk, -0.04 + 0.1 * sk, 0.37 + 0.04 * sk);
      smokeM.opacity = 0.45 * (1 - sk);
    } else {
      smoke.visible = false;
    }

    // facing
    let yawTarget = p.facing === 1 ? 1.05 : -1.05;
    if (!moving && !flying && anim !== 'tailchase' && anim !== 'spin') yawTarget *= 0.3;
    if (anim === 'spin') yawTarget = yaw + dt * 11;
    if (anim === 'tailchase') yawTarget = yaw + dt * 7;
    if (offBack) yawTarget += Math.PI * side; // turns its back
    yawTarget = lerp(yawTarget, 0, faceUser);
    yaw = anim === 'spin' || anim === 'tailchase' ? yawTarget : approach(yaw, yawTarget, 7, dt);
    root.rotation.y = yaw;

    // roll / pitch / faint
    let roll = 0;
    let pitch = 0;
    if (anim === 'dance') roll = Math.sin(time * 7) * 0.2;
    if (anim === 'dizzy') roll = Math.sin(time * 5) * 0.12;
    if (anim === 'happy') roll = Math.sin(time * 3) * 0.06;
    if (anim === 'drag') {
      roll = Math.sin(time * 2.5) * 0.08;
      pitch = -0.2;
    }
    if (anim === 'fall') pitch = Math.sin(time * 4) * 0.25;
    if (moving) pitch = -hopSquash * 0.5;
    if (flying) {
      pitch = 0.3 + Math.sin(flapA) * 0.05;
      roll = Math.sin(time * 1.7) * 0.08;
    }
    if (bigFlap) {
      roll = Math.sin(time * 11) * 0.05 * flapAir;
      pitch = -0.08 * flapAir;
    }
    if (puffT >= 0) pitch = -0.12 * puffBack + 0.15 * puffSnap;
    if (heroK > 0) pitch = lerp(pitch, -0.1, heroK);
    const faintTarget = anim === 'faint' ? (t < 0.5 ? 0 : Math.PI / 2) : 0;
    faintRoll = approach(faintRoll, faintTarget, 6, dt);
    root.rotation.z = roll + faintRoll;
    root.rotation.x = pitch;
    if (anim === 'faint' && t < 0.5) root.position.y = Math.sin(t * Math.PI * 2) * 0.12 + 0.02;
    if (faintRoll > 0.3) root.position.y = 0.3 * (faintRoll / (Math.PI / 2));
    applyComa(root, comaK, 1.1);

    // squash & stretch + squish (all volume preserving)
    const sq = squishScale(p.squish, 0.85);
    const airStretch = 1 + 0.1 * flapAir;
    const sxz = sq.sxz * spring.sxz * (1 - hopSquash * 0.6) / Math.sqrt(airStretch);
    const sy = sq.sy * spring.sy * (1 + hopSquash) * airStretch;
    root.scale.set(sxz, sy, sxz);
    if (p.squishPoint && p.squish > 0.01) {
      root.rotation.z += -p.squishPoint.x * 0.25 * p.squish;
      root.rotation.x += p.squishPoint.y * 0.15 * p.squish;
    }
  }

  return {
    root,
    eyeState: () => eyes.state,
    height: 1.1,
    colors: COLORS.map((c) => ({ id: c.id, name: c.name })),
    setColor,
    applyPalette,
    update,
    mouth: mouthAnchor,
    head,
    dispose: () => disposeGroup(root),
  };
}

export const dragonRig: RigDefinition = {
  id: 'dragon',
  name: 'Pip the dragon',
  species: 'dragon',
  personality: 'tiny, proud, sneezes sparks, believes it is enormous',
  defaultColor: 'ember',
  create: createDragon,
};
