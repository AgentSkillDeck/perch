import type { PetPalette } from '../../../shared/pet-palette.js';
import * as THREE from 'three';
import type { PetPose, PetRig, RigDefinition } from './types.js';
import type { EyeState } from './rig-utils.js';
import {
  aliasAnim,
  anticipate,
  applyComa,
  approach,
  bump,
  chompDip,
  cone,
  cylinder,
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
  torus,
} from './rig-utils.js';

const COLORS = [
  { id: 'yellow', name: 'Rubber yellow', body: 0xffd23f, head: 0xffd23f, wing: 0xf5c021, bill: 0xff8a2a, feet: 0xff8a2a, ring: false },
  { id: 'white', name: 'Farm white', body: 0xfbf7ee, head: 0xfbf7ee, wing: 0xe9e2d2, bill: 0xffa040, feet: 0xffa040, ring: false },
  { id: 'mallard', name: 'Mallard', body: 0x8c6a4a, head: 0x2f8f5b, wing: 0x6d5038, bill: 0xf2c43d, feet: 0xff8a2a, ring: true },
  { id: 'pink', name: 'Bubblegum', body: 0xffa8c8, head: 0xffa8c8, wing: 0xf58fb6, bill: 0xff8a2a, feet: 0xff8a2a, ring: false },
];

const TAU = Math.PI * 2;
const OWN_FOOD_ANIMS = ['chomp', 'coma'] as const;

export function createDuck(): PetRig {
  const root = new THREE.Group();
  const bodyM = mat(COLORS[0].body, { roughness: 0.45 });
  const headM = mat(COLORS[0].head, { roughness: 0.45 });
  const wingM = mat(COLORS[0].wing, { roughness: 0.5 });
  const billM = mat(COLORS[0].bill, { roughness: 0.35 });
  const feetM = mat(COLORS[0].feet, { roughness: 0.6 });
  const darkM = mat(0x3a2a22);
  const ringM = mat(0xffffff);

  // ---- body: round, slightly longer front-to-back, with a raised tail tuft ----
  const body = new THREE.Group();
  const torso = sphere(0.32, bodyM, 1, 0.86, 1.08);
  torso.position.y = 0.42;
  body.add(torso);
  // tail tuft: a flattened cone sweeping up and back
  const tail = new THREE.Group();
  tail.position.set(0, 0.46, -0.24);
  const tuft = cone(0.12, 0.34, bodyM, 8);
  tuft.scale.set(1, 1, 0.45);
  tuft.rotation.x = -1.05;
  tuft.position.set(0, 0.1, -0.1);
  tail.add(tuft);
  body.add(tail);

  // ---- wings: flattened teardrops folded against the flanks ----
  const wings: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const w = new THREE.Group();
    w.position.set(s * 0.24, 0.5, 0.0);
    const feather = sphere(0.17, wingM, 0.32, 0.75, 1.0, 14);
    feather.position.set(s * 0.04, -0.1, -0.03);
    feather.rotation.x = 0.35;
    w.add(feather);
    w.rotation.z = s * 0.05;
    body.add(w);
    wings.push(w);
  }

  // ---- legs + webbed feet ----
  const legs: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const leg = new THREE.Group();
    leg.position.set(s * 0.12, 0.18, 0.03);
    const shin = cylinder(0.028, 0.03, 0.18, feetM, 8);
    shin.position.y = -0.09;
    // foot: flat triangular wedge pointing forward
    const foot = cone(0.11, 0.2, feetM, 3);
    foot.rotation.x = Math.PI / 2;
    foot.rotation.y = Math.PI; // flat edge at the back, point forward
    foot.scale.set(1, 1, 0.22);
    foot.position.set(0, -0.165, 0.07);
    leg.add(shin, foot);
    body.add(leg);
    legs.push(leg);
  }

  // ---- head: big and round with a wide flat bill ----
  const head = new THREE.Group();
  head.position.set(0, 0.78, 0.1);
  const skull = sphere(0.27, headM, 1, 0.98, 0.98);
  const neckRing = torus(0.17, 0.035, ringM);
  neckRing.rotation.x = Math.PI / 2;
  neckRing.position.set(0, -0.2, 0.02);
  neckRing.visible = false;
  const bill = new THREE.Group();
  bill.position.set(0, -0.04, 0.2);
  const upperBill = sphere(0.12, billM, 1.25, 0.34, 1.05, 16);
  upperBill.position.set(0, 0.01, 0.08);
  const nostrilM = mat(0xc9651a);
  for (const s of [-1, 1]) {
    const n = sphere(0.014, nostrilM, 1, 0.7, 1, 6);
    n.position.set(s * 0.045, 0.045, 0.14);
    bill.add(n);
  }
  const smileLine = torus(0.085, 0.009, darkM, Math.PI);
  smileLine.rotation.z = Math.PI;
  smileLine.rotation.x = 0.3;
  smileLine.position.set(0, -0.015, 0.165);
  smileLine.scale.set(1, 0.4, 1);
  const lowerBill = new THREE.Group();
  const lowerMesh = sphere(0.1, billM, 1.2, 0.26, 1.0, 16);
  lowerMesh.position.set(0, -0.015, 0.07);
  const tongue = sphere(0.045, mat(0xe8637a), 1, 0.4, 1.2, 8);
  tongue.position.set(0, -0.005, 0.07);
  lowerBill.add(lowerMesh, tongue);
  lowerBill.position.y = -0.02;
  bill.add(upperBill, smileLine, lowerBill);

  const eyes = new Eyes({ spacing: 0.11, radius: 0.062, pupil: 0.042, color: 0x1e1a18, y: 0.06, z: 0.215 });
  const cheekM = mat(0xff9aa6, { transparent: true, opacity: 0.6 });
  for (const s of [-1, 1]) {
    const cheek = sphere(0.045, cheekM, 1.4, 0.9, 0.5, 8);
    cheek.position.set(s * 0.185, -0.03, 0.17);
    head.add(cheek);
  }
  // a tiny curl of feathers on the crown
  const curl = cone(0.045, 0.12, headM, 8);
  curl.position.set(0.02, 0.28, -0.03);
  curl.rotation.z = -0.5;
  curl.rotation.x = -0.3;
  head.add(skull, neckRing, bill, eyes.group, curl);

  root.add(body, head);

  const mouthAnchor = new THREE.Object3D();
  mouthAnchor.position.set(0, -0.04, 0.4);
  head.add(mouthAnchor);

  // ---- animation state ----
  let yaw = 0;
  let bob = 0;
  let faintRoll = 0;
  let sitK = 0;
  let sleepK = 0;
  let loafK = 0;
  let billOpen = 0;
  let roll = 0;
  let pitch = 0;
  let lastKick = '';
  let comaK = 0; // feeding: on its back, very full
  const spring = new SquashSpring();
  const tw = new MicroTwitch();
  /** one impulse per unique key (key should include the anim start / loop index) */
  const kick = (key: string, a: number) => {
    if (lastKick === key) return;
    lastKick = key;
    spring.impulse(a);
  };

  function setColor(id: string) {
    const c = COLORS.find((x) => x.id === id) ?? COLORS[0];
    bodyM.color.setHex(c.body);
    headM.color.setHex(c.head);
    wingM.color.setHex(c.wing);
    billM.color.setHex(c.bill);
    feetM.color.setHex(c.feet);
    neckRing.visible = c.ring;
  }

  /** A custom colour (src/shared/pet-palette.ts derivePalette). The only colour code added for custom colours. */
  function applyPalette(p: PetPalette) {
    bodyM.color.set(p.base);
    headM.color.set(p.base);
    wingM.color.set(p.markings);
    billM.color.set(p.beak ?? p.nose);
    feetM.color.set(p.feet ?? p.nose);
    neckRing.visible = false;
    eyes.setColors(p.eye);
  }

  function update(p: PetPose, dt: number) {
    const time = p.time * p.tempo;
    const t = p.t * p.tempo;
    const anim = aliasAnim(p.anim, OWN_FOOD_ANIMS);
    const stare = anim === 'stare';
    // feeding: chomp = three bill dips at the treat
    const chomp = anim === 'chomp';
    const chompK = chomp ? chompDip(t) : 0;
    comaK = approach(comaK, anim === 'coma' ? 1 : 0, 5, dt);
    tw.fire(p.micro, time);
    if (p.micro.includes('blink') && !stare) eyes.blink();
    eyes.blinkEnabled = !stare;
    spring.step(dt);
    const moving = anim === 'walk' || anim === 'run';
    const stepFreq = anim === 'run' ? 12 : 7;
    const step = Math.sin(p.gait);
    const happy = anim === 'happy' || p.pet > 0.3;
    const panic = anim === 'fall' || anim === 'drag';
    // fly (temperament shortFlight): side-on, wings beating hard, feet tucked back, body leaning into the flight
    const flying = anim === 'fly';
    const side = p.facing === 1 ? 1 : -1;
    /** stable id of this anim instance, so one-shot kicks fire once per play */
    const animStart = Math.round((time - t) * 10);

    // ---- choreography clocks for the recipe anims ----
    const groomT = anim === 'groom' ? t % 3 : -1;
    const peckT = anim === 'peck' ? t % 3.4 : -1;
    const flapT = anim === 'flap' ? t % 2 : -1;
    const isOff = anim === 'offended';
    const isShrug = anim === 'shrug';
    const isStretch = anim === 'stretch';

    // groom: head into the wing 0-2.1, tail wiggle 2-2.5
    const groomIn = groomT < 0 ? 0 : groomT < 2.1 ? smooth(groomT / 0.3) : 1 - smooth((groomT - 2.1) / 0.4);
    const groomWiggle = phase(groomT, 2, 0.5);
    // peck: pitch forward to 1.8 then pop up with an overshoot, 3 pecks 2.2-2.9
    const dabble = peckT < 0 ? 0 : peckT < 1.8 ? smooth(peckT / 0.35) : 1 - overshoot((peckT - 1.8) / 0.45, 0.12);
    const pecks = phase(peckT, 2.2, 0.7);
    // flap: wind-up crouch, hop 0.2-0.6, land, tuck, glance with chest out 0.9-1.4
    const flapAir = flapT < 0 ? 0 : bump(phase(flapT, 0.2, 0.4));
    const flapAnt = flapT < 0 ? 0 : Math.min(0, anticipate(flapT, 0.03, 0.17, 0.4)); // negative during the wind-up
    const flapGlance = flapT < 0 ? 0 : glanceAtUser(flapT, 0.9, 0.5);
    const beating = flapT >= 0 && flapT < 0.9;
    if (flapT >= 0.6) kick(`flap-${animStart}-${Math.floor(t / 2)}`, 0.3);
    // offended: protest 0-0.7, then turn the back and wag the tail
    const protest = isOff && t < 0.7;
    const offBack = isOff && t >= 0.7;
    // shrug: wobble 0-0.6, composure shake 0.6-1.0, ninja pose from 1.0
    if (isShrug) kick(`shrug-${animStart}`, 0.3);
    const ninjaK = isShrug && t >= 1 ? overshoot((t - 1) / 0.35, 0.12) : 0;
    // stretch: untuck 0-0.4, left wing 0.4-0.9, right wing 0.9-1.4
    const untuck = isStretch ? 1 - smooth(t / 0.4) : 0;
    const stretchL = isStretch ? bump(phase(t, 0.4, 0.5)) : 0;
    const stretchR = isStretch ? bump(phase(t, 0.9, 0.5)) : 0;

    // micro-idles
    const gRaw = tw.raw('glance', 0.3);
    const snap = gRaw < 0 ? 0 : gRaw < 0.15 ? smooth(gRaw / 0.15) : 1 - smooth((gRaw - 0.55) / 0.45); // sharp ninja head snap
    const tailTw = tw.raw('tailTwitch', 0.5);
    const feather = tw.k('feather', 0.4);

    let sitTarget = anim === 'sit' || anim === 'breathe' || anim === 'listen' || anim === 'think' ? 1 : 0;
    if (anim === 'faint' || comaK > 0.01) sitTarget = 0;
    sitK = approach(sitK, sitTarget, 8, dt);
    sleepK = approach(sleepK, anim === 'sleep' ? 1 : 0, 4, dt);
    loafK = approach(loafK, anim === 'loaf' ? 1 : 0, 6, dt);

    // body: sit = squat down (legs vanish into feathers), sleep = flatten and tuck, loaf = fluffed ball
    let bodyY = -0.12 * sitK - 0.16 * sleepK - 0.2 * loafK + 0.15 * flapAnt;
    let bsx = 1 + 0.06 * sitK + 0.1 * sleepK;
    let bsy = 1 - 0.05 * sitK - 0.14 * sleepK;
    let bsz = 1 + 0.04 * sitK + 0.06 * sleepK;
    bsx = lerp(bsx, 1.08, loafK);
    bsy = lerp(bsy, 1.08, loafK);
    bsz = lerp(bsz, 1.08, loafK);
    bsz *= 1 + 0.06 * flapGlance; // chest out
    const fluff = 1 + 0.05 * feather;
    if (stare) {
      // hard stop: crouched 20%
      bodyY = -0.08;
      bsy = 0.9;
    }
    body.position.y = bodyY;
    body.scale.set(bsx * fluff, bsy * fluff, bsz * fluff);
    body.rotation.x = 0.1 * sitK;
    head.position.set(0, lerp(0.78, 0.64, sitK) - 0.3 * sleepK - 0.14 * loafK + 0.15 * flapAnt - (stare ? 0.08 : 0), 0.1 - 0.04 * sleepK);

    // breathing (frozen in the ninja stare)
    if (stare) {
      torso.scale.set(1, 0.86, 1.08);
    } else {
      const breath = anim === 'breathe' ? p.breath : Math.sin(time * (anim === 'sleep' ? 1.5 : 2.6));
      const breathAmp = anim === 'breathe' ? 0.14 : anim === 'sleep' ? 0.04 : 0.02;
      torso.scale.set(1 + breathAmp * breath, 0.86 + breathAmp * 0.7 * breath, 1.08 + breathAmp * breath);
    }
    if (comaK > 0) torso.scale.multiplyScalar(1 + 0.15 * comaK); // rounder belly

    // legs: waddle alternates feet forward/back; hang when dragged; splay when falling
    for (let i = 0; i < 2; i++) {
      const leg = legs[i];
      const ph = i === 0 ? 0 : Math.PI;
      let rx = 0;
      let rz = 0;
      let ly = 0.18;
      let rate = 18;
      if (moving) {
        rx = Math.sin(p.gait + ph) * (anim === 'run' ? 0.9 : 0.6);
        ly = 0.18 + Math.max(0, Math.cos(p.gait + ph)) * 0.05;
      }
      if (anim === 'drag') rx = 0.35 + Math.sin(time * 3 + i * 2) * 0.2;
      if (anim === 'fall') {
        rx = -0.5 + Math.sin(time * 18 + ph) * 0.5;
        rz = (i === 0 ? -1 : 1) * 0.5;
      }
      if (anim === 'dance') rx = Math.sin(time * 8 + ph) * 0.5;
      if (dabble > 0) {
        rx = lerp(rx, Math.sin(time * TAU * 5 + ph) * 0.8, dabble); // paddling in the air
        rate = 30;
      }
      if (flapT >= 0) {
        rx = lerp(rx, -0.6, flapAir) - flapAnt * 0.8; // knees bend in the wind-up, tuck in the air
      }
      if (flying) {
        rx = -1.1 + Math.sin(time * 3 + ph) * 0.08;
        ly = 0.2;
        rate = 12;
      }
      if (stare) rx = 0.35;
      if (ninjaK > 0 && i === 0) rx = lerp(rx, -0.5, ninjaK); // stance
      // settled (sit, sleep, loaf): the legs fold up into the body as it drops, so the webbed feet stay flat on the
      // floor, peeking out under the belly (they used to swing back 1.3-1.5 rad and stab down through the floor)
      const settle = Math.max(sitK, sleepK, loafK);
      if (settle > 0.01) {
        rx = lerp(rx, 0, settle);
        ly = lerp(ly, 0.18 + 0.12 * sitK + 0.16 * sleepK + 0.2 * loafK, settle);
      }
      if (comaK > 0) {
        rx = lerp(rx, -0.6 + 0.25 * Math.sin(time * 1.5 + i), comaK); // feet in the air
        rz = lerp(rz, (i === 0 ? -1 : 1) * 0.4, comaK);
      }
      leg.rotation.x = approach(leg.rotation.x, rx, rate, dt);
      leg.rotation.z = approach(leg.rotation.z, rz, rate, dt);
      leg.position.y = ly;
    }

    // wings: folded, flapping when happy / dancing / panicking; one waves
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      let rz = s * 0.05;
      let rx = 0;
      let rate = 16;
      if (happy) rz = s * (0.5 + Math.abs(Math.sin(time * 12)) * 0.9);
      if (anim === 'dance') rz = s * (0.6 + Math.sin(time * 8 + i * Math.PI) * 0.5);
      if (panic) rz = s * (1.0 + Math.sin(time * 26 + i) * 0.8);
      if (anim === 'spin' || anim === 'tailchase') rz = s * 0.8;
      if (anim === 'wave' && i === 1) {
        rz = 2.4 + Math.sin(time * 12) * 0.35;
        rx = 0.2;
      }
      if (anim === 'listen' || anim === 'think') rz = s * 0.0;
      if (groomT >= 0 && i === (side === 1 ? 1 : 0)) rz = s * 0.5 * groomIn; // lifts the wing it is preening
      if (dabble > 0) rz = s * 0.35 * dabble; // out for balance
      if (beating) {
        rz = s * (0.9 + Math.sin(time * TAU * 10) * 0.8);
        rate = 40;
      }
      if (flying) {
        rz = s * (1.85 + Math.sin(time * TAU * 5) * 0.95); // from out to the side up over the back, so the beat reads side-on
        rx = -0.25;
        rate = 45;
      }
      if (protest) {
        rz = s * 0.5; // wings on hips
        rx = 0.35;
      }
      if (isShrug) {
        if (t >= 0.6 && t < 1) rz = s * 0.6;
        if (ninjaK > 0) {
          rz = i === 1 ? 2.2 * ninjaK : -1.0 * ninjaK; // one wing up, the other out
          rx = i === 1 ? 0.2 : 0;
          rate = 30;
        }
      }
      if (isStretch) {
        if (i === 0) rz = lerp(rz, -2.4, stretchL);
        else rz = lerp(rz, 2.4, stretchR);
      }
      if (stare) rz = s * 0.0;
      if (sleepK > 0.01) rz = lerp(rz, 0, sleepK);
      if (loafK > 0.01) rz = lerp(rz, 0, loafK);
      wings[i].rotation.z = approach(wings[i].rotation.z, rz, rate, dt);
      wings[i].rotation.x = approach(wings[i].rotation.x, rx, rate, dt);
    }

    // tail tuft wiggles
    const tailWag = happy || anim === 'dance' ? 12 : moving ? stepFreq : 2;
    const tailAmp = happy ? 0.35 : anim === 'dance' ? 0.3 : moving ? 0.18 : 0.06;
    let tz = Math.sin(time * tailWag) * tailAmp;
    if (groomWiggle >= 0) tz = Math.sin(groomWiggle * TAU * 3) * 0.5; // 3 fast oscillations
    if (dabble > 0) tz = lerp(tz, Math.sin(time * TAU * 5) * 0.35, dabble);
    if (offBack) tz = Math.sin(time * TAU * 6) * 0.45; // wags pointedly at the user
    if (stare) tz = 0;
    if (tailTw >= 0) tz += Math.sin(tailTw * TAU * 3) * 0.4 * (1 - 0.5 * tailTw); // tailTwitch micro
    tail.rotation.z = tz;
    tail.rotation.x = -0.15 * sleepK + 0.2 * sitK - 0.2 * loafK + (anim === 'tailchase' ? Math.sin(time * 10) * 0.3 : 0);

    // head: glance + bob + tilts
    let headYaw = 0;
    let headPitch = 0;
    let headRoll = 0;
    let headZ = 0;
    let headRate = 10;
    if (p.glance && !stare) {
      headYaw = p.glance.x * (0.45 + 0.4 * snap);
      headPitch = -p.glance.y * (0.3 + 0.25 * snap);
      headRate += 50 * snap;
    }
    if (moving) {
      // pigeon-ish forward/back head bob; head stays level against the waddle roll
      headZ = Math.sin(p.gait * 2) * (anim === 'run' ? 0.05 : 0.035);
      headPitch += Math.sin(p.gait * 2 + 1) * 0.08;
      headRoll -= roll;
    }
    if (anim === 'think') {
      headRoll = 0.3;
      headPitch = -0.35;
      headYaw = 0.2;
    }
    if (anim === 'listen') {
      headRoll = -0.35;
      headPitch = -0.2;
    }
    if (anim === 'dizzy') {
      headRoll = Math.sin(time * 6) * 0.4;
      headYaw = Math.cos(time * 4) * 0.35;
    }
    if (anim === 'dance') {
      headRoll = Math.sin(time * 8) * 0.3;
      headPitch = Math.abs(Math.sin(time * 8)) * -0.15;
    }
    if (anim === 'happy') headPitch = Math.sin(t * 9) * 0.15 - 0.1;
    if (anim === 'tailchase') headYaw = -1.0;
    if (anim === 'drag') headPitch = 0.2;
    if (anim === 'fall') headPitch = -0.3 + Math.sin(time * 10) * 0.1;
    if (p.pet > 0.05) {
      headPitch += -0.25 * p.pet;
      headRoll += Math.sin(time * 6) * 0.15 * p.pet;
    }
    if (groomT >= 0) {
      headYaw = lerp(headYaw, side * 2.1, groomIn); // ~120° into the wing
      headPitch = lerp(headPitch, 0.55, groomIn);
      headRoll = lerp(headRoll, side * 0.15, groomIn);
      headZ = -0.08 * groomIn;
    }
    if (peckT >= 0) {
      headPitch = lerp(headPitch, 0.3, dabble);
      if (pecks >= 0) {
        headPitch = Math.max(0, Math.sin(pecks * Math.PI * 3)) * 0.9; // 3 rapid pecks
        headRate = 40;
      }
    }
    if (stare) {
      headYaw = 0;
      headPitch = 0;
      headRoll = 0;
      headRate = 40;
    }
    if (flapT >= 0) {
      headPitch += -0.1 * flapAir;
      if (flapGlance > 0) {
        headYaw = lerp(headYaw, -yaw, flapGlance);
        headPitch = lerp(headPitch, -0.15, flapGlance);
        headRate = 30;
      }
    }
    if (loafK > 0.01) {
      headPitch = lerp(headPitch, 0.4, loafK);
      headYaw = lerp(headYaw, side * 0.6, loafK);
    }
    if (isOff) {
      if (protest) headPitch += 0.15 + Math.sin(time * TAU * 4) * 0.03;
      else {
        headYaw = -side * 0.4;
        headPitch -= 0.1; // nose in the air
      }
    }
    if (ninjaK > 0) {
      headYaw = lerp(headYaw, 0.3, ninjaK);
      headPitch = lerp(headPitch, -0.1, ninjaK);
    }
    if (isStretch) {
      headYaw = lerp(headYaw, side * 1.2, untuck);
      headPitch = lerp(headPitch, 0.3, untuck);
      headRoll += -0.2 * stretchL + 0.2 * stretchR;
    }
    if (chomp) headPitch += 0.45 + 0.35 * chompK; // bill down to the treat, three dips
    head.rotation.y = approach(head.rotation.y, headYaw, headRate, dt);
    head.rotation.x = approach(head.rotation.x, headPitch + 0.55 * sleepK, headRate, dt);
    head.rotation.z = approach(head.rotation.z, headRoll, headRate, dt);
    head.position.z += headZ;

    // eyes + bill
    let eyeState: EyeState = 'open';
    if (anim === 'sleep' || anim === 'faint' || comaK > 0.5) eyeState = 'closed';
    else if (happy || anim === 'dance' || anim === 'breathe' || (chomp && t > 1.2)) eyeState = 'happy';
    else if (panic || anim === 'listen') eyeState = 'wide';
    else if (anim === 'dizzy') eyeState = 'dizzy';
    else if (p.squish > 0.25) eyeState = 'squint';
    if (groomT >= 0) eyeState = 'half';
    if (beating) eyeState = 'wide';
    if (loafK > 0.5) eyeState = 'half';
    if (isOff) eyeState = 'squint';
    if (ninjaK > 0) eyeState = 'squint';
    if (isStretch && t < 0.5) eyeState = 'half';
    if (stare) eyeState = 'open'; // lidless, only the pupils track the cursor
    let look = p.glance ? { x: p.glance.x * (1 + 0.5 * snap), y: p.glance.y * (1 + 0.5 * snap) } : null;
    if (flapGlance > 0) look = { x: lerp(look?.x ?? 0, 0, flapGlance), y: lerp(look?.y ?? 0, 0, flapGlance) };
    // napping through a sleepy stretch or roll-over (touch.ts): it never opens its eyes
    if (p.asleep) eyeState = 'closed';
    eyes.update(dt, look, eyeState, time);
    let openTarget = 0;
    let billRate = 14;
    if (panic) openTarget = 0.6 + Math.sin(time * 20) * 0.15;
    else if (anim === 'happy') openTarget = 0.35;
    else if (anim === 'dance') openTarget = 0.2 + Math.abs(Math.sin(time * 8)) * 0.15;
    else if (anim === 'dizzy') openTarget = 0.15;
    if (groomT >= 0 && groomT < 2) {
      openTarget = (0.15 + Math.sin(time * TAU * 6) * 0.15) * groomIn; // nibbles at 6 Hz
      billRate = 40;
    }
    if (pecks >= 0) openTarget = Math.max(0, Math.sin(pecks * Math.PI * 3)) * 0.25;
    if (protest) {
      openTarget = 0.5 + Math.sin(time * TAU * 4) * 0.2; // loud about it
      billRate = 40;
    }
    if (isStretch && t < 0.5) openTarget = 0.3 * untuck; // yawn
    if (chompK > 0) {
      openTarget = 0.55 * chompK;
      billRate = 30;
    }
    billOpen = approach(billOpen, openTarget, billRate, dt);
    lowerBill.rotation.x = billOpen;
    smileLine.visible = billOpen < 0.1;

    // whole-body motion
    let targetY = 0;
    if (moving) targetY = Math.abs(Math.sin(p.gait)) * (anim === 'run' ? 0.06 : 0.025);
    if (anim === 'happy') targetY = Math.abs(Math.sin(t * 9)) * 0.16;
    if (anim === 'dance') targetY = Math.abs(Math.sin(time * 8)) * 0.1;
    if (p.pet > 0.3) targetY = Math.abs(Math.sin(time * 7)) * 0.03;
    if (flapT >= 0) targetY = 0.15 * flapAir;
    if (flying) targetY = 0.05 + Math.sin(time * TAU * 5) * 0.025; // each wing beat lifts it a touch
    bob = flapT >= 0 || stare ? targetY : approach(bob, targetY, 20, dt);
    root.position.y = bob;

    // facing / spin
    let yawTarget = p.facing === 1 ? 1.05 : -1.05;
    if (!moving && !flying && anim !== 'tailchase' && anim !== 'spin') yawTarget *= 0.3;
    if (anim === 'spin') yawTarget = yaw + dt * 11;
    if (anim === 'tailchase') yawTarget = yaw + dt * 7;
    if (offBack) yawTarget += Math.PI * side; // turns its back
    yawTarget = lerp(yawTarget, 0, flapGlance);
    yaw = anim === 'spin' || anim === 'tailchase' ? yawTarget : approach(yaw, yawTarget, 7, dt);
    root.rotation.y = yaw;

    // roll / pitch: waddle, dance sway, dizzy, drag/fall
    let rollT = 0;
    let pitchT = 0;
    if (moving) rollT = step * (anim === 'run' ? 0.1 : 0.15);
    if (anim === 'dance') rollT = Math.sin(time * 8) * 0.2;
    if (anim === 'dizzy') rollT = Math.sin(time * 5) * 0.14;
    if (anim === 'drag') {
      rollT = Math.sin(time * 2.5) * 0.1;
      pitchT = -0.3;
    }
    if (anim === 'fall') {
      pitchT = Math.sin(time * 4) * 0.25;
      rollT = Math.cos(time * 3) * 0.15;
    }
    if (anim === 'run') pitchT = 0.12;
    if (flying) {
      pitchT = 0.28 + Math.sin(time * TAU * 5) * 0.04;
      rollT = Math.sin(time * 2.2) * 0.06;
    }
    if (p.pet > 0.3) rollT = Math.sin(time * 7) * 0.08 * p.pet;
    if (isOff) pitchT = protest ? 0.25 : 0.05;
    if (stare) pitchT = 0.1;
    if (flapT >= 0) pitchT = -0.1 * flapGlance;
    roll = approach(roll, rollT, 14, dt);
    pitch = approach(pitch, pitchT, 10, dt);
    if (peckT >= 0) pitch = 1.22 * dabble; // ~70° forward, tail up; direct so the overshoot reads
    if (isShrug) {
      if (t < 0.6) roll = Math.sin(t * TAU * 2.5) * 0.35 * (1 - t / 0.6); // rights itself with a wobble
      else if (t < 1) roll = Math.sin(time * TAU * 14) * 0.08; // composure shake
    }
    const faintTarget = anim === 'faint' ? (t < 0.5 ? 0 : Math.PI / 2) : 0;
    faintRoll = approach(faintRoll, faintTarget, 6, dt);
    root.rotation.z = roll + faintRoll;
    root.rotation.x = pitch;
    if (anim === 'faint' && t < 0.5) root.position.y = Math.sin(t * Math.PI * 2) * 0.12 + 0.02;
    if (faintRoll > 0.3) root.position.y = 0.1 * (faintRoll / (Math.PI / 2));
    applyComa(root, comaK, 1.08);

    // squash & stretch + squish (volume preserving)
    const sq = squishScale(p.squish, 0.85);
    const airStretch = 1 + 0.1 * flapAir;
    const sxz = (sq.sxz * spring.sxz) / Math.sqrt(airStretch);
    const sy = sq.sy * spring.sy * airStretch;
    root.scale.set(sxz, sy, sxz);
    if (p.squishPoint && p.squish > 0.01) {
      root.rotation.z += -p.squishPoint.x * 0.25 * p.squish;
      root.rotation.x += p.squishPoint.y * 0.15 * p.squish;
    }
  }

  return {
    root,
    eyeState: () => eyes.state,
    height: 1.08,
    colors: COLORS.map((c) => ({ id: c.id, name: c.name })),
    setColor,
    applyPalette,
    update,
    mouth: mouthAnchor,
    head,
    dispose: () => disposeGroup(root),
  };
}

export const duckRig: RigDefinition = {
  id: 'duck',
  name: 'Gerald the duck',
  species: 'duck',
  personality: 'easily startled, very loud about it, convinced it is a ninja',
  defaultColor: 'yellow',
  create: createDuck,
};
