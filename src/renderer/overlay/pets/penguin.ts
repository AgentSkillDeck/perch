import * as THREE from 'three';
import type { PetPose, PetRig, RigDefinition } from './types.js';
import { approach, cone, disposeGroup, Eyes, lerp, mat, sphere } from './rig-utils.js';

const COLORS = [
  { id: 'classic', name: 'Classic', body: 0x23252e, head: 0x23252e, belly: 0xfbfbf7, face: 0xfbfbf7, beak: 0xff9a2e, feet: 0xff9a2e, patch: 0 },
  { id: 'emperor', name: 'Emperor', body: 0x1f2230, head: 0x15171f, belly: 0xfbf7ea, face: 0xfbf7ea, beak: 0xf0a040, feet: 0x2c2f3a, patch: 0xffc63a },
  { id: 'blue', name: 'Little blue', body: 0x4e6a8f, head: 0x4e6a8f, belly: 0xf4f7fb, face: 0xf4f7fb, beak: 0x4a4f5a, feet: 0xd9b6a0, patch: 0 },
  { id: 'chick', name: 'Fluffy chick', body: 0xb7bcc6, head: 0x3a3d47, belly: 0xd6dae2, face: 0xf6f6f2, beak: 0x3a3d47, feet: 0x3a3d47, patch: 0 },
];

export function createPenguin(): PetRig {
  const root = new THREE.Group();
  const bodyM = mat(COLORS[0].body, { roughness: 0.55 });
  const headM = mat(COLORS[0].head, { roughness: 0.55 });
  const bellyM = mat(COLORS[0].belly, { roughness: 0.6 });
  const faceM = mat(COLORS[0].face, { roughness: 0.6 });
  const beakM = mat(COLORS[0].beak, { roughness: 0.4 });
  const feetM = mat(COLORS[0].feet, { roughness: 0.6 });
  const patchM = mat(0xffc63a, { roughness: 0.6 });

  // ---- body: one egg, head merged on top (no neck) ----
  const body = new THREE.Group();
  const torso = sphere(0.33, bodyM, 1, 1.25, 0.95, 32);
  torso.position.y = 0.45;
  const belly = sphere(0.26, bellyM, 0.86, 1.18, 0.5, 32);
  belly.position.set(0, 0.42, 0.2);
  // stubby tail
  const tail = cone(0.07, 0.18, bodyM, 6);
  tail.rotation.x = -1.9;
  tail.position.set(0, 0.16, -0.3);
  body.add(torso, belly, tail);

  // ---- head ----
  const head = new THREE.Group();
  head.position.set(0, 0.8, 0.02);
  const skull = sphere(0.245, headM, 1, 1, 1, 28);
  const face = sphere(0.17, faceM, 1.2, 0.95, 0.42, 28);
  face.position.set(0, -0.03, 0.19);
  const beak = new THREE.Group();
  beak.position.set(0, -0.07, 0.25);
  const upperBeak = cone(0.05, 0.15, beakM, 10);
  upperBeak.rotation.x = Math.PI / 2;
  upperBeak.scale.set(1.1, 1, 0.7);
  upperBeak.position.z = 0.07;
  const lowerBeak = cone(0.04, 0.12, beakM, 10);
  lowerBeak.rotation.x = Math.PI / 2;
  lowerBeak.scale.set(1, 1, 0.5);
  lowerBeak.position.set(0, -0.025, 0.055);
  beak.add(upperBeak, lowerBeak);
  const eyes = new Eyes({ spacing: 0.08, radius: 0.047, pupil: 0.032, color: 0x1a1a1f, y: 0.02, z: 0.235 });
  const cheekM = mat(0xff9aa6, { transparent: true, opacity: 0.6 });
  for (const s of [-1, 1]) {
    const cheek = sphere(0.04, cheekM, 1.3, 0.9, 0.5, 8);
    cheek.position.set(s * 0.13, -0.07, 0.21);
    head.add(cheek);
  }
  // emperor ear patches (hidden unless the preset has them)
  const patches: THREE.Mesh[] = [];
  for (const s of [-1, 1]) {
    const patch = sphere(0.09, patchM, 0.55, 1, 0.7, 10);
    patch.position.set(s * 0.2, -0.1, 0.06);
    patch.rotation.z = s * 0.4;
    patch.visible = false;
    head.add(patch);
    patches.push(patch);
  }
  head.add(skull, face, beak, eyes.group);
  body.add(head);

  // ---- flippers ----
  const flippers: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const f = new THREE.Group();
    f.position.set(s * 0.29, 0.62, 0.0);
    const fin = sphere(0.17, bodyM, 0.26, 1.0, 0.55, 14);
    fin.position.set(s * 0.03, -0.17, 0);
    f.add(fin);
    f.rotation.z = s * 0.2;
    body.add(f);
    flippers.push(f);
  }

  // ---- feet: flat orange wedges ----
  const feet: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const leg = new THREE.Group();
    leg.position.set(s * 0.11, 0.07, 0.06);
    const foot = cone(0.1, 0.2, feetM, 3);
    foot.rotation.x = Math.PI / 2;
    foot.rotation.y = Math.PI;
    foot.scale.set(1.1, 1, 0.3);
    foot.position.set(0, -0.04, 0.08);
    leg.add(foot);
    body.add(leg);
    feet.push(leg);
  }

  root.add(body);

  const mouthAnchor = new THREE.Object3D();
  mouthAnchor.position.set(0, -0.07, 0.41);
  head.add(mouthAnchor);

  // ---- animation state ----
  let yaw = 0;
  let bob = 0;
  let faintRoll = 0;
  let slideK = 0;
  let sitK = 0;
  let sleepK = 0;
  let roll = 0;
  let pitch = 0;
  let beakOpen = 0;

  function setColor(id: string) {
    const c = COLORS.find((x) => x.id === id) ?? COLORS[0];
    bodyM.color.setHex(c.body);
    headM.color.setHex(c.head);
    bellyM.color.setHex(c.belly);
    faceM.color.setHex(c.face);
    beakM.color.setHex(c.beak);
    feetM.color.setHex(c.feet);
    if (c.patch) patchM.color.setHex(c.patch);
    for (const p of patches) p.visible = c.patch !== 0;
  }

  function update(p: PetPose, dt: number) {
    const t = p.t;
    const time = p.time;
    const anim = p.anim;
    const walking = anim === 'walk';
    const sliding = anim === 'run';
    const happy = anim === 'happy' || p.pet > 0.3;
    const panic = anim === 'fall' || anim === 'drag';
    const stepFreq = 9;

    slideK = approach(slideK, sliding ? 1 : 0, 6, dt);
    let sitTarget = anim === 'sit' || anim === 'breathe' || anim === 'think' ? 1 : 0;
    if (anim === 'faint') sitTarget = 0;
    sitK = approach(sitK, sitTarget, 6, dt);
    sleepK = approach(sleepK, anim === 'sleep' ? 1 : 0, 4, dt);

    // body pitch: slide lies flat on the belly, sit flops forward a little, sleep hunches
    const bodyPitch = 1.3 * slideK + 0.4 * sitK + 0.12 * sleepK;
    body.rotation.x = bodyPitch;
    body.position.y = 0.2 * slideK + 0.03 * sitK - 0.04 * sleepK;
    body.position.z = -0.1 * slideK - 0.06 * sitK;
    body.scale.set(1 + 0.05 * sleepK, 1 - 0.08 * sleepK, 1 + 0.04 * sleepK);

    // breathing
    const breath = anim === 'breathe' ? p.breath : Math.sin(time * (anim === 'sleep' ? 1.4 : 2.2));
    const breathAmp = anim === 'breathe' ? 0.12 : anim === 'sleep' ? 0.035 : 0.018;
    torso.scale.set(1 + breathAmp * breath, 1.25 + breathAmp * 0.6 * breath, 0.95 + breathAmp * breath);

    // feet: tiny shuffle, tuck when sliding / sitting, dangle when dragged, splay when falling
    for (let i = 0; i < 2; i++) {
      const leg = feet[i];
      const phase = i === 0 ? 0 : Math.PI;
      let rx = 0;
      let rz = 0;
      let ly = 0.07;
      if (walking) {
        rx = Math.sin(time * stepFreq + phase) * 0.35;
        ly = 0.07 + Math.max(0, Math.cos(time * stepFreq + phase)) * 0.035;
      }
      if (anim === 'drag') rx = 0.45 + Math.sin(time * 3 + i * 2) * 0.2;
      if (anim === 'fall') {
        rx = -0.4 + Math.sin(time * 16 + phase) * 0.4;
        rz = (i === 0 ? -1 : 1) * 0.45;
      }
      if (anim === 'dance') rx = Math.sin(time * 8 + phase) * 0.4;
      rx = lerp(rx, 1.2, slideK);
      rx = lerp(rx, 0.9, sitK);
      leg.rotation.x = approach(leg.rotation.x, rx, 16, dt);
      leg.rotation.z = approach(leg.rotation.z, rz, 16, dt);
      leg.position.y = ly;
    }

    // flippers
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      let rz = s * 0.2;
      let rx = 0;
      if (walking) {
        rz = s * 0.35;
        rx = Math.sin(time * stepFreq + (i === 0 ? 0 : Math.PI)) * 0.2;
      }
      if (happy) rz = s * (0.6 + Math.abs(Math.sin(time * 12)) * 0.9);
      if (anim === 'dance') rz = s * (0.7 + Math.sin(time * 8 + i * Math.PI) * 0.6);
      if (panic) rz = s * (1.1 + Math.sin(time * 24 + i) * 0.7);
      if (anim === 'spin' || anim === 'tailchase') rz = s * 1.0;
      if (anim === 'wave' && i === 1) {
        rz = 2.5 + Math.sin(time * 12) * 0.35;
      }
      if (anim === 'listen') rz = s * 0.1;
      if (anim === 'think' && i === 1) {
        rz = 1.4;
        rx = -1.1; // flipper up to the chin
      }
      if (anim === 'dizzy') rz = s * (0.5 + Math.sin(time * 5 + i) * 0.3);
      // slide: flippers sweep back along the body
      rz = lerp(rz, s * 0.25, slideK);
      rx = lerp(rx, 1.3, slideK);
      rz = lerp(rz, s * 0.1, sleepK);
      flippers[i].rotation.z = approach(flippers[i].rotation.z, rz, 16, dt);
      flippers[i].rotation.x = approach(flippers[i].rotation.x, rx, 16, dt);
    }

    // head: counter the body pitch so it looks forward (and up when sliding)
    let headYaw = 0;
    let headPitch = 0;
    let headRoll = 0;
    if (p.glance) {
      headYaw = p.glance.x * 0.4;
      headPitch = -p.glance.y * 0.25;
    }
    if (walking) headRoll = Math.sin(time * stepFreq * 0.5) * 0.06;
    if (anim === 'think') {
      headRoll = 0.28;
      headPitch = -0.35;
      headYaw = 0.15;
    }
    if (anim === 'listen') {
      headRoll = -0.32;
      headPitch = -0.3;
    }
    if (anim === 'dizzy') {
      headRoll = Math.sin(time * 6) * 0.4;
      headYaw = Math.cos(time * 4) * 0.35;
    }
    if (anim === 'dance') {
      headRoll = Math.sin(time * 8) * 0.25;
      headPitch = Math.abs(Math.sin(time * 8)) * -0.12;
    }
    if (anim === 'happy') headPitch = Math.sin(t * 9) * 0.12 - 0.1;
    if (anim === 'tailchase') headYaw = -1.0;
    if (anim === 'drag') headPitch = 0.15;
    if (anim === 'fall') headPitch = -0.3 + Math.sin(time * 10) * 0.1;
    if (p.pet > 0.05) {
      headPitch += -0.25 * p.pet;
      headRoll += Math.sin(time * 6) * 0.15 * p.pet;
    }
    headPitch = lerp(headPitch, -1.15 + Math.sin(time * 6) * 0.05, slideK);
    headPitch = lerp(headPitch, -0.3, sitK);
    headPitch = lerp(headPitch, 0.22, sleepK);
    head.rotation.y = approach(head.rotation.y, headYaw, 10, dt);
    head.rotation.x = approach(head.rotation.x, headPitch, 10, dt);
    head.rotation.z = approach(head.rotation.z, headRoll, 10, dt);
    head.position.y = 0.8 - 0.03 * sleepK - 0.03 * slideK;

    // eyes + beak
    let eyeState: Parameters<Eyes['update']>[2] = 'open';
    if (anim === 'sleep' || anim === 'faint') eyeState = 'closed';
    else if (happy || anim === 'dance' || anim === 'breathe') eyeState = 'happy';
    else if (panic || anim === 'listen') eyeState = 'wide';
    else if (anim === 'dizzy') eyeState = 'dizzy';
    else if (p.squish > 0.25) eyeState = 'squint';
    eyes.update(dt, p.glance, eyeState, time);
    let openTarget = 0;
    if (panic) openTarget = 0.5 + Math.sin(time * 18) * 0.15;
    else if (anim === 'happy') openTarget = 0.3;
    else if (anim === 'dance') openTarget = 0.15 + Math.abs(Math.sin(time * 8)) * 0.15;
    else if (sliding) openTarget = 0.25;
    beakOpen = approach(beakOpen, openTarget, 14, dt);
    lowerBeak.rotation.x = Math.PI / 2 + beakOpen;

    // whole-body motion
    let targetY = 0;
    if (walking) targetY = Math.abs(Math.sin(time * stepFreq)) * 0.02;
    if (sliding) targetY = Math.abs(Math.sin(time * 5)) * 0.03;
    if (anim === 'happy') targetY = Math.abs(Math.sin(t * 9)) * 0.17;
    if (anim === 'dance') targetY = Math.abs(Math.sin(time * 8)) * 0.1;
    if (p.pet > 0.3) targetY = Math.abs(Math.sin(time * 7)) * 0.03;
    bob = approach(bob, targetY, 20, dt);
    root.position.y = bob;

    // facing / spin
    const moving = walking || sliding;
    let yawTarget = p.facing === 1 ? 0.75 : -0.75;
    if (!moving && anim !== 'tailchase' && anim !== 'spin') yawTarget *= 0.4;
    if (anim === 'spin') yawTarget = yaw + dt * 11;
    if (anim === 'tailchase') yawTarget = yaw + dt * 7;
    yaw = anim === 'spin' || anim === 'tailchase' ? yawTarget : approach(yaw, yawTarget, 7, dt);
    root.rotation.y = yaw;

    // roll / pitch
    let rollT = 0;
    let pitchT = 0;
    if (walking) rollT = Math.sin(time * stepFreq) * 0.13;
    if (sliding) rollT = Math.sin(time * 5) * 0.04;
    if (anim === 'dance') rollT = Math.sin(time * 8) * 0.2;
    if (anim === 'dizzy') rollT = Math.sin(time * 5) * 0.14;
    if (anim === 'drag') {
      rollT = Math.sin(time * 2.5) * 0.1;
      pitchT = -0.25;
    }
    if (anim === 'fall') {
      pitchT = Math.sin(time * 4) * 0.25;
      rollT = Math.cos(time * 3) * 0.15;
    }
    if (p.pet > 0.3) rollT = Math.sin(time * 7) * 0.08 * p.pet;
    roll = approach(roll, rollT, 14, dt);
    pitch = approach(pitch, pitchT, 10, dt);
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

export const penguinRig: RigDefinition = {
  id: 'penguin',
  name: 'Pingu the penguin',
  species: 'penguin',
  personality: 'dignified, formal, secretly loves sliding, hates the heat',
  defaultColor: 'classic',
  create: createPenguin,
};
