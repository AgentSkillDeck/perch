import * as THREE from 'three';
import type { PetPose, PetRig, RigDefinition } from './types.js';
import { approach, capsule, cone, disposeGroup, Eyes, lerp, mat, sphere, torus } from './rig-utils.js';

const COLORS = [
  { id: 'corgi', name: 'Corgi', body: 0xe8923a, white: 0xfff6ea, marking: 0xd3782a, ear: 0xf4b4a4 },
  { id: 'tricolor', name: 'Tricolour', body: 0x4a2f26, white: 0xfbf5ec, marking: 0xd3904a, ear: 0xd3904a },
  { id: 'cream', name: 'Cream', body: 0xf3dfb9, white: 0xfffaf0, marking: 0xdcc091, ear: 0xf4b4a4 },
  { id: 'black', name: 'Black', body: 0x2b2728, white: 0xf4efe8, marking: 0x4a4345, ear: 0xc48f93 },
];

export function createDog(): PetRig {
  const root = new THREE.Group();
  const bodyM = mat(COLORS[0].body);
  const whiteM = mat(COLORS[0].white);
  const markM = mat(COLORS[0].marking);
  const earM = mat(COLORS[0].ear);
  const darkM = mat(0x2a2320, { roughness: 0.4 });
  const tongueM = mat(0xf27a92, { roughness: 0.45 });
  const cheekM = mat(0xf7a6a0, { transparent: true, opacity: 0.55 });

  // ---- body: long loaf, front + wiggling rear ----
  const body = new THREE.Group();
  const torso = sphere(0.3, bodyM, 1, 0.85, 1.3);
  torso.position.set(0, 0.36, 0.06);
  const chest = sphere(0.26, whiteM, 0.92, 0.62, 1.25);
  chest.position.set(0, 0.26, 0.12);
  body.add(torso, chest);

  const rear = new THREE.Group();
  rear.position.set(0, 0.36, -0.26);
  const haunch = sphere(0.3, bodyM, 1.04, 0.92, 1);
  const haunchBelly = sphere(0.24, whiteM, 0.9, 0.65, 0.9);
  haunchBelly.position.set(0, -0.1, 0.02);
  rear.add(haunch, haunchBelly);
  body.add(rear);

  // ---- head ----
  const head = new THREE.Group();
  head.position.set(0, 0.74, 0.34);
  const skull = sphere(0.28, bodyM, 1.08, 0.96, 0.96);
  const muzzle = sphere(0.15, whiteM, 1.25, 0.8, 0.95);
  muzzle.position.set(0, -0.09, 0.2);
  const blaze = sphere(0.07, whiteM, 0.75, 2.1, 0.5);
  blaze.position.set(0, 0.07, 0.235);
  const nose = sphere(0.045, darkM, 1.25, 0.85, 0.8, 10);
  nose.position.set(0, -0.04, 0.345);
  const mouthLine = torus(0.05, 0.011, darkM, Math.PI);
  mouthLine.rotation.z = Math.PI;
  mouthLine.position.set(0, -0.105, 0.33);
  mouthLine.scale.y = 0.5;
  const eyes = new Eyes({ spacing: 0.12, radius: 0.064, pupil: 0.042, y: 0.04, z: 0.225 });
  // brow dots
  for (const s of [-1, 1]) {
    const brow = sphere(0.035, markM, 1.3, 0.7, 0.5, 8);
    brow.position.set(s * 0.12, 0.14, 0.225);
    head.add(brow);
    const cheek = sphere(0.045, cheekM, 1.4, 0.9, 0.5, 8);
    cheek.position.set(s * 0.2, -0.06, 0.18);
    head.add(cheek);
  }
  // ears: big triangles, slightly floppy
  const ears: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const ear = new THREE.Group();
    ear.position.set(s * 0.2, 0.2, -0.04);
    const outer = cone(0.11, 0.3, bodyM, 4);
    outer.rotation.y = Math.PI / 4;
    outer.scale.z = 0.55;
    outer.position.y = 0.12;
    const inner = cone(0.065, 0.2, earM, 4);
    inner.rotation.y = Math.PI / 4;
    inner.scale.z = 0.5;
    inner.position.set(0, 0.1, 0.035);
    ear.add(outer, inner);
    ear.rotation.z = -s * 0.4;
    head.add(ear);
    ears.push(ear);
  }
  // tongue: hinged under the muzzle
  const tongue = new THREE.Group();
  tongue.position.set(0, -0.14, 0.28);
  const tongueMesh = sphere(0.045, tongueM, 0.85, 0.35, 1.5, 10);
  tongueMesh.position.set(0, -0.015, 0.05);
  tongue.add(tongueMesh);
  head.add(skull, muzzle, blaze, nose, mouthLine, eyes.group, tongue);
  body.add(head);

  const mouthAnchor = new THREE.Object3D();
  mouthAnchor.position.set(0, -0.1, 0.38);
  head.add(mouthAnchor);

  // ---- legs: stubby ----
  const legs: THREE.Group[] = [];
  const legPos: [number, number][] = [
    [-0.17, 0.26],
    [0.17, 0.26],
    [-0.17, -0.3],
    [0.17, -0.3],
  ];
  legPos.forEach(([x, z], i) => {
    const leg = new THREE.Group();
    leg.position.set(x, 0.2, z);
    const upper = capsule(0.07, 0.08, i < 2 ? whiteM : bodyM);
    upper.position.y = -0.07;
    const paw = sphere(0.08, whiteM, 1, 0.65, 1.15, 10);
    paw.position.set(0, -0.15, 0.02);
    leg.add(upper, paw);
    legs.push(leg);
    if (i < 2) body.add(leg);
    else {
      leg.position.set(x, -0.16, -0.04);
      rear.add(leg);
    }
  });

  // ---- tail nub: pivot so it can wag and helicopter ----
  const tail = new THREE.Group();
  tail.position.set(0, 0.2, -0.28);
  const tailSpin = new THREE.Group();
  const nub = sphere(0.075, whiteM, 1, 1, 1.2, 10);
  nub.position.set(0, 0.06, -0.06);
  const nubBase = sphere(0.06, bodyM, 1, 1, 1, 10);
  nubBase.position.set(0, 0.02, -0.01);
  tailSpin.add(nub, nubBase);
  tail.add(tailSpin);
  rear.add(tail);

  root.add(body);

  // ---- animation state ----
  let yaw = 0;
  let bob = 0;
  let faintRoll = 0;
  let sitK = 0;
  let sleepK = 0;
  let tailSpinA = 0;
  let tongueK = 1;
  let wiggleK = 0;

  function setColor(id: string) {
    const c = COLORS.find((x) => x.id === id) ?? COLORS[0];
    bodyM.color.setHex(c.body);
    whiteM.color.setHex(c.white);
    markM.color.setHex(c.marking);
    earM.color.setHex(c.ear);
  }

  function update(p: PetPose, dt: number) {
    const t = p.t;
    const time = p.time;
    const anim = p.anim;
    const moving = anim === 'walk' || anim === 'run';
    const legFreq = anim === 'run' ? 12 : 7;
    const legAmp = anim === 'run' ? 0.95 : 0.6;
    const pleased = anim === 'happy' || p.pet > 0.3;

    let sitTarget = anim === 'sit' || anim === 'breathe' || anim === 'listen' || anim === 'think' ? 1 : 0;
    if (anim === 'faint') sitTarget = 0;
    const sleepTarget = anim === 'sleep' ? 1 : 0;
    sitK = approach(sitK, sitTarget, 8, dt);
    sleepK = approach(sleepK, sleepTarget, 4, dt);

    // body pose: sit = front up, rear planted; sleep = flat pancake (corgi sploot)
    body.rotation.x = -0.45 * sitK;
    body.position.y = 0.08 * sitK - 0.14 * sleepK;
    body.position.z = 0.1 * sitK;
    body.scale.set(1 + 0.08 * sleepK, 1 - 0.28 * sleepK, 1 + 0.06 * sleepK);
    rear.position.y = 0.36 - 0.02 * sitK;
    rear.scale.set(1 + 0.12 * sitK, 1 - 0.1 * sitK, 1);

    // breathing
    const breath = anim === 'breathe' ? p.breath : Math.sin(time * (anim === 'sleep' ? 1.5 : 2.6));
    const breathAmp = anim === 'breathe' ? 0.14 : anim === 'sleep' ? 0.04 : 0.025;
    torso.scale.set(1 + breathAmp * breath, 0.85 + breathAmp * 0.8 * breath, 1.3 + breathAmp * breath);

    // butt wiggle
    const wiggleTarget = moving ? 1 : pleased || anim === 'dance' ? 0.7 : 0;
    wiggleK = approach(wiggleK, wiggleTarget, 8, dt);
    const wf = moving ? legFreq : 9;
    rear.rotation.y = Math.sin(time * wf) * 0.22 * wiggleK;
    rear.rotation.z = Math.cos(time * wf) * 0.14 * wiggleK;
    rear.rotation.x = 0.35 * sitK;

    // legs
    for (let i = 0; i < 4; i++) {
      const leg = legs[i];
      const phase = i === 0 || i === 3 ? 0 : Math.PI;
      let rx = 0;
      let rz = 0;
      if (moving) rx = Math.sin(time * legFreq + phase) * legAmp;
      if (anim === 'drag') rx = Math.sin(time * 3 + i) * 0.25 + (i < 2 ? 0.5 : -0.3);
      if (anim === 'fall') {
        rx = i < 2 ? -1 : 1;
        rz = (i % 2 ? 1 : -1) * 0.6;
      }
      if (sitK > 0 && i >= 2) rx = -1.4 * sitK;
      if (sitK > 0 && i < 2) rx = 0.45 * sitK;
      if (sleepK > 0) {
        rx = (i < 2 ? -1.2 : 1.3) * sleepK;
        rz = (i % 2 ? 1 : -1) * 0.5 * sleepK;
      }
      if (anim === 'wave' && i === 1) {
        rx = -2.1;
        rz = 0.75 + Math.sin(time * 14) * 0.35;
      }
      if (anim === 'dance') rx = Math.sin(time * 8 + phase) * 0.7;
      if (anim === 'happy') rx = Math.sin(t * 9 + phase) * 0.5;
      leg.rotation.x = approach(leg.rotation.x, rx, 18, dt);
      leg.rotation.z = approach(leg.rotation.z, rz, 18, dt);
    }

    // tail: wag normally, helicopter when pleased
    const heli = pleased || anim === 'dance' ? 1 : 0;
    if (heli) {
      tailSpinA += dt * 22;
      tailSpin.rotation.z = tailSpinA;
      tailSpin.rotation.y = 0;
    } else {
      tailSpin.rotation.z = approach(tailSpin.rotation.z, 0, 10, dt);
      const wag = moving ? 9 : anim === 'tailchase' ? 12 : 2.5;
      const amp = anim === 'sleep' || anim === 'faint' ? 0.05 : moving ? 0.45 : 0.25;
      tailSpin.rotation.y = Math.sin(time * wag) * amp;
    }
    let tailPitch = anim === 'sleep' || anim === 'faint' ? -0.6 : anim === 'drag' || anim === 'fall' ? -0.9 : 0.2;
    if (anim === 'tailchase') tailPitch = 0.9;
    tail.rotation.x = approach(tail.rotation.x, tailPitch, 8, dt);

    // tongue: out most of the time, in when sleeping / thinking / squished
    const tongueTarget =
      anim === 'sleep' || anim === 'think' || anim === 'faint' || p.squish > 0.3 ? 0 : anim === 'listen' || anim === 'sit' ? 0.4 : 1;
    tongueK = approach(tongueK, tongueTarget, 8, dt);
    const pant = moving || pleased || anim === 'tailchase' ? Math.sin(time * 16) * 0.08 : Math.sin(time * 4) * 0.03;
    tongue.scale.set(1, Math.max(0.01, tongueK), Math.max(0.01, tongueK));
    tongue.rotation.x = 0.25 + pant;

    // ears: perk when listening, flop back when moving fast, droop when sad/sleep
    const perk = anim === 'listen' || anim === 'think' ? 1 : 0;
    const flop = anim === 'run' || anim === 'fall' || anim === 'drag' ? 1 : 0;
    const droop = anim === 'sleep' || anim === 'faint' || anim === 'dizzy' || p.squish > 0.3 ? 1 : 0;
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      let rz = -s * (0.4 - 0.2 * perk + 0.5 * droop);
      let rx = -0.1 * perk + 0.9 * flop * -1 + 0.3 * droop;
      if (moving && !flop) rx += Math.sin(time * legFreq + i) * 0.12;
      if (anim === 'happy' || anim === 'dance') rz += Math.sin(time * 9 + i * Math.PI) * 0.12;
      ears[i].rotation.z = approach(ears[i].rotation.z, rz, 10, dt);
      ears[i].rotation.x = approach(ears[i].rotation.x, rx, 10, dt);
    }

    // head: glance + tilts. Counter the body's sit tilt so the head stays level.
    let headYaw = 0;
    let headPitch = 0.45 * sitK;
    let headRoll = 0;
    if (p.glance) {
      headYaw += p.glance.x * 0.5;
      headPitch += -p.glance.y * 0.3;
    }
    if (anim === 'think') {
      headRoll = 0.3;
      headPitch -= 0.3;
    }
    if (anim === 'listen') {
      headRoll = -0.35;
      headPitch -= 0.1;
    }
    if (anim === 'dizzy') {
      headRoll = Math.sin(time * 6) * 0.35;
      headYaw = Math.cos(time * 4) * 0.3;
    }
    if (anim === 'dance') {
      headRoll = Math.sin(time * 8) * 0.3;
      headPitch += Math.abs(Math.sin(time * 8)) * -0.2;
    }
    if (anim === 'tailchase') headYaw = -1.2;
    if (anim === 'happy') headPitch += Math.sin(t * 9) * 0.1;
    if (p.pet > 0.05) headPitch += -0.25 * p.pet;
    if (anim === 'sleep') headPitch += 0.55;
    if (anim === 'drag') headPitch -= 0.2;
    head.rotation.y = approach(head.rotation.y, headYaw, 10, dt);
    head.rotation.x = approach(head.rotation.x, headPitch, 10, dt);
    head.rotation.z = approach(head.rotation.z, headRoll, 10, dt);
    head.position.y = lerp(0.74, 0.7, sitK) - 0.1 * sleepK;
    head.position.z = lerp(0.34, 0.3, sitK) + 0.08 * sleepK;

    // eyes
    let eyeState: Parameters<Eyes['update']>[2] = 'open';
    if (anim === 'sleep' || anim === 'faint') eyeState = 'closed';
    else if (pleased || anim === 'dance' || anim === 'breathe') eyeState = 'happy';
    else if (anim === 'drag' || anim === 'fall' || anim === 'listen') eyeState = 'wide';
    else if (anim === 'dizzy') eyeState = 'dizzy';
    else if (p.squish > 0.25) eyeState = 'squint';
    eyes.update(dt, p.glance, eyeState, time);
    mouthLine.scale.y = pleased ? 1.4 : anim === 'fall' ? 1.6 : 0.5;

    // whole-body motion
    let targetY = 0;
    if (moving) targetY = Math.abs(Math.sin(time * legFreq)) * (anim === 'run' ? 0.07 : 0.03);
    if (anim === 'happy') targetY = Math.abs(Math.sin(t * 9)) * 0.16;
    if (anim === 'dance') targetY = Math.abs(Math.sin(time * 8)) * 0.1;
    if (p.pet > 0.3) targetY = Math.abs(Math.sin(time * 9)) * 0.04 * p.pet;
    bob = approach(bob, targetY, 20, dt);
    root.position.y = bob;

    // facing
    let yawTarget = p.facing === 1 ? 0.75 : -0.75;
    if (!moving && anim !== 'tailchase' && anim !== 'spin') yawTarget *= 0.4;
    if (anim === 'spin') yawTarget = yaw + dt * 11;
    if (anim === 'tailchase') yawTarget = yaw + dt * 7.5;
    yaw = anim === 'spin' || anim === 'tailchase' ? yawTarget : approach(yaw, yawTarget, 7, dt);
    root.rotation.y = yaw;

    // roll / pitch / faint
    let roll = 0;
    let pitch = 0;
    if (anim === 'dance') roll = Math.sin(time * 8) * 0.18;
    if (anim === 'dizzy') roll = Math.sin(time * 5) * 0.12;
    if (anim === 'run') pitch = -0.08;
    if (anim === 'drag') {
      roll = Math.sin(time * 2.5) * 0.08;
      pitch = -0.3;
    }
    if (anim === 'fall') pitch = Math.sin(time * 4) * 0.2;
    if (anim === 'tailchase') pitch = 0.1;
    const faintTarget = anim === 'faint' ? (t < 0.5 ? 0 : Math.PI / 2) : 0;
    faintRoll = approach(faintRoll, faintTarget, 6, dt);
    root.rotation.z = roll + faintRoll;
    root.rotation.x = pitch;
    if (anim === 'faint' && t < 0.5) root.position.y = Math.sin(t * Math.PI * 2) * 0.12 + 0.02;
    if (faintRoll > 0.3) root.position.y = 0.3 * (faintRoll / (Math.PI / 2));

    // squish
    const sq = p.squish;
    const sx = 1 + 0.45 * sq;
    const sy = 1 - 0.5 * sq;
    root.scale.set(sx, sy, sx);
    if (p.squishPoint && sq > 0.01) {
      root.rotation.z += -p.squishPoint.x * 0.25 * sq;
      root.rotation.x += p.squishPoint.y * 0.15 * sq;
    }
  }

  return {
    root,
    height: 1.05,
    colors: COLORS.map((c) => ({ id: c.id, name: c.name })),
    setColor,
    update,
    mouth: mouthAnchor,
    dispose: () => disposeGroup(root),
  };
}

export const dogRig: RigDefinition = {
  id: 'dog',
  name: 'Biscuit the dog',
  species: 'dog',
  personality: 'enthusiastic, loyal, thinks every noise is a visitor, would die for a sock',
  defaultColor: 'corgi',
  create: createDog,
};
