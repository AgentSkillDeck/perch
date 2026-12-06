import type { PetPalette } from '../../../shared/pet-palette.js';
import * as THREE from 'three';
import type { PetPose, PetRig, RigDefinition } from './types.js';
import {
  aliasAnim,
  anticipate,
  applyComa,
  approach,
  bump,
  chompDip,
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
} from './rig-utils.js';

const COLORS = [
  { id: 'classic', name: 'Classic', body: 0x23252e, head: 0x23252e, belly: 0xfbfbf7, face: 0xfbfbf7, beak: 0xff9a2e, feet: 0xff9a2e, patch: 0 },
  { id: 'emperor', name: 'Emperor', body: 0x1f2230, head: 0x15171f, belly: 0xfbf7ea, face: 0xfbf7ea, beak: 0xf0a040, feet: 0x2c2f3a, patch: 0xffc63a },
  { id: 'blue', name: 'Little blue', body: 0x4e6a8f, head: 0x4e6a8f, belly: 0xf4f7fb, face: 0xf4f7fb, beak: 0x4a4f5a, feet: 0xd9b6a0, patch: 0 },
  { id: 'chick', name: 'Fluffy chick', body: 0xb7bcc6, head: 0x3a3d47, belly: 0xd6dae2, face: 0xf6f6f2, beak: 0x3a3d47, feet: 0x3a3d47, patch: 0 },
];

const TAU = Math.PI * 2;
const OWN_FOOD_ANIMS = ['chomp', 'coma'] as const;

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

  // tumble pivot: the body hangs from a group at its centre so end-over-end spins stay inside the pet box
  const PIVOT_Y = 0.47;
  const pivot = new THREE.Group();
  pivot.position.y = PIVOT_Y;
  pivot.add(body);
  root.add(pivot);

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
  // §10 additions
  const tw = new MicroTwitch();
  const spring = new SquashSpring();
  let puffK = 0; // shiverHuddle feather puff
  let tumbleA = 0; // accumulated end-over-end angle
  let backYaw = 0; // offended: turns its back
  let comaK = 0; // feeding: on its back, very full
  let prevT = 0;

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

  /** A custom colour (src/shared/pet-palette.ts derivePalette). The only colour code added for custom colours. */
  function applyPalette(p: PetPalette) {
    bodyM.color.set(p.base);
    headM.color.set(p.base);
    bellyM.color.set(p.belly);
    faceM.color.set(p.belly);
    beakM.color.set(p.beak ?? p.nose);
    feetM.color.set(p.feet ?? p.nose);
    for (const x of patches) x.visible = false;
    eyes.setColors(p.eye);
  }

  function update(p: PetPose, dt: number) {
    const time = p.time * p.tempo;
    const t = p.t * p.tempo;
    const anim = aliasAnim(p.anim, OWN_FOOD_ANIMS);
    tw.fire(p.micro, time);
    if (p.micro.includes('blink')) eyes.blink(0.16);
    // feeding: chomp = three beak dips at the treat
    const chomp = anim === 'chomp';
    const chompK = chomp ? chompDip(t) : 0;
    comaK = approach(comaK, anim === 'coma' ? 1 : 0, 5, dt);
    /** true on the frame `t` passes `at` (once, or every `loop` seconds) */
    const crossed = (at: number, loop = 0): boolean =>
      loop > 0 ? Math.floor((t - at) / loop) > Math.floor((prevT - at) / loop) : prevT < at && t >= at;

    const walking = anim === 'walk';
    const sliding = anim === 'run';
    const bellySlide = anim === 'slide' && t >= 1.0;
    const happy = anim === 'happy' || p.pet > 0.3;
    const panic = anim === 'fall' || anim === 'drag';
    const stepFreq = 9;
    const gl = t % 2.8; // groom loop
    const fl = t % 2; // flap loop
    const kGlance = tw.k('glance', 0.4);
    const kShiverM = tw.k('shiver', 0.3);
    const kFeather = tw.k('feather', 0.6);
    const rFeather = Math.max(0, tw.raw('feather', 0.6));
    const sq = p.squish;

    spring.step(dt);
    slideK = approach(slideK, sliding || bellySlide ? 1 : 0, bellySlide ? 14 : 6, dt);
    let sitTarget = anim === 'sit' || anim === 'breathe' || anim === 'think' ? 1 : 0;
    if (anim === 'faint' || comaK > 0.01) sitTarget = 0;
    sitK = approach(sitK, sitTarget, 6, dt);
    sleepK = approach(sleepK, anim === 'sleep' ? 1 : 0, 4, dt);
    puffK = approach(puffK, anim === 'shiver' ? 1 : 0, 8, dt);
    backYaw = approach(backYaw, anim === 'offended' && t > 0.7 ? Math.PI : 0, 3, dt);
    if (anim === 'tumble') {
      tumbleA += dt * 9;
    } else {
      const near = Math.round(tumbleA / TAU) * TAU;
      tumbleA = approach(tumbleA, near, 8, dt);
      if (Math.abs(tumbleA - near) < 1e-3) tumbleA = 0;
    }

    // idle (standGuard): every ~10 s a tiny posture correction, chest out 3% for 0.4 s
    const chest = anim === 'idle' && time % 10 < 0.4 ? bump((time % 10) / 0.4) : 0;

    // extra body pitch from the choreographed anims
    let bodyPitchExtra = -0.05 * chest;
    if (anim === 'flap') bodyPitchExtra += 0.35 * bump(phase(fl, 0.6, 0.4)); // lands with a small bow
    if (anim === 'shrug') bodyPitchExtra += 0.3 * bump(phase(t, 1.0, 0.4)); // bow toward the cursor
    if (anim === 'slide') bodyPitchExtra += -0.15 * smooth(t / 0.4) * (1 - slideK); // lean back before the dive
    if (anim === 'offended' && t > 0.7) bodyPitchExtra += -0.08 * smooth((t - 0.7) / 0.5); // chest up, haughty
    if (anim === 'shiver') bodyPitchExtra += 0.1 * puffK; // hunched

    // body pitch: slide lies flat on the belly, sit flops forward a little, sleep hunches
    const bodyPitch = 1.3 * slideK + 0.4 * sitK + 0.12 * sleepK + bodyPitchExtra;
    body.rotation.x = bodyPitch;
    body.position.y = -PIVOT_Y + 0.2 * slideK + 0.03 * sitK - 0.04 * sleepK;
    body.position.z = -0.1 * slideK - 0.06 * sitK;
    body.scale.set(1 + 0.05 * sleepK + 0.1 * puffK + 0.03 * chest, 1 - 0.08 * sleepK + 0.1 * puffK, 1 + 0.04 * sleepK + 0.1 * puffK + 0.03 * chest);

    // breathing
    const breath = anim === 'breathe' ? p.breath : Math.sin(time * (anim === 'sleep' ? 1.4 : 2.2));
    const breathAmp = anim === 'breathe' ? 0.12 : anim === 'sleep' ? 0.035 : 0.018;
    torso.scale.set(1 + breathAmp * breath, 1.25 + breathAmp * 0.6 * breath, 0.95 + breathAmp * breath);
    if (comaK > 0) torso.scale.multiplyScalar(1 + 0.15 * comaK); // rounder belly

    // feet: tiny shuffle, tuck when sliding / sitting, dangle when dragged, splay when falling
    for (let i = 0; i < 2; i++) {
      const leg = feet[i];
      const ph = i === 0 ? 0 : Math.PI;
      let rx = 0;
      let rz = 0;
      let ly = 0.07;
      if (walking) {
        rx = Math.sin(p.gait + ph) * 0.35;
        ly = 0.07 + Math.max(0, Math.cos(p.gait + ph)) * 0.035;
      }
      if (anim === 'drag') rx = 0.45 + Math.sin(time * 3 + i * 2) * 0.2;
      if (anim === 'fall') {
        rx = -0.4 + Math.sin(time * 16 + ph) * 0.4;
        rz = (i === 0 ? -1 : 1) * 0.45;
      }
      if (anim === 'dance') rx = Math.sin(time * 8 + ph) * 0.4;
      // bellySlide: 3 mini steps before the dive
      if (anim === 'slide' && t >= 0.4 && t < 0.9) {
        rx = Math.sin((t - 0.4) * TAU * 6 + ph) * 0.35;
        ly = 0.07 + Math.max(0, Math.cos((t - 0.4) * TAU * 6 + ph)) * 0.03;
      }
      if (anim === 'flap' && fl > 0.2 && fl < 0.6) rx = 0.5; // tucked in the hop
      if (anim === 'tumble') {
        rz = (i === 0 ? -1 : 1) * 0.5;
        rx = -0.4;
      }
      rx = lerp(rx, 1.2, slideK);
      rx = lerp(rx, -0.4, sitK); // sat back on its heels: toes tip up (they used to point down through the floor)
      if (comaK > 0) {
        rx = lerp(rx, -0.7 + 0.25 * Math.sin(time * 1.5 + i), comaK); // feet in the air
        rz = lerp(rz, (i === 0 ? -1 : 1) * 0.4, comaK);
      }
      leg.rotation.x = approach(leg.rotation.x, rx, 16, dt);
      leg.rotation.z = approach(leg.rotation.z, rz, 16, dt);
      leg.position.y = ly;
    }

    // flippers
    const flipRate = anim === 'flap' || anim === 'groom' ? 50 : 16;
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      let rz = s * 0.2;
      let rx = 0;
      if (walking) {
        rz = s * 0.35;
        rx = Math.sin(p.gait + (i === 0 ? 0 : Math.PI)) * 0.2;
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
      // --- new anims ---
      if (anim === 'groom' && gl >= 1.6 && gl < 2.2) {
        const k = (gl - 1.6) / 0.6;
        rz = s * (0.5 + Math.sin(k * 0.6 * TAU * 16 + i * Math.PI) * 0.25 * (1 - k));
      }
      if (anim === 'flap') {
        rz = s * (0.9 + Math.sin(t * TAU * 8) * 0.6); // 8 Hz flap, no lift
        if (fl > 0.2 && fl < 0.6) rz = s * (2.0 + Math.sin(t * TAU * 8) * 0.3); // both up in the hop
      }
      if (anim === 'shiver') {
        rz = s * 0.02; // wrapped to the front
        rx = 0.9;
      }
      if (anim === 'tumble') rz = s * 1.4;
      if (anim === 'offended' && i === 1) {
        if (t < 0.7) {
          const k = overshoot(t / 0.3);
          rz = 2.4 * k; // raised in objection
          rx = -0.3 * k;
        } else {
          const k = smooth((t - 0.7) / 0.4);
          rz = lerp(2.4, 0.2, k);
          rx = lerp(-0.3, 0, k);
        }
      }
      if (anim === 'shrug') {
        const k = phase(t, 0.3, 0.7);
        if (k >= 0) {
          // alternate sweeps down the belly
          rx = 0.5 + Math.sin(k * TAU * 2 + i * Math.PI) * 0.45;
          rz = s * 0.05;
        }
      }
      if (anim === 'stretch') {
        if (t < 0.5 && i === 0) {
          // the head was tucked under this flipper
          const k = 1 - smooth(t / 0.5);
          rz = s * (0.2 + 1.7 * k);
          rx = -0.4 * k;
        }
        const k = phase(t, 0.5, 0.8);
        if (k >= 0) rz = s * (0.2 + 1.8 * overshoot(k));
        else if (t >= 1.3) rz = s * lerp(2.0, 0.2, smooth((t - 1.3) / 0.5));
      }
      // micro 'feather': the right flipper smooths down the chest
      if (i === 1 && kFeather > 0) {
        rx = lerp(rx, 0.3 + 0.8 * rFeather, kFeather);
        rz = lerp(rz, s * 0.05, kFeather);
      }
      // squish: flippers stick out
      rz = lerp(rz, s * 1.3, sq);
      // slide: flippers sweep back along the body
      rz = lerp(rz, s * 0.25, slideK);
      rx = lerp(rx, 1.3, slideK);
      rz = lerp(rz, s * 0.1, sleepK);
      flippers[i].rotation.z = approach(flippers[i].rotation.z, rz, flipRate, dt);
      flippers[i].rotation.x = approach(flippers[i].rotation.x, rx, flipRate, dt);
    }

    // head: counter the body pitch so it looks forward (and up when sliding)
    let headYaw = 0;
    let headPitch = 0;
    let headRoll = 0;
    if (p.glance) {
      headYaw = p.glance.x * 0.4;
      headPitch = -p.glance.y * 0.25;
      // micro 'glance': an extra head swivel toward the cursor (the pupils already lead)
      headYaw += p.glance.x * 0.5 * kGlance;
      headPitch += -p.glance.y * 0.3 * kGlance;
    }
    if (walking) headRoll = Math.sin(p.gait * 0.5) * 0.06;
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
    // --- new anims ---
    let nibble = 0;
    if (anim === 'groom') {
      if (gl < 1.6) {
        nibble = bump(((gl / 1.6) * 4) % 1); // 4 nibbles into the chest
        headPitch = 0.9 - 0.25 * nibble;
        headYaw = 0.15;
        headRoll = 0.08;
      } else if (gl < 2.2) {
        const k = (gl - 1.6) / 0.6;
        headRoll = Math.sin(k * 0.6 * TAU * 16) * 0.3 * (1 - k); // shake, decaying
        headPitch = 0.1;
      }
    }
    if (anim === 'stare') {
      let w = 0;
      if (t < 1.5) w = smooth(t / 1.5);
      else if (t < 2.8) w = 1;
      else if (t < 3.6) w = 1 - smooth((t - 2.8) / 0.8);
      headYaw = lerp(0, -yaw, w); // counter the body yaw → faces the camera
      headPitch = 0;
      headRoll = 0;
      if (crossed(2.5)) eyes.blink(0.5);
    }
    if (anim === 'shiver') headPitch = 0.15;
    if (anim === 'tumble') headPitch = 0.1;
    if (anim === 'offended') {
      headPitch = t < 0.7 ? -0.1 : -0.2; // head high
      headYaw = t < 0.7 ? 0.2 : 0;
    }
    if (anim === 'shrug') headPitch = 0.25 * bump(phase(t, 1.0, 0.4));
    if (anim === 'flap') headPitch = -0.08 + 0.15 * bump(phase(fl, 0.6, 0.4));
    if (anim === 'stretch') {
      const k = smooth(t / 0.5);
      headYaw = lerp(-1.2, 0, k); // head out from under the flipper
      headPitch = lerp(0.35, -0.1, k);
      if (t >= 1.3) headPitch = lerp(-0.1, 0, smooth((t - 1.3) / 0.5));
    }
    if (p.pet > 0.05) {
      headPitch += -0.25 * p.pet;
      headRoll += Math.sin(time * 6) * 0.15 * p.pet;
    }
    if (chomp) headPitch += 0.5 + 0.35 * chompK; // beak down to the treat, three dips
    headPitch = lerp(headPitch, -1.15 + Math.sin(time * 6) * 0.05, slideK);
    headPitch = lerp(headPitch, -0.3, sitK);
    headPitch = lerp(headPitch, 0.22, sleepK);
    const headRate = anim === 'groom' ? 60 : 10;
    head.rotation.y = approach(head.rotation.y, headYaw, headRate, dt);
    head.rotation.x = approach(head.rotation.x, headPitch, headRate, dt);
    head.rotation.z = approach(head.rotation.z, headRoll, headRate, dt);
    head.position.y = 0.8 - 0.03 * sleepK - 0.03 * slideK;

    // eyes + beak
    let eyeState: Parameters<Eyes['update']>[2] = 'open';
    if (anim === 'sleep' || anim === 'faint' || comaK > 0.5) eyeState = 'closed';
    else if (happy || anim === 'dance' || anim === 'breathe' || (chomp && t > 1.2)) eyeState = 'happy';
    else if (panic || anim === 'listen' || anim === 'tumble') eyeState = 'wide';
    else if (anim === 'dizzy') eyeState = 'dizzy';
    else if (anim === 'shiver' || sq > 0.25) eyeState = 'squint';
    else if (anim === 'offended' && t > 0.7) eyeState = 'half';
    else if (anim === 'stretch' && t < 0.5) eyeState = 'half';
    const look = anim === 'stare' ? { x: 0, y: 0 } : p.glance;
    // napping through a sleepy stretch or roll-over (touch.ts): it never opens its eyes
    if (p.asleep) eyeState = 'closed';
    eyes.update(dt, look, eyeState, time);
    let openTarget = 0;
    if (panic) openTarget = 0.5 + Math.sin(time * 18) * 0.15;
    else if (anim === 'happy') openTarget = 0.3;
    else if (anim === 'dance') openTarget = 0.15 + Math.abs(Math.sin(time * 8)) * 0.15;
    else if (sliding || bellySlide) openTarget = 0.25;
    else if (anim === 'groom') openTarget = 0.25 * nibble;
    else if (anim === 'tumble') openTarget = 0.3;
    else if (anim === 'stretch' && t > 0.5 && t < 1.3) openTarget = 0.35; // yawns into the stretch
    if (chompK > 0) openTarget = 0.5 * chompK;
    beakOpen = approach(beakOpen, openTarget, anim === 'groom' || chomp ? 30 : 14, dt);
    lowerBeak.rotation.x = Math.PI / 2 + beakOpen;

    // whole-body motion
    let targetY = 0;
    let airStretch = 0;
    if (walking) targetY = Math.abs(Math.sin(p.gait)) * 0.02;
    if (sliding || bellySlide) targetY = Math.abs(Math.sin(time * 5)) * 0.03;
    if (anim === 'happy') targetY = Math.abs(Math.sin(t * 9)) * 0.17;
    if (anim === 'dance') targetY = Math.abs(Math.sin(time * 8)) * 0.1;
    if (p.pet > 0.3) targetY = Math.abs(Math.sin(time * 7)) * 0.03;
    if (anim === 'flap') {
      // rises on toes, one hop at 0.2-0.6 s of each loop: crouch wind-up, stretch in the air, squash on landing
      targetY = 0.04 + 0.12 * bump(phase(fl, 0.2, 0.4));
      const a = anticipate(fl, 0.05, 0.15, 0.4);
      airStretch = a < 0 ? a * 0.3 : 0.1 * bump(phase(fl, 0.2, 0.4));
      if (crossed(0.6, 2)) spring.impulse(0.18);
    }
    bob = approach(bob, targetY, anim === 'flap' ? 40 : 20, dt);
    root.position.y = bob;

    // facing / spin
    const moving = walking || sliding || bellySlide;
    let yawTarget = p.facing === 1 ? 1.05 : -1.05;
    if (!moving && anim !== 'tailchase' && anim !== 'spin') yawTarget *= 0.3;
    if (anim === 'spin') yawTarget = yaw + dt * 11;
    if (anim === 'tailchase') yawTarget = yaw + dt * 7;
    if (anim === 'shrug') yawTarget = lerp(yawTarget, 0, glanceAtUser(t, 1.0, 0.6)); // bows to the user
    yawTarget += backYaw; // offended turns its back
    yaw = anim === 'spin' || anim === 'tailchase' ? yawTarget : approach(yaw, yawTarget, 7, dt);
    root.rotation.y = yaw;

    // roll / pitch
    let rollT = 0;
    let pitchT = 0;
    let hfRoll = 0; // high-frequency roll, applied without smoothing
    if (walking) rollT = Math.sin(p.gait) * 0.13;
    if (sliding || bellySlide) rollT = Math.sin(time * 5) * 0.04;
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
    if (anim === 'shiver') hfRoll += Math.sin(time * TAU * 12) * 0.01;
    if (anim === 'groom' && gl >= 1.6 && gl < 2.2) {
      const k = (gl - 1.6) / 0.6;
      hfRoll += Math.sin(k * 0.6 * TAU * 16 - 0.8) * 0.08 * (1 - k); // the shake travels head → tail
    }
    hfRoll += Math.sin(time * TAU * 20) * 0.02 * kShiverM; // micro 'shiver'
    roll = approach(roll, rollT, 14, dt);
    pitch = approach(pitch, pitchT, 10, dt);
    const faintTarget = anim === 'faint' ? (t < 0.5 ? 0 : Math.PI / 2) : 0;
    faintRoll = approach(faintRoll, faintTarget, 6, dt);
    root.rotation.z = roll + hfRoll + faintRoll;
    root.rotation.x = pitch;
    pivot.rotation.x = tumbleA;
    if (anim === 'faint' && t < 0.5) root.position.y = Math.sin(t * Math.PI * 2) * 0.12 + 0.02;
    if (faintRoll > 0.3) root.position.y = 0.3 * (faintRoll / (Math.PI / 2));
    applyComa(root, comaK, 1.05);

    // squish (volume preserving) + landing spring + air stretch
    const ss = squishScale(sq, 0.85);
    const sy = ss.sy * spring.sy * (1 + airStretch);
    const sxz = (ss.sxz * spring.sxz) / Math.sqrt(Math.max(0.2, 1 + airStretch));
    root.scale.set(sxz, sy, sxz);
    if (p.squishPoint && sq > 0.01) {
      root.rotation.z += -p.squishPoint.x * 0.25 * sq;
      root.rotation.x += p.squishPoint.y * 0.15 * sq;
    }
    prevT = t;
  }

  return {
    root,
    eyeState: () => eyes.state,
    height: 1.05,
    colors: COLORS.map((c) => ({ id: c.id, name: c.name })),
    setColor,
    applyPalette,
    update,
    mouth: mouthAnchor,
    head,
    dispose: () => disposeGroup(root),
  };
}

export const penguinRig: RigDefinition = {
  id: 'penguin',
  name: 'Pascal the penguin',
  species: 'penguin',
  personality: 'dignified, formal, secretly loves sliding, hates the heat',
  defaultColor: 'classic',
  create: createPenguin,
};
