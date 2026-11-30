import * as THREE from 'three';
import type { PetPose, PetRig, RigDefinition } from './types.js';
import { approach, disposeGroup, Eyes, glossy, mat, sphere, torus } from './rig-utils.js';

const COLORS = [
  { id: 'green', name: 'Mint green', body: 0x5fd3a0, core: 0x2f9a6c },
  { id: 'blue', name: 'Blueberry', body: 0x5fa8f0, core: 0x2f62b8 },
  { id: 'pink', name: 'Strawberry', body: 0xf58ac2, core: 0xc04f8f },
  { id: 'purple', name: 'Grape', body: 0xa98cf0, core: 0x6c4fc0 },
  { id: 'lava', name: 'Lava', body: 0xf0783c, core: 0xb83a1f },
];

export function createSlime(): PetRig {
  const root = new THREE.Group();
  const bodyM = glossy(COLORS[0].body, { transparent: true, opacity: 0.92, roughness: 0.18 });
  const coreM = mat(COLORS[0].core, { roughness: 0.6 });
  const darkM = mat(0x1e2a26);

  const jelly = new THREE.Group();
  const body = sphere(0.5, bodyM, 1, 0.84, 1, 28);
  body.position.y = 0.42;
  const core = sphere(0.2, coreM, 1, 0.8, 1, 14);
  core.position.set(0, 0.36, -0.05);
  const highlight = sphere(0.11, mat(0xffffff, { emissive: 0xffffff, emissiveIntensity: 0.5, transparent: true, opacity: 0.8 }), 1.6, 0.8, 0.6, 10);
  highlight.position.set(-0.18, 0.68, 0.33);
  highlight.rotation.z = 0.5;
  const eyes = new Eyes({ spacing: 0.16, radius: 0.075, pupil: 0.05, color: 0x1e2a26, y: 0.46, z: 0.42 });
  const mouth = torus(0.07, 0.016, darkM, Math.PI);
  mouth.rotation.z = Math.PI;
  mouth.position.set(0, 0.32, 0.47);
  mouth.scale.y = 0.5;
  const cheekM = mat(0xff9ab8, { transparent: true, opacity: 0.6 });
  for (const s of [-1, 1]) {
    const cheek = sphere(0.05, cheekM, 1.4, 0.8, 0.4, 8);
    cheek.position.set(s * 0.27, 0.36, 0.42);
    jelly.add(cheek);
  }
  // tiny drip blobs on top for charm
  const drip = sphere(0.09, bodyM, 1, 1.2, 1, 10);
  drip.position.set(0.12, 0.86, 0.02);
  jelly.add(body, core, highlight, eyes.group, mouth, drip);
  root.add(jelly);

  const mouthAnchor = new THREE.Object3D();
  mouthAnchor.position.set(0, 0.32, 0.52);
  jelly.add(mouthAnchor);

  // spring state for jelly wobble
  let wobbleV = 0;
  let wobble = 0; // deviation of vertical scale
  let prevSquish = 0;
  let yaw = 0;
  let faintRoll = 0;
  let hopY = 0;

  function setColor(id: string) {
    const c = COLORS.find((x) => x.id === id) ?? COLORS[0];
    bodyM.color.setHex(c.body);
    coreM.color.setHex(c.core);
  }

  function update(p: PetPose, dt: number) {
    const { anim, time, t } = p;
    const moving = anim === 'walk' || anim === 'run';
    const hopFreq = anim === 'run' ? 7 : 4.2;

    // squash & stretch hop while moving / happy / dance
    let sy = 1;
    let sxz = 1;
    let y = 0;
    if (moving || anim === 'happy' || anim === 'dance') {
      const f = anim === 'happy' ? 6 : anim === 'dance' ? 5 : hopFreq;
      const ph = (time * f) % (Math.PI * 2);
      const s = Math.sin(ph);
      const airborne = Math.max(0, s);
      y = airborne * (anim === 'run' ? 0.3 : anim === 'happy' ? 0.35 : 0.2);
      // stretch when rising, squash when landing
      const vel = Math.cos(ph);
      sy = 1 + 0.22 * vel * (airborne > 0 ? 1 : 0.5) - 0.18 * Math.max(0, -s);
      sxz = 1 / Math.sqrt(sy);
    } else if (anim === 'sleep') {
      sy = 0.6;
      sxz = 1.25;
    } else if (anim === 'sit') {
      sy = 0.85;
      sxz = 1.08;
    } else if (anim === 'drag') {
      sy = 1.35;
      sxz = 0.82;
    } else if (anim === 'fall') {
      sy = 1.2 + Math.sin(time * 9) * 0.1;
      sxz = 0.9;
    } else if (anim === 'breathe') {
      sy = 1 + 0.2 * p.breath;
      sxz = 1 + 0.12 * p.breath;
    } else if (anim === 'faint') {
      sy = 0.5;
      sxz = 1.3;
    }
    // idle breathing
    const breath = Math.sin(time * (anim === 'sleep' ? 1.4 : 2.2)) * (anim === 'sleep' ? 0.03 : 0.035);
    sy += breath;
    sxz -= breath * 0.5;

    // jelly spring: squish input drives it, release boings back
    const sq = p.squish;
    if (prevSquish > 0.15 && sq < 0.05) wobbleV += prevSquish * 6; // release impulse
    prevSquish = sq;
    const k = 60;
    const damp = 5;
    wobbleV += (-k * wobble - damp * wobbleV) * dt;
    wobble += wobbleV * dt;
    sy = sy * (1 - 0.55 * sq) + wobble * 0.5;
    sxz = sxz * (1 + 0.5 * sq) - wobble * 0.3;

    jelly.scale.set(sxz, Math.max(0.2, sy), sxz);
    hopY = approach(hopY, y, 25, dt);
    root.position.y = hopY;

    // lean / glance
    let lean = 0;
    let tilt = 0;
    if (moving) lean = (anim === 'run' ? 0.3 : 0.15) * p.facing;
    if (anim === 'dance') lean = Math.sin(time * 5) * 0.25;
    if (anim === 'dizzy') lean = Math.sin(time * 5) * 0.2;
    if (anim === 'think') lean = 0.2;
    if (anim === 'listen') lean = -0.2;
    if (p.glance) tilt = -p.glance.y * 0.15;
    if (p.squishPoint && sq > 0.01) {
      lean += -p.squishPoint.x * 0.3 * sq;
      tilt += p.squishPoint.y * 0.2 * sq;
    }
    const faintTarget = anim === 'faint' ? (t < 0.5 ? 0 : Math.PI / 2) : 0;
    faintRoll = approach(faintRoll, faintTarget, 6, dt);
    jelly.rotation.z = approach(jelly.rotation.z, lean, 8, dt) + faintRoll;
    jelly.rotation.x = approach(jelly.rotation.x, tilt, 8, dt);

    let yawTarget = p.facing === 1 ? 0.55 : -0.55;
    if (!moving) yawTarget *= 0.4;
    if (p.glance) yawTarget += p.glance.x * 0.35;
    if (anim === 'spin') yawTarget = yaw + dt * 11;
    if (anim === 'tailchase') yawTarget = yaw + dt * 6;
    yaw = anim === 'spin' || anim === 'tailchase' ? yawTarget : approach(yaw, yawTarget, 6, dt);
    root.rotation.y = yaw;

    let eyeState: Parameters<Eyes['update']>[2] = 'open';
    if (anim === 'sleep' || anim === 'faint') eyeState = 'closed';
    else if (anim === 'happy' || p.pet > 0.3 || anim === 'dance' || anim === 'breathe') eyeState = 'happy';
    else if (anim === 'drag' || anim === 'fall' || anim === 'listen') eyeState = 'wide';
    else if (anim === 'dizzy') eyeState = 'dizzy';
    else if (sq > 0.25) eyeState = 'squint';
    eyes.update(dt, p.glance, eyeState, time);
    const grin = anim === 'happy' || p.pet > 0.3 || anim === 'dance';
    mouth.scale.set(grin ? 1.6 : anim === 'fall' ? 0.7 : 1, grin ? 1.2 : anim === 'fall' ? 1.4 : 0.5, 1);
    (highlight.material as THREE.MeshStandardMaterial).opacity = anim === 'sleep' ? 0.4 : 0.8;
  }

  return {
    root,
    height: 0.95,
    colors: COLORS.map((c) => ({ id: c.id, name: c.name })),
    setColor,
    update,
    mouth: mouthAnchor,
    dispose: () => disposeGroup(root),
  };
}

export const slimeRig: RigDefinition = {
  id: 'slime',
  name: 'Blub the slime',
  species: 'slime',
  personality: 'cheerful, slightly sticky, 90% water, easily impressed',
  defaultColor: 'green',
  create: createSlime,
};
