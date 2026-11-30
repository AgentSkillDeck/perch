import * as THREE from 'three';
import type { PetPose, PetRig, RigDefinition } from './types.js';
import { approach, capsule, cone, disposeGroup, Eyes, lerp, mat, sphere, torus } from './rig-utils.js';

const COLORS = [
  { id: 'ember', name: 'Ember', body: 0xe0523a, belly: 0xffd58a, wing: 0xb53a2c, horn: 0xfff1d6, spike: 0xffb347 },
  { id: 'jade', name: 'Jade', body: 0x4fb37a, belly: 0xeaf7c2, wing: 0x2f8a5b, horn: 0xfff6e0, spike: 0xbfe06b },
  { id: 'frost', name: 'Frost', body: 0x7cc6ec, belly: 0xf0fbff, wing: 0x4d9fd1, horn: 0xffffff, spike: 0xcfefff },
  { id: 'violet', name: 'Violet', body: 0x9b6fd6, belly: 0xf4dcff, wing: 0x6f48ad, horn: 0xfff3e6, spike: 0xd9b8ff },
];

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

  // ---- tail: chain + spade tip ----
  const tail = new THREE.Group();
  tail.position.set(0, 0.3, -0.28);
  const tailSegs: THREE.Group[] = [];
  let parent: THREE.Object3D = tail;
  for (let i = 0; i < 4; i++) {
    const seg = new THREE.Group();
    const s = sphere(0.09 - i * 0.015, bodyM, 1, 1, 1.2, 10);
    s.position.z = -0.06;
    seg.add(s);
    seg.position.z = i === 0 ? 0 : -0.11;
    parent.add(seg);
    parent = seg;
    tailSegs.push(seg);
  }
  const spade = cone(0.08, 0.14, bodyM, 4);
  spade.rotation.x = -Math.PI / 2;
  spade.rotation.y = Math.PI / 4;
  spade.scale.set(1, 1, 0.45);
  spade.position.z = -0.14;
  parent.add(spade);
  body.add(tail);

  root.add(body);

  // ---- animation state ----
  let yaw = 0;
  let bob = 0;
  let faintRoll = 0;
  let sitK = 0;
  let sleepK = 0;
  let hopSquash = 0;
  let flapA = 0;
  let hover = 0;

  function setColor(id: string) {
    const c = COLORS.find((x) => x.id === id) ?? COLORS[0];
    bodyM.color.setHex(c.body);
    bellyM.color.setHex(c.belly);
    wingM.color.setHex(c.wing);
    hornM.color.setHex(c.horn);
    spikeM.color.setHex(c.spike);
  }

  function update(p: PetPose, dt: number) {
    const t = p.t;
    const time = p.time;
    const anim = p.anim;
    const moving = anim === 'walk' || anim === 'run';
    const pleased = anim === 'happy' || p.pet > 0.3;
    const hopFreq = anim === 'run' ? 5.5 : 3.4;

    let sitTarget = anim === 'sit' || anim === 'breathe' || anim === 'listen' || anim === 'think' ? 1 : 0;
    if (anim === 'faint') sitTarget = 0;
    const sleepTarget = anim === 'sleep' ? 1 : 0;
    sitK = approach(sitK, sitTarget, 8, dt);
    sleepK = approach(sleepK, sleepTarget, 4, dt);

    // body pose: sit = plop down on the belly, legs out front; sleep = curl, head down
    body.position.y = -0.06 * sitK - 0.12 * sleepK;
    body.rotation.x = 0.1 * sitK + 0.25 * sleepK;
    body.scale.set(1 + 0.06 * sitK + 0.1 * sleepK, 1 - 0.08 * sitK - 0.22 * sleepK, 1 + 0.05 * sleepK);

    // breathing (big round belly makes this obvious)
    const breath = anim === 'breathe' ? p.breath : Math.sin(time * (anim === 'sleep' ? 1.4 : 2.2));
    const breathAmp = anim === 'breathe' ? 0.16 : anim === 'sleep' ? 0.05 : 0.03;
    belly.scale.set(1 + breathAmp * breath, 1.02 + breathAmp * 0.7 * breath, 0.95 + breathAmp * breath);
    plate.scale.set(0.8 + breathAmp * breath, 1, 0.55);

    // hop-walk: both feet together, crouch then stretch
    let targetY = 0;
    let stretch = 0;
    if (moving) {
      const ph = (time * hopFreq) % 1; // 0..1 per hop
      const air = Math.sin(ph * Math.PI);
      targetY = air * (anim === 'run' ? 0.22 : 0.14);
      // squash just before take-off and on landing, stretch at apex
      stretch = Math.sin(ph * Math.PI * 2) * 0.12 + (ph < 0.12 || ph > 0.88 ? -0.12 : 0);
    }
    if (anim === 'happy') targetY = 0.18 + Math.sin(t * 7) * 0.06;
    if (anim === 'dance') targetY = Math.abs(Math.sin(time * 7)) * 0.12;
    if (anim === 'tailchase') targetY = Math.abs(Math.sin(time * 9)) * 0.05;
    if (p.pet > 0.3) targetY = 0.05 * p.pet + Math.sin(time * 6) * 0.03 * p.pet;
    bob = approach(bob, targetY, 18, dt);
    hopSquash = approach(hopSquash, stretch, 22, dt);
    root.position.y = bob;
    hover = approach(hover, anim === 'happy' || p.pet > 0.3 ? 1 : 0, 6, dt);

    // wings: slow idle flap, fast flap when excited / falling / dancing
    const fast = anim === 'happy' || anim === 'fall' || anim === 'dance' || anim === 'drag' || p.pet > 0.3 ? 1 : 0;
    const flapRate = fast ? 16 : moving ? 7 : anim === 'sleep' ? 0 : 2.2;
    flapA += dt * flapRate;
    const flapAmp = fast ? 0.7 : moving ? 0.35 : 0.18;
    const fold = anim === 'sleep' ? 1 : anim === 'faint' ? 0.8 : p.squish > 0.3 ? 0.6 : 0;
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      const flap = Math.sin(flapA) * flapAmp;
      const base = fast ? 0.35 : 0.1;
      wings[i].rotation.z = approach(wings[i].rotation.z, s * (-(base + flap) + 0.9 * fold), 20, dt);
      wings[i].rotation.y = approach(wings[i].rotation.y, s * (-0.6 - 0.5 * fold + 0.3 * fast), 10, dt);
      wingTips[i].rotation.z = approach(wingTips[i].rotation.z, s * (-0.25 - flap * 0.8 + 1.4 * fold), 20, dt);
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
      if (sitK > 0) {
        rx = -1.2 * sitK;
        rz = s * 0.5 * sitK;
        fy = 0.09 + 0.06 * sitK;
      }
      if (sleepK > 0) {
        rx = -1.3 * sleepK;
        rz = s * 0.3 * sleepK;
      }
      if (anim === 'dance') rx = Math.sin(time * 7 + i * Math.PI) * 0.6;
      feet[i].rotation.x = approach(feet[i].rotation.x, rx, 16, dt);
      feet[i].rotation.z = approach(feet[i].rotation.z, rz, 16, dt);
      feet[i].position.y = fy;
    }

    // tail: lazy sway, whip when excited, curl when sleeping
    const tailRate = pleased || anim === 'dance' ? 9 : moving ? 6 : anim === 'tailchase' ? 10 : 1.8;
    const tailAmp = pleased || anim === 'tailchase' ? 0.5 : moving ? 0.3 : 0.18;
    const curl = anim === 'sleep' ? 1 : 0;
    const droop = anim === 'drag' || anim === 'fall' ? 1 : 0;
    for (let i = 0; i < tailSegs.length; i++) {
      const seg = tailSegs[i];
      const ry = Math.sin(time * tailRate - i * 0.7) * tailAmp * (i === 0 ? 0.5 : 1) * 0.6 + curl * 0.55;
      const rx = i === 0 ? -0.15 + 0.5 * droop : 0.18 - 0.08 * curl + 0.12 * droop;
      seg.rotation.y = approach(seg.rotation.y, ry, 12, dt);
      seg.rotation.x = approach(seg.rotation.x, rx, 8, dt);
    }

    // head
    let headYaw = 0;
    let headPitch = -0.25 * sleepK;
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
    if (anim === 'sleep') headPitch += 0.55;
    if (anim === 'happy') headPitch += -0.1 + Math.sin(t * 7) * 0.08;
    if (p.pet > 0.05) headPitch += -0.25 * p.pet;
    if (anim === 'drag') headPitch -= 0.15;
    if (moving) headPitch += -hopSquash * 0.6;
    head.rotation.y = approach(head.rotation.y, headYaw, 10, dt);
    head.rotation.x = approach(head.rotation.x, headPitch, 10, dt);
    head.rotation.z = approach(head.rotation.z, headRoll, 10, dt);
    head.position.y = lerp(0.82, 0.78, sitK) - 0.12 * sleepK;
    head.position.z = 0.1 + 0.12 * sleepK;

    // eyes
    let eyeState: Parameters<Eyes['update']>[2] = 'open';
    if (anim === 'sleep' || anim === 'faint') eyeState = 'closed';
    else if (pleased || anim === 'dance' || anim === 'breathe') eyeState = 'happy';
    else if (anim === 'drag' || anim === 'fall' || anim === 'listen') eyeState = 'wide';
    else if (anim === 'dizzy') eyeState = 'dizzy';
    else if (p.squish > 0.25) eyeState = 'squint';
    eyes.update(dt, p.glance, eyeState, time);
    mouthLine.scale.y = pleased || anim === 'dance' ? 1.4 : anim === 'fall' ? 1.7 : 0.5;
    mouthLine.scale.x = anim === 'fall' ? 0.6 : 1;

    // facing
    let yawTarget = p.facing === 1 ? 0.75 : -0.75;
    if (!moving && anim !== 'tailchase' && anim !== 'spin') yawTarget *= 0.4;
    if (anim === 'spin') yawTarget = yaw + dt * 11;
    if (anim === 'tailchase') yawTarget = yaw + dt * 7;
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
    const faintTarget = anim === 'faint' ? (t < 0.5 ? 0 : Math.PI / 2) : 0;
    faintRoll = approach(faintRoll, faintTarget, 6, dt);
    root.rotation.z = roll + faintRoll;
    root.rotation.x = pitch;
    if (anim === 'faint' && t < 0.5) root.position.y = Math.sin(t * Math.PI * 2) * 0.12 + 0.02;
    if (faintRoll > 0.3) root.position.y = 0.3 * (faintRoll / (Math.PI / 2));

    // squash & stretch + squish
    const sq = p.squish;
    const sxz = (1 + 0.45 * sq) * (1 - hopSquash * 0.6);
    const sy = (1 - 0.5 * sq) * (1 + hopSquash);
    root.scale.set(sxz, sy, sxz);
    if (p.squishPoint && sq > 0.01) {
      root.rotation.z += -p.squishPoint.x * 0.25 * sq;
      root.rotation.x += p.squishPoint.y * 0.15 * sq;
    }
  }

  return {
    root,
    height: 1.1,
    colors: COLORS.map((c) => ({ id: c.id, name: c.name })),
    setColor,
    update,
    mouth: mouthAnchor,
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
