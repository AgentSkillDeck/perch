import * as THREE from 'three';
import type { PetPose, PetRig, RigDefinition } from './types.js';
import { approach, cone, cylinder, disposeGroup, Eyes, lerp, mat, sphere, torus } from './rig-utils.js';

const COLORS = [
  { id: 'yellow', name: 'Rubber yellow', body: 0xffd23f, head: 0xffd23f, wing: 0xf5c021, bill: 0xff8a2a, feet: 0xff8a2a, ring: false },
  { id: 'white', name: 'Farm white', body: 0xfbf7ee, head: 0xfbf7ee, wing: 0xe9e2d2, bill: 0xffa040, feet: 0xffa040, ring: false },
  { id: 'mallard', name: 'Mallard', body: 0x8c6a4a, head: 0x2f8f5b, wing: 0x6d5038, bill: 0xf2c43d, feet: 0xff8a2a, ring: true },
  { id: 'pink', name: 'Bubblegum', body: 0xffa8c8, head: 0xffa8c8, wing: 0xf58fb6, bill: 0xff8a2a, feet: 0xff8a2a, ring: false },
];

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
  let billOpen = 0;
  let roll = 0;
  let pitch = 0;

  function setColor(id: string) {
    const c = COLORS.find((x) => x.id === id) ?? COLORS[0];
    bodyM.color.setHex(c.body);
    headM.color.setHex(c.head);
    wingM.color.setHex(c.wing);
    billM.color.setHex(c.bill);
    feetM.color.setHex(c.feet);
    neckRing.visible = c.ring;
  }

  function update(p: PetPose, dt: number) {
    const t = p.t;
    const time = p.time;
    const anim = p.anim;
    const moving = anim === 'walk' || anim === 'run';
    const stepFreq = anim === 'run' ? 12 : 7;
    const step = Math.sin(time * stepFreq);
    const happy = anim === 'happy' || p.pet > 0.3;
    const panic = anim === 'fall' || anim === 'drag';

    let sitTarget = anim === 'sit' || anim === 'breathe' || anim === 'listen' || anim === 'think' ? 1 : 0;
    if (anim === 'faint') sitTarget = 0;
    sitK = approach(sitK, sitTarget, 8, dt);
    sleepK = approach(sleepK, anim === 'sleep' ? 1 : 0, 4, dt);

    // body: sit = squat down (legs vanish into feathers), sleep = flatten and tuck
    body.position.y = -0.12 * sitK - 0.16 * sleepK;
    body.scale.set(1 + 0.06 * sitK + 0.1 * sleepK, 1 - 0.05 * sitK - 0.14 * sleepK, 1 + 0.04 * sitK + 0.06 * sleepK);
    body.rotation.x = 0.1 * sitK;
    head.position.set(0, lerp(0.78, 0.64, sitK) - 0.3 * sleepK, 0.1 - 0.04 * sleepK);

    // breathing
    const breath = anim === 'breathe' ? p.breath : Math.sin(time * (anim === 'sleep' ? 1.5 : 2.6));
    const breathAmp = anim === 'breathe' ? 0.14 : anim === 'sleep' ? 0.04 : 0.02;
    torso.scale.set(1 + breathAmp * breath, 0.86 + breathAmp * 0.7 * breath, 1.08 + breathAmp * breath);

    // legs: waddle alternates feet forward/back; hang when dragged; splay when falling
    for (let i = 0; i < 2; i++) {
      const leg = legs[i];
      const phase = i === 0 ? 0 : Math.PI;
      let rx = 0;
      let rz = 0;
      let ly = 0.18;
      if (moving) {
        rx = Math.sin(time * stepFreq + phase) * (anim === 'run' ? 0.9 : 0.6);
        ly = 0.18 + Math.max(0, Math.cos(time * stepFreq + phase)) * 0.05;
      }
      if (anim === 'drag') rx = 0.35 + Math.sin(time * 3 + i * 2) * 0.2;
      if (anim === 'fall') {
        rx = -0.5 + Math.sin(time * 18 + phase) * 0.5;
        rz = (i === 0 ? -1 : 1) * 0.5;
      }
      if (anim === 'dance') rx = Math.sin(time * 8 + phase) * 0.5;
      if (sitK > 0.01) {
        rx = lerp(rx, 1.3, sitK);
        ly = lerp(ly, 0.14, sitK);
      }
      if (sleepK > 0.01) {
        rx = lerp(rx, 1.5, sleepK);
        ly = lerp(ly, 0.14, sleepK);
      }
      leg.rotation.x = approach(leg.rotation.x, rx, 18, dt);
      leg.rotation.z = approach(leg.rotation.z, rz, 18, dt);
      leg.position.y = ly;
    }

    // wings: folded, flapping when happy / dancing / panicking; one waves
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      let rz = s * 0.05;
      let rx = 0;
      if (happy) rz = s * (0.5 + Math.abs(Math.sin(time * 12)) * 0.9);
      if (anim === 'dance') rz = s * (0.6 + Math.sin(time * 8 + i * Math.PI) * 0.5);
      if (panic) rz = s * (1.0 + Math.sin(time * 26 + i) * 0.8);
      if (anim === 'spin' || anim === 'tailchase') rz = s * 0.8;
      if (anim === 'wave' && i === 1) {
        rz = 2.4 + Math.sin(time * 12) * 0.35;
        rx = 0.2;
      }
      if (anim === 'listen' || anim === 'think') rz = s * 0.0;
      if (sleepK > 0.01) rz = lerp(rz, 0, sleepK);
      wings[i].rotation.z = approach(wings[i].rotation.z, rz, 16, dt);
      wings[i].rotation.x = approach(wings[i].rotation.x, rx, 16, dt);
    }

    // tail tuft wiggles
    const tailWag = happy || anim === 'dance' ? 12 : moving ? stepFreq : 2;
    const tailAmp = happy ? 0.35 : anim === 'dance' ? 0.3 : moving ? 0.18 : 0.06;
    tail.rotation.z = Math.sin(time * tailWag) * tailAmp;
    tail.rotation.x = -0.15 * sleepK + 0.2 * sitK + (anim === 'tailchase' ? Math.sin(time * 10) * 0.3 : 0);

    // head: glance + bob + tilts
    let headYaw = 0;
    let headPitch = 0;
    let headRoll = 0;
    let headZ = 0;
    if (p.glance) {
      headYaw = p.glance.x * 0.45;
      headPitch = -p.glance.y * 0.3;
    }
    if (moving) {
      // pigeon-ish forward/back head bob
      headZ = Math.sin(time * stepFreq * 2) * (anim === 'run' ? 0.05 : 0.035);
      headPitch += Math.sin(time * stepFreq * 2 + 1) * 0.08;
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
    head.rotation.y = approach(head.rotation.y, headYaw, 10, dt);
    head.rotation.x = approach(head.rotation.x, headPitch + 0.55 * sleepK, 10, dt);
    head.rotation.z = approach(head.rotation.z, headRoll, 10, dt);
    head.position.z += headZ;

    // eyes + bill
    let eyeState: Parameters<Eyes['update']>[2] = 'open';
    if (anim === 'sleep' || anim === 'faint') eyeState = 'closed';
    else if (happy || anim === 'dance' || anim === 'breathe') eyeState = 'happy';
    else if (panic || anim === 'listen') eyeState = 'wide';
    else if (anim === 'dizzy') eyeState = 'dizzy';
    else if (p.squish > 0.25) eyeState = 'squint';
    eyes.update(dt, p.glance, eyeState, time);
    let openTarget = 0;
    if (panic) openTarget = 0.6 + Math.sin(time * 20) * 0.15;
    else if (anim === 'happy') openTarget = 0.35;
    else if (anim === 'dance') openTarget = 0.2 + Math.abs(Math.sin(time * 8)) * 0.15;
    else if (anim === 'dizzy') openTarget = 0.15;
    billOpen = approach(billOpen, openTarget, 14, dt);
    lowerBill.rotation.x = billOpen;
    smileLine.visible = billOpen < 0.1;

    // whole-body motion
    let targetY = 0;
    if (moving) targetY = Math.abs(Math.sin(time * stepFreq)) * (anim === 'run' ? 0.06 : 0.025);
    if (anim === 'happy') targetY = Math.abs(Math.sin(t * 9)) * 0.16;
    if (anim === 'dance') targetY = Math.abs(Math.sin(time * 8)) * 0.1;
    if (p.pet > 0.3) targetY = Math.abs(Math.sin(time * 7)) * 0.03;
    bob = approach(bob, targetY, 20, dt);
    root.position.y = bob;

    // facing / spin
    let yawTarget = p.facing === 1 ? 0.75 : -0.75;
    if (!moving && anim !== 'tailchase' && anim !== 'spin') yawTarget *= 0.4;
    if (anim === 'spin') yawTarget = yaw + dt * 11;
    if (anim === 'tailchase') yawTarget = yaw + dt * 7;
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
    if (p.pet > 0.3) rollT = Math.sin(time * 7) * 0.08 * p.pet;
    roll = approach(roll, rollT, 14, dt);
    pitch = approach(pitch, pitchT, 10, dt);
    const faintTarget = anim === 'faint' ? (t < 0.5 ? 0 : Math.PI / 2) : 0;
    faintRoll = approach(faintRoll, faintTarget, 6, dt);
    root.rotation.z = roll + faintRoll;
    root.rotation.x = pitch;
    if (anim === 'faint' && t < 0.5) root.position.y = Math.sin(t * Math.PI * 2) * 0.12 + 0.02;
    if (faintRoll > 0.3) root.position.y = 0.1 * (faintRoll / (Math.PI / 2));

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
    height: 1.08,
    colors: COLORS.map((c) => ({ id: c.id, name: c.name })),
    setColor,
    update,
    mouth: mouthAnchor,
    dispose: () => disposeGroup(root),
  };
}

export const duckRig: RigDefinition = {
  id: 'duck',
  name: 'Pip the duck',
  species: 'duck',
  personality: 'easily startled, loud, convinced it is a ninja',
  defaultColor: 'yellow',
  create: createDuck,
};
