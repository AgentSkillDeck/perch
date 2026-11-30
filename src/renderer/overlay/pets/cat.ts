import * as THREE from 'three';
import type { PetPose, PetRig, RigDefinition } from './types.js';
import { approach, box, capsule, cone, disposeGroup, Eyes, lerp, mat, sphere, torus } from './rig-utils.js';

const COLORS = [
  { id: 'orange', name: 'Orange tabby', body: 0xf0953c, belly: 0xfbe2bd, stripe: 0xc56a1f, ear: 0xf7b6a3 },
  { id: 'grey', name: 'Grey', body: 0x9aa1ad, belly: 0xe8ebef, stripe: 0x6e7580, ear: 0xf2b4b4 },
  { id: 'black', name: 'Black', body: 0x3a3740, belly: 0x6c6878, stripe: 0x2a2730, ear: 0xd79aa0 },
  { id: 'cream', name: 'Cream', body: 0xf5e2c3, belly: 0xfff8ea, stripe: 0xd9bb8d, ear: 0xf7b6a3 },
  { id: 'calico', name: 'Calico', body: 0xf4efe6, belly: 0xffffff, stripe: 0xe38a3c, ear: 0xf7b6a3 },
];

export function createCat(): PetRig {
  const root = new THREE.Group();
  const bodyM = mat(COLORS[0].body);
  const bellyM = mat(COLORS[0].belly);
  const stripeM = mat(COLORS[0].stripe);
  const earM = mat(COLORS[0].ear);
  const noseM = mat(0xf27f9a, { roughness: 0.4 });
  const darkM = mat(0x2a2320);

  // ---- body (chubby loaf) ----
  const body = new THREE.Group();
  const torso = sphere(0.34, bodyM, 1, 0.82, 1.12);
  torso.position.y = 0.36;
  const belly = sphere(0.26, bellyM, 1, 0.6, 0.9);
  belly.position.set(0, 0.28, 0.1);
  body.add(torso, belly);
  // stripes on the back: three thin rings
  for (let i = -1; i <= 1; i++) {
    const ring = torus(0.3, 0.035, stripeM, Math.PI);
    ring.rotation.x = Math.PI / 2;
    ring.rotation.z = 0;
    ring.position.set(0, 0.44, i * 0.17);
    ring.scale.set(1, 1.1, 0.75);
    body.add(ring);
  }

  // ---- head ----
  const head = new THREE.Group();
  head.position.set(0, 0.7, 0.24);
  const skull = sphere(0.27, bodyM, 1.08, 0.95, 0.95);
  const muzzle = sphere(0.14, bellyM, 1.3, 0.75, 0.8);
  muzzle.position.set(0, -0.07, 0.2);
  const nose = sphere(0.035, noseM, 1.2, 0.8, 0.8, 8);
  nose.position.set(0, -0.02, 0.33);
  const mouth = torus(0.045, 0.012, darkM, Math.PI);
  mouth.rotation.z = Math.PI;
  mouth.position.set(0, -0.08, 0.31);
  mouth.scale.y = 0.6;
  const eyes = new Eyes({ spacing: 0.11, radius: 0.062, pupil: 0.038, color: 0x2a4d2a, y: 0.05, z: 0.22 });
  const cheekM = mat(0xf7a6a0, { transparent: true, opacity: 0.55 });
  for (const s of [-1, 1]) {
    const cheek = sphere(0.045, cheekM, 1.4, 0.9, 0.5, 8);
    cheek.position.set(s * 0.17, -0.04, 0.2);
    head.add(cheek);
  }
  const ears: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const ear = new THREE.Group();
    ear.position.set(s * 0.17, 0.2, -0.02);
    const outer = cone(0.09, 0.19, bodyM, 4);
    outer.rotation.y = Math.PI / 4;
    const inner = cone(0.05, 0.12, earM, 4);
    inner.rotation.y = Math.PI / 4;
    inner.position.set(0, -0.015, 0.03);
    ear.add(outer, inner);
    ear.rotation.z = -s * 0.25;
    head.add(ear);
    ears.push(ear);
  }
  const whiskerM = mat(0xfff5e6, { roughness: 0.9 });
  for (const s of [-1, 1]) {
    for (let i = 0; i < 2; i++) {
      const w = box(0.2, 0.008, 0.008, whiskerM);
      w.position.set(s * 0.2, -0.05 - i * 0.03, 0.26);
      w.rotation.z = s * (0.15 - i * 0.3);
      head.add(w);
    }
  }
  head.add(skull, muzzle, nose, mouth, eyes.group);

  // ---- legs ----
  const legs: THREE.Group[] = [];
  const legPos: [number, number][] = [
    [-0.18, 0.2],
    [0.18, 0.2],
    [-0.18, -0.2],
    [0.18, -0.2],
  ];
  for (const [x, z] of legPos) {
    const leg = new THREE.Group();
    leg.position.set(x, 0.22, z);
    const upper = capsule(0.075, 0.12, bodyM);
    upper.position.y = -0.08;
    const paw = sphere(0.085, bellyM, 1, 0.7, 1.1, 10);
    paw.position.set(0, -0.2, 0.02);
    leg.add(upper, paw);
    legs.push(leg);
    body.add(leg);
  }

  // ---- tail (chain) ----
  const tail = new THREE.Group();
  tail.position.set(0, 0.42, -0.36);
  const tailSegs: THREE.Group[] = [];
  let parent: THREE.Object3D = tail;
  for (let i = 0; i < 6; i++) {
    const seg = new THREE.Group();
    const s = sphere(0.062 - i * 0.004, i % 2 ? stripeM : bodyM, 1, 1, 1, 10);
    s.position.y = 0.06;
    seg.add(s);
    seg.position.y = i === 0 ? 0 : 0.1;
    parent.add(seg);
    parent = seg;
    tailSegs.push(seg);
  }
  body.add(tail);

  root.add(body, head);

  const mouthAnchor = new THREE.Object3D();
  mouthAnchor.position.set(0, -0.08, 0.36);
  head.add(mouthAnchor);

  // ---- animation state ----
  let yaw = 0;
  let bob = 0;
  let faintRoll = 0;
  let sitK = 0;
  let sleepK = 0;

  function setColor(id: string) {
    const c = COLORS.find((x) => x.id === id) ?? COLORS[0];
    bodyM.color.setHex(c.body);
    bellyM.color.setHex(c.belly);
    stripeM.color.setHex(c.stripe);
    earM.color.setHex(c.ear);
  }

  function update(p: PetPose, dt: number) {
    const t = p.t;
    const time = p.time;
    const anim = p.anim;
    const moving = anim === 'walk' || anim === 'run';
    const legFreq = anim === 'run' ? 11 : 6.5;
    const legAmp = anim === 'run' ? 0.9 : 0.55;

    // targets
    let sitTarget = anim === 'sit' || anim === 'breathe' || anim === 'listen' || anim === 'think' ? 1 : 0;
    const sleepTarget = anim === 'sleep' ? 1 : 0;
    if (anim === 'faint') sitTarget = 0;
    sitK = approach(sitK, sitTarget, 8, dt);
    sleepK = approach(sleepK, sleepTarget, 4, dt);

    // body pose: sit = tilt torso back & raise front, sleep = flatten
    body.rotation.x = -0.55 * sitK;
    body.position.y = 0.1 * sitK - 0.12 * sleepK;
    body.scale.set(1 + 0.1 * sleepK, 1 - 0.3 * sleepK, 1 + 0.08 * sleepK);
    head.position.set(0, lerp(0.7, 0.82, sitK) - 0.3 * sleepK, lerp(0.24, 0.16, sitK) + 0.12 * sleepK);
    head.rotation.x = 0.5 * sleepK;

    // breathing
    const breath = anim === 'breathe' ? p.breath : Math.sin(time * (anim === 'sleep' ? 1.6 : 2.4));
    const breathAmp = anim === 'breathe' ? 0.16 : anim === 'sleep' ? 0.04 : 0.025;
    torso.scale.set(1 + breathAmp * breath, 0.82 + breathAmp * 0.8 * breath, 1.12 + breathAmp * breath);

    // legs
    for (let i = 0; i < 4; i++) {
      const leg = legs[i];
      const phase = i === 0 || i === 3 ? 0 : Math.PI;
      let rx = 0;
      let rz = 0;
      if (moving) rx = Math.sin(time * legFreq + phase) * legAmp;
      if (anim === 'drag') rx = Math.sin(time * 3 + i) * 0.25 + 0.3;
      if (anim === 'fall') {
        rx = i < 2 ? -0.9 : 0.9;
        rz = (i % 2 ? 1 : -1) * 0.5;
      }
      if (sitK > 0 && i >= 2) rx = -1.2 * sitK; // back legs tuck
      if (sitK > 0 && i < 2) rx = 0.35 * sitK;
      if (sleepK > 0) rx = (i < 2 ? -1.3 : 1.2) * sleepK;
      if (anim === 'wave' && i === 1) {
        rx = -2.2;
        rz = Math.sin(time * 14) * 0.35 - 0.3;
      }
      if (anim === 'dance') rx = Math.sin(time * 8 + phase) * 0.6;
      leg.rotation.x = approach(leg.rotation.x, rx, 18, dt);
      leg.rotation.z = approach(leg.rotation.z, rz, 18, dt);
    }

    // tail
    let tailBase = anim === 'sleep' ? 1.6 : anim === 'sit' ? 0.9 : 0.5;
    let tailWag = anim === 'happy' || p.pet > 0.2 || anim === 'dance' ? 10 : moving ? 4 : 1.5;
    let tailAmp = anim === 'happy' || p.pet > 0.2 ? 0.45 : 0.18;
    if (anim === 'fall' || anim === 'drag') {
      tailBase = -0.6;
      tailAmp = 0.1;
    }
    if (anim === 'tailchase') {
      tailBase = 0.3;
      tailWag = 6;
      tailAmp = 0.35;
    }
    tail.rotation.x = approach(tail.rotation.x, tailBase, 6, dt);
    for (let i = 0; i < tailSegs.length; i++) {
      const seg = tailSegs[i];
      seg.rotation.z = Math.sin(time * tailWag - i * 0.6) * tailAmp * (i === 0 ? 0.4 : 1) * 0.5;
      seg.rotation.x = i === 0 ? 0 : -0.28 + 0.1 * sleepK + Math.sin(time * tailWag * 0.5 + i) * 0.06;
    }

    // ears
    const perk = anim === 'listen' ? 1 : 0;
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      const flat = anim === 'dizzy' || anim === 'faint' || p.squish > 0.3 ? 1 : 0;
      ears[i].rotation.z = approach(ears[i].rotation.z, -s * (0.25 - 0.2 * perk + 0.9 * flat), 10, dt);
      ears[i].rotation.x = approach(ears[i].rotation.x, perk * -0.3 + flat * 0.5, 10, dt);
    }

    // head: glance + tilts
    let headYaw = 0;
    let headPitch = 0;
    let headRoll = 0;
    if (p.glance) {
      headYaw = p.glance.x * 0.45;
      headPitch = -p.glance.y * 0.3;
    }
    if (anim === 'think') {
      headRoll = 0.25;
      headPitch = -0.25;
    }
    if (anim === 'listen') headRoll = -0.3;
    if (anim === 'dizzy') {
      headRoll = Math.sin(time * 6) * 0.35;
      headYaw = Math.cos(time * 4) * 0.3;
    }
    if (anim === 'dance') {
      headRoll = Math.sin(time * 8) * 0.3;
      headPitch = Math.abs(Math.sin(time * 8)) * -0.2;
    }
    if (anim === 'tailchase') headYaw = -1.1;
    if (p.pet > 0.05) headPitch += -0.2 * p.pet;
    head.rotation.y = approach(head.rotation.y, headYaw, 10, dt);
    head.rotation.x = approach(head.rotation.x, headPitch + 0.5 * sleepK, 10, dt);
    head.rotation.z = approach(head.rotation.z, headRoll, 10, dt);

    // eyes
    let eyeState: Parameters<Eyes['update']>[2] = 'open';
    if (anim === 'sleep' || anim === 'faint') eyeState = 'closed';
    else if (anim === 'happy' || p.pet > 0.3 || anim === 'dance' || anim === 'breathe') eyeState = 'happy';
    else if (anim === 'drag' || anim === 'fall' || anim === 'listen') eyeState = 'wide';
    else if (anim === 'dizzy') eyeState = 'dizzy';
    else if (p.squish > 0.25) eyeState = 'squint';
    eyes.update(dt, p.glance, eyeState, time);
    mouth.scale.y = anim === 'happy' || p.pet > 0.3 ? 1.6 : anim === 'fall' ? 1.8 : 0.6;
    mouth.scale.x = anim === 'fall' ? 0.6 : 1;

    // whole-body motion
    let targetY = 0;
    if (moving) targetY = Math.abs(Math.sin(time * legFreq)) * (anim === 'run' ? 0.06 : 0.03);
    if (anim === 'happy') targetY = Math.abs(Math.sin(t * 9)) * 0.18;
    if (anim === 'dance') targetY = Math.abs(Math.sin(time * 8)) * 0.1;
    bob = approach(bob, targetY, 20, dt);
    root.position.y = bob;

    // facing: 3/4 view toward the walking direction; dragging hangs; tailchase spins
    let yawTarget = p.facing === 1 ? 0.75 : -0.75;
    if (!moving && anim !== 'tailchase' && anim !== 'spin') yawTarget *= 0.45;
    if (anim === 'spin') yawTarget = yaw + dt * 11;
    if (anim === 'tailchase') yawTarget = yaw + dt * 7;
    yaw = anim === 'spin' || anim === 'tailchase' ? yawTarget : approach(yaw, yawTarget, 7, dt);
    root.rotation.y = yaw;

    // dance sway, dizzy sway, drag/fall tilt, faint
    let roll = 0;
    let pitch = 0;
    if (anim === 'dance') roll = Math.sin(time * 8) * 0.18;
    if (anim === 'dizzy') roll = Math.sin(time * 5) * 0.12;
    if (anim === 'drag') {
      roll = Math.sin(time * 2.5) * 0.08;
      pitch = -0.25;
    }
    if (anim === 'fall') pitch = Math.sin(time * 4) * 0.2;
    const faintTarget = anim === 'faint' ? (t < 0.5 ? 0 : Math.PI / 2) : 0;
    faintRoll = approach(faintRoll, faintTarget, 6, dt);
    root.rotation.z = roll + faintRoll;
    root.rotation.x = pitch;
    if (anim === 'faint' && t < 0.5) root.position.y = Math.sin(t * Math.PI * 2) * 0.12 + 0.02;
    if (faintRoll > 0.3) root.position.y = 0.12 * (faintRoll / (Math.PI / 2));

    // squish: squash under the pointer with a little lean away from it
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

export const catRig: RigDefinition = {
  id: 'cat',
  name: 'Mochi the cat',
  species: 'cat',
  personality: 'aloof but secretly affectionate, judges your tabs, loves boxes',
  defaultColor: 'orange',
  create: createCat,
};
