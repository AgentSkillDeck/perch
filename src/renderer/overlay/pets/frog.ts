import * as THREE from 'three';
import type { PetPose, PetRig, RigDefinition } from './types.js';
import { approach, capsule, disposeGroup, Eyes, lerp, mat, sphere, torus } from './rig-utils.js';

const COLORS = [
  { id: 'leaf', name: 'Leaf', body: 0x6cc24a, belly: 0xf1f7c8, spot: 0x4a9a34, throat: 0xfff0b8 },
  { id: 'tree', name: 'Tree frog', body: 0xf0a63a, belly: 0xfff1cc, spot: 0xcf7d1f, throat: 0xffe6a8 },
  { id: 'poison', name: 'Poison dart', body: 0x3d8de6, belly: 0xd8ecff, spot: 0x1f3f8a, throat: 0xe6f3ff },
  { id: 'moss', name: 'Moss', body: 0x7f9a4a, belly: 0xe9ecc9, spot: 0x5a6f2e, throat: 0xf3efc9 },
];

export function createFrog(): PetRig {
  const root = new THREE.Group();
  const bodyM = mat(COLORS[0].body);
  const bellyM = mat(COLORS[0].belly);
  const spotM = mat(COLORS[0].spot);
  const throatM = mat(COLORS[0].throat);
  const darkM = mat(0x2a2320, { roughness: 0.4 });
  const cheekM = mat(0xff9f9f, { transparent: true, opacity: 0.5 });

  // ---- body: squat and wide ----
  const body = new THREE.Group();
  const torso = sphere(0.34, bodyM, 1.25, 0.72, 1.0);
  torso.position.set(0, 0.28, -0.02);
  const belly = sphere(0.28, bellyM, 1.15, 0.6, 0.85);
  belly.position.set(0, 0.2, 0.12);
  body.add(torso, belly);
  // back spots
  const spotPos: [number, number, number][] = [
    [-0.2, 0.5, -0.12],
    [0.22, 0.47, -0.16],
    [0.02, 0.5, -0.3],
    [-0.3, 0.4, 0.05],
    [0.3, 0.42, 0.0],
  ];
  for (const [x, y, z] of spotPos) {
    const sp = sphere(0.045, spotM, 1.4, 0.5, 1.2, 8);
    sp.position.set(x, y, z);
    body.add(sp);
  }

  // ---- head: wide, merged into body, eyes on top ----
  const head = new THREE.Group();
  head.position.set(0, 0.46, 0.14);
  const skull = sphere(0.3, bodyM, 1.2, 0.68, 0.92);
  const chin = sphere(0.22, bellyM, 1.2, 0.5, 0.9);
  chin.position.set(0, -0.08, 0.1);
  const mouthLine = torus(0.2, 0.014, darkM, Math.PI);
  mouthLine.rotation.z = Math.PI;
  mouthLine.rotation.x = -0.9;
  mouthLine.position.set(0, -0.02, 0.24);
  mouthLine.scale.set(1, 0.5, 1);
  // bulging eyes: body-coloured sockets sitting above the head line
  const eyes = new Eyes({ spacing: 0.19, radius: 0.1, pupil: 0.065, y: 0.17, z: 0.1 });
  for (const s of [-1, 1]) {
    const socket = sphere(0.125, bodyM, 1, 1, 1, 14);
    socket.position.set(s * 0.19, 0.16, 0.06);
    head.add(socket);
    const cheek = sphere(0.05, cheekM, 1.4, 0.9, 0.5, 8);
    cheek.position.set(s * 0.26, 0.0, 0.17);
    head.add(cheek);
  }
  // throat pouch
  const throat = sphere(0.11, throatM, 1.2, 0.9, 0.9, 12);
  throat.position.set(0, -0.14, 0.17);
  head.add(skull, chin, mouthLine, eyes.group, throat);
  body.add(head);

  const mouthAnchor = new THREE.Object3D();
  mouthAnchor.position.set(0, -0.05, 0.45);
  head.add(mouthAnchor);

  // ---- front arms ----
  const arms: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const arm = new THREE.Group();
    arm.position.set(s * 0.26, 0.26, 0.2);
    const a = capsule(0.045, 0.16, bodyM);
    a.position.y = -0.1;
    const hand = sphere(0.06, bodyM, 1.3, 0.5, 1.2, 8);
    hand.position.set(0, -0.2, 0.03);
    arm.add(a, hand);
    arm.rotation.z = -s * 0.2;
    arm.rotation.x = -0.15;
    body.add(arm);
    arms.push(arm);
  }

  // ---- back legs: thigh folds forward, shin folds back, big foot ----
  const thighs: THREE.Group[] = [];
  const shins: THREE.Group[] = [];
  const feetMeshes: THREE.Mesh[] = [];
  for (const s of [-1, 1]) {
    const thigh = new THREE.Group();
    thigh.position.set(s * 0.33, 0.22, -0.12);
    const th = sphere(0.11, bodyM, 1, 0.85, 1.35, 12);
    th.position.z = 0.08;
    thigh.add(th);
    const shin = new THREE.Group();
    shin.position.set(s * 0.03, -0.06, 0.2);
    const sh = capsule(0.045, 0.2, bodyM);
    sh.rotation.x = Math.PI / 2;
    sh.position.z = -0.12;
    const foot = sphere(0.07, bodyM, 1.3, 0.45, 1.6, 10);
    foot.position.set(s * 0.02, -0.03, -0.17);
    shin.add(sh, foot);
    thigh.add(shin);
    body.add(thigh);
    thighs.push(thigh);
    shins.push(shin);
    feetMeshes.push(foot);
  }

  root.add(body);

  // ---- animation state ----
  let yaw = 0;
  let bob = 0;
  let faintRoll = 0;
  let sitK = 0;
  let sleepK = 0;
  let stretchK = 0;
  let legExt = 0;

  function setColor(id: string) {
    const c = COLORS.find((x) => x.id === id) ?? COLORS[0];
    bodyM.color.setHex(c.body);
    bellyM.color.setHex(c.belly);
    spotM.color.setHex(c.spot);
    throatM.color.setHex(c.throat);
  }

  function update(p: PetPose, dt: number) {
    const t = p.t;
    const time = p.time;
    const anim = p.anim;
    const moving = anim === 'walk' || anim === 'run';
    const pleased = anim === 'happy' || p.pet > 0.3;
    const hopFreq = anim === 'run' ? 2.6 : 1.5;

    let sitTarget = anim === 'sit' || anim === 'breathe' || anim === 'listen' || anim === 'think' ? 1 : 0;
    if (anim === 'faint') sitTarget = 0;
    const sleepTarget = anim === 'sleep' ? 1 : 0;
    sitK = approach(sitK, sitTarget, 8, dt);
    sleepK = approach(sleepK, sleepTarget, 4, dt);

    // body pose: sit = upright-ish perched, sleep = flattened puddle
    body.rotation.x = -0.18 * sitK;
    body.position.y = 0.04 * sitK - 0.1 * sleepK;
    body.scale.set(1 + 0.08 * sleepK, 1 - 0.25 * sleepK, 1 + 0.06 * sleepK);

    // breathing + throat pouch
    const breath = anim === 'breathe' ? p.breath : Math.sin(time * (anim === 'sleep' ? 1.3 : 2.1));
    const breathAmp = anim === 'breathe' ? 0.14 : anim === 'sleep' ? 0.04 : 0.025;
    torso.scale.set(1.25 + breathAmp * breath, 0.72 + breathAmp * 0.8 * breath, 1 + breathAmp * breath);
    const pulse = anim === 'breathe' ? 0.5 + 0.5 * p.breath : anim === 'sleep' ? 0.3 + 0.15 * breath : 0.5 + 0.5 * Math.sin(time * 3.2);
    const throatScale = anim === 'sleep' ? 0.6 + pulse * 0.3 : 0.75 + pulse * 0.55;
    throat.scale.set(1.2 * throatScale, 0.9 * throatScale, 0.9 * throatScale);

    // hop cycle: crouch (squash, legs fold) -> leap (stretch, legs extend) -> land
    let targetY = 0;
    let stretch = 0;
    let ext = 0;
    if (moving) {
      const ph = (time * hopFreq) % 1;
      if (ph < 0.3) {
        // crouch
        const k = ph / 0.3;
        stretch = -0.18 * Math.sin(k * Math.PI);
        ext = 0;
      } else {
        const k = (ph - 0.3) / 0.7;
        const air = Math.sin(k * Math.PI);
        targetY = air * (anim === 'run' ? 0.38 : 0.26);
        stretch = (k < 0.5 ? 0.16 : 0.16 * (1 - (k - 0.5) * 2)) * (anim === 'run' ? 1.2 : 1);
        ext = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
      }
    }
    if (anim === 'happy') {
      targetY = Math.abs(Math.sin(t * 7)) * 0.2;
      ext = Math.abs(Math.sin(t * 7)) * 0.6;
      stretch = Math.sin(t * 7) * 0.08;
    }
    if (anim === 'dance') {
      targetY = Math.abs(Math.sin(time * 6)) * 0.12;
      stretch = Math.sin(time * 12) * 0.05;
    }
    if (anim === 'fall' || anim === 'drag') ext = anim === 'fall' ? 1 : 0.5;
    if (p.pet > 0.3) stretch = Math.sin(time * 5) * 0.04 * p.pet;
    bob = approach(bob, targetY, 20, dt);
    stretchK = approach(stretchK, stretch, 22, dt);
    legExt = approach(legExt, ext, 18, dt);
    root.position.y = bob;

    // back legs
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      let thighRx = -0.2 + 2.6 * legExt; // knee forward when folded, trailing down-back when extended
      let thighRz = 0;
      let shinRx = -0.8 + 3.4 * legExt;
      if (anim === 'fall') {
        thighRz = s * 0.7;
      }
      if (anim === 'drag') {
        thighRx = 1.5 + Math.sin(time * 3 + i) * 0.15;
        shinRx = 2.8;
      }
      if (sleepK > 0) {
        thighRz = s * 0.5 * sleepK;
        thighRx = -0.3 * sleepK;
      }
      if (sitK > 0) thighRx = -0.35 * sitK;
      if (anim === 'dance') {
        thighRz = s * (0.3 + Math.sin(time * 6 + i * Math.PI) * 0.3);
      }
      thighs[i].rotation.x = approach(thighs[i].rotation.x, thighRx, 18, dt);
      thighs[i].rotation.z = approach(thighs[i].rotation.z, thighRz, 14, dt);
      shins[i].rotation.x = approach(shins[i].rotation.x, shinRx, 18, dt);
    }

    // front arms
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      let rz = -s * 0.15;
      let rx = -0.15;
      if (moving) rx = -0.15 - legExt * 1.1;
      if (anim === 'fall') {
        rz = s * 1.5;
        rx = Math.sin(time * 12 + i) * 0.4;
      }
      if (anim === 'drag') {
        rz = s * 0.5;
        rx = 0.2 + Math.sin(time * 3 + i) * 0.15;
      }
      if (anim === 'happy') rx = -0.15 - legExt * 1.2;
      if (anim === 'dance') {
        rz = s * (0.9 + Math.sin(time * 6 + i * Math.PI) * 0.6);
        rx = -0.8;
      }
      if (anim === 'wave' && i === 1) {
        rz = 2.3 + Math.sin(time * 13) * 0.35;
        rx = -0.3;
      }
      if (anim === 'think' && i === 1) {
        rz = -0.9;
        rx = -1.9; // hand to chin
      }
      if (sleepK > 0) {
        rz = s * 0.5 * sleepK;
        rx = 0.4 * sleepK;
      }
      if (sitK > 0 && anim !== 'think' && anim !== 'wave') rx = 0.1 * sitK;
      arms[i].rotation.z = approach(arms[i].rotation.z, rz, 16, dt);
      arms[i].rotation.x = approach(arms[i].rotation.x, rx, 16, dt);
    }

    // head
    let headYaw = 0;
    let headPitch = 0.18 * sitK;
    let headRoll = 0;
    if (p.glance) {
      headYaw += p.glance.x * 0.4;
      headPitch += -p.glance.y * 0.25;
    }
    if (anim === 'think') {
      headRoll = 0.28;
      headPitch -= 0.35;
    }
    if (anim === 'listen') {
      headRoll = -0.25;
      headPitch -= 0.15;
    }
    if (anim === 'dizzy') {
      headRoll = Math.sin(time * 6) * 0.3;
      headYaw = Math.cos(time * 4) * 0.3;
    }
    if (anim === 'dance') {
      headRoll = Math.sin(time * 6) * 0.25;
      headPitch += Math.abs(Math.sin(time * 6)) * -0.15;
    }
    if (anim === 'tailchase') headYaw = -1.0; // no tail, but it checks anyway
    if (anim === 'sleep') headPitch += 0.3;
    if (anim === 'happy') headPitch += -0.15;
    if (p.pet > 0.05) headPitch += -0.2 * p.pet;
    if (moving) headPitch += -legExt * 0.35;
    head.rotation.y = approach(head.rotation.y, headYaw, 10, dt);
    head.rotation.x = approach(head.rotation.x, headPitch, 10, dt);
    head.rotation.z = approach(head.rotation.z, headRoll, 10, dt);
    head.position.y = lerp(0.46, 0.5, sitK) - 0.08 * sleepK;
    head.position.z = 0.14 + 0.04 * sleepK;

    // eyes
    let eyeState: Parameters<Eyes['update']>[2] = 'open';
    if (anim === 'sleep' || anim === 'faint') eyeState = 'closed';
    else if (pleased || anim === 'dance' || anim === 'breathe') eyeState = 'happy';
    else if (anim === 'drag' || anim === 'fall' || anim === 'listen') eyeState = 'wide';
    else if (anim === 'dizzy') eyeState = 'dizzy';
    else if (p.squish > 0.25) eyeState = 'squint';
    eyes.update(dt, p.glance, eyeState, time);
    mouthLine.scale.y = pleased || anim === 'dance' ? 0.9 : anim === 'fall' || anim === 'drag' ? 1.1 : anim === 'sleep' ? 0.2 : 0.5;
    mouthLine.scale.x = anim === 'fall' ? 0.6 : 1;

    // facing
    let yawTarget = p.facing === 1 ? 0.75 : -0.75;
    if (!moving && anim !== 'tailchase' && anim !== 'spin') yawTarget *= 0.4;
    if (anim === 'spin') yawTarget = yaw + dt * 11;
    if (anim === 'tailchase') yawTarget = yaw + dt * 6;
    yaw = anim === 'spin' || anim === 'tailchase' ? yawTarget : approach(yaw, yawTarget, 7, dt);
    root.rotation.y = yaw;

    // roll / pitch / faint
    let roll = 0;
    let pitch = 0;
    if (anim === 'dance') roll = Math.sin(time * 6) * 0.2;
    if (anim === 'dizzy') roll = Math.sin(time * 5) * 0.12;
    if (anim === 'drag') {
      roll = Math.sin(time * 2.5) * 0.08;
      pitch = -0.3;
    }
    if (anim === 'fall') pitch = Math.sin(time * 4) * 0.25;
    if (moving) pitch = -legExt * 0.15 - stretchK * 0.2;
    const faintTarget = anim === 'faint' ? (t < 0.5 ? 0 : Math.PI / 2) : 0;
    faintRoll = approach(faintRoll, faintTarget, 6, dt);
    root.rotation.z = roll + faintRoll;
    root.rotation.x = pitch;
    if (anim === 'faint' && t < 0.5) root.position.y = Math.sin(t * Math.PI * 2) * 0.12 + 0.02;
    if (faintRoll > 0.3) root.position.y = 0.4 * (faintRoll / (Math.PI / 2));

    // squash & stretch + squish
    const sq = p.squish;
    const sxz = (1 + 0.45 * sq) * (1 - stretchK * 0.5);
    const sy = (1 - 0.5 * sq) * (1 + stretchK);
    root.scale.set(sxz, sy, sxz);
    if (p.squishPoint && sq > 0.01) {
      root.rotation.z += -p.squishPoint.x * 0.25 * sq;
      root.rotation.x += p.squishPoint.y * 0.15 * sq;
    }
  }

  return {
    root,
    height: 0.8,
    colors: COLORS.map((c) => ({ id: c.id, name: c.name })),
    setColor,
    update,
    mouth: mouthAnchor,
    dispose: () => disposeGroup(root),
  };
}

export const frogRig: RigDefinition = {
  id: 'frog',
  name: 'Pond the frog',
  species: 'frog',
  personality: 'calm, zen, occasionally existential, snaps at flies',
  defaultColor: 'leaf',
  create: createFrog,
};
