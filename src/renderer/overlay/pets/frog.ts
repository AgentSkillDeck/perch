import type { PetPalette } from '../../../shared/pet-palette.js';
import { gaitCycle } from '../../../shared/gait.js';
import * as THREE from 'three';
import type { PetPose, PetRig, RigDefinition } from './types.js';
import {
  aliasAnim,
  anticipate,
  applyComa,
  approach,
  bump,
  capsule,
  chompDip,
  clamp01,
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
  { id: 'leaf', name: 'Leaf', body: 0x6cc24a, belly: 0xf1f7c8, spot: 0x4a9a34, throat: 0xfff0b8 },
  { id: 'tree', name: 'Tree frog', body: 0xf0a63a, belly: 0xfff1cc, spot: 0xcf7d1f, throat: 0xffe6a8 },
  { id: 'poison', name: 'Poison dart', body: 0x3d8de6, belly: 0xd8ecff, spot: 0x1f3f8a, throat: 0xe6f3ff },
  { id: 'moss', name: 'Moss', body: 0x7f9a4a, belly: 0xe9ecc9, spot: 0x5a6f2e, throat: 0xf3efc9 },
];

const OWN_FOOD_ANIMS = ['chomp', 'coma'] as const;

export function createFrog(): PetRig {
  const root = new THREE.Group();
  const bodyM = mat(COLORS[0].body);
  const bellyM = mat(COLORS[0].belly);
  const spotM = mat(COLORS[0].spot);
  const throatM = mat(COLORS[0].throat);
  const darkM = mat(0x2a2320, { roughness: 0.4 });
  const cheekM = mat(0xff9f9f, { transparent: true, opacity: 0.5 });
  const tongueM = mat(0xff6f8a, { roughness: 0.35 });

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
    socket.name = 'eyeSocket';
    socket.position.set(s * 0.19, 0.16, 0.06);
    head.add(socket);
    const cheek = sphere(0.05, cheekM, 1.4, 0.9, 0.5, 8);
    cheek.position.set(s * 0.26, 0.0, 0.17);
    head.add(cheek);
  }
  // the two eye sub-groups (left, right) for per-eye yaw / lid tricks
  const eyeL = eyes.group.children[0];
  const eyeR = eyes.group.children[1];
  // throat pouch
  const throat = sphere(0.11, throatM, 1.2, 0.9, 0.9, 12);
  throat.position.set(0, -0.14, 0.17);
  head.add(skull, chin, mouthLine, eyes.group, throat);
  body.add(head);

  const mouthAnchor = new THREE.Object3D();
  mouthAnchor.position.set(0, -0.05, 0.45);
  head.add(mouthAnchor);

  // ---- tongue: thin pink rod growing out of the mouth along +z (hidden until tongueSnap) ----
  const tongue = new THREE.Group();
  tongue.position.set(0, -0.04, 0.3);
  const tongueRod = cylinder(0.022, 0.028, 1, tongueM, 8);
  tongueRod.rotation.x = Math.PI / 2;
  tongueRod.position.z = 0.5;
  const tongueTip = sphere(0.04, tongueM, 1, 1, 1, 8);
  tongueTip.position.z = 1;
  tongue.add(tongueRod, tongueTip);
  tongue.scale.set(1, 1, 0.001);
  tongue.visible = false;
  head.add(tongue);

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
  // wearing a head item: mid-hop it keeps its head level instead of throwing it back, so the hat stays in view above
  // the eyes (thrown back, the hat dropped behind them)
  let hatted = false;
  // §10 additions
  const tw = new MicroTwitch();
  const spring = new SquashSpring();
  const legExtSide = [0, 0]; // per-leg extension (shared legExt plus one-sided stretches)
  let puffK = 0; // torso puff (croak long note, offended)
  let backYaw = 0; // offended turns its back
  let comaK = 0; // feeding: on its back, very full
  let prevT = 0;
  let prevAnim = '';

  function setColor(id: string) {
    const c = COLORS.find((x) => x.id === id) ?? COLORS[0];
    bodyM.color.setHex(c.body);
    bellyM.color.setHex(c.belly);
    spotM.color.setHex(c.spot);
    throatM.color.setHex(c.throat);
  }

  /** A custom colour (src/shared/pet-palette.ts derivePalette). The only colour code added for custom colours. */
  function applyPalette(p: PetPalette) {
    bodyM.color.set(p.base);
    bellyM.color.set(p.belly);
    spotM.color.set(p.markings);
    throatM.color.set(p.light);
    eyes.setColors(p.eye);
  }

  function update(p: PetPose, dt: number) {
    const time = p.time * p.tempo;
    const t = p.t * p.tempo;
    const anim = aliasAnim(p.anim, OWN_FOOD_ANIMS);
    tw.fire(p.micro, time);
    if (p.micro.includes('blink')) eyes.blink(0.25);
    // feeding: chomp = three head dips at the treat (the usual eat is the tongue anim)
    const chomp = anim === 'chomp';
    const chompK = chomp ? chompDip(t) : 0;
    comaK = approach(comaK, anim === 'coma' ? 1 : 0, 5, dt);
    /** true on the frame `t` passes `at` (once, or every `loop` seconds) */
    const crossed = (at: number, loop = 0): boolean =>
      loop > 0 ? Math.floor((t - at) / loop) > Math.floor((prevT - at) / loop) : prevT < at && t >= at;
    const started = anim !== prevAnim;

    const moving = anim === 'walk' || anim === 'run';
    const hopping = anim === 'hop';
    const staring = anim === 'stare';
    const pleased = anim === 'happy' || p.pet > 0.3;
    const hopFreq = anim === 'run' ? 2.6 : 1.5;
    const hl = t % 2; // hop loop
    const tl = t % 2.2; // tongue loop
    const pl = t % 3.6; // puff loop
    const sq = p.squish;
    const kGlance = tw.k('glance', 0.4);
    const kThroat = tw.k('throatPulse', 0.4);

    spring.step(dt);
    if (anim === 'shrug' && started) spring.impulse(0.3); // throwLand: lands in a perfect sit

    let sitTarget = anim === 'sit' || anim === 'breathe' || anim === 'listen' || anim === 'think' || anim === 'shrug' ? 1 : 0;
    if (anim === 'faint' || comaK > 0.01) sitTarget = 0;
    const sleepTarget = anim === 'sleep' ? 1 : 0;
    sitK = approach(sitK, sitTarget, 8, dt);
    sleepK = approach(sleepK, sleepTarget, 4, dt);
    backYaw = approach(backYaw, anim === 'offended' && t > 0.3 ? Math.PI : 0, 4, dt);

    // torso puff: the long croak and the offended ball
    let puffTarget = 0;
    if (anim === 'puff') puffTarget = 0.15 * clamp01(bump(phase(pl, 1.8, 1.2)) * 1.5);
    if (anim === 'offended') puffTarget = 0.15 * (t < 1.0 ? 1 : 1 - smooth((t - 1.0) / 0.5));
    puffK = approach(puffK, puffTarget, 14, dt);

    // body pose: sit = upright-ish perched, sleep = flattened puddle
    body.rotation.x = -0.18 * sitK;
    body.position.y = 0.04 * sitK - 0.1 * sleepK;
    body.scale.set(1 + 0.08 * sleepK, 1 - 0.25 * sleepK, 1 + 0.06 * sleepK);

    // breathing + throat pouch
    const breath = anim === 'breathe' ? p.breath : Math.sin(time * (anim === 'sleep' ? 1.3 : 2.1));
    let breathAmp = anim === 'breathe' ? 0.14 : anim === 'sleep' ? 0.04 : anim === 'sit' ? 0.01 : 0.025;
    if (staring) breathAmp = 0; // freezeHide: no breathing at all
    const pf = (1 + puffK) * (1 + 0.15 * comaK); // coma: rounder belly
    torso.scale.set((1.25 + breathAmp * breath) * pf, (0.72 + breathAmp * 0.8 * breath) * pf, (1 + breathAmp * breath) * pf);
    const pulse = anim === 'breathe' ? 0.5 + 0.5 * p.breath : anim === 'sleep' ? 0.3 + 0.15 * breath : 0.5 + 0.5 * Math.sin(time * 3.2);
    let throatScale = anim === 'sleep' ? 0.6 + pulse * 0.3 : 0.75 + pulse * 0.55;
    if (staring) throatScale = 1.0; // fixed
    if (anim === 'puff') {
      // rule of three: two short, one long (0.3 s up, 0.3 s down)
      const k = Math.max(bump(phase(pl, 0, 0.6)), bump(phase(pl, 0.8, 0.6)), clamp01(bump(phase(pl, 1.8, 1.2)) * 1.5));
      throatScale = lerp(throatScale, 2.2, k);
    }
    if (anim === 'tongue') throatScale = lerp(throatScale, 1.5, bump(phase(tl, 0.6, 0.4))); // swallow
    if (anim === 'offended') throatScale = lerp(throatScale, 1.6, t < 1.0 ? 1 : 1 - smooth((t - 1.0) / 0.5));
    if (anim === 'shrug') throatScale = lerp(throatScale, 1.8, bump(phase(t, 1.0, 0.5))); // one peaceful croak
    throatScale = lerp(throatScale, 1.8, sq); // squish: the throat inflates
    throatScale *= 1 + 0.08 * kThroat; // micro 'throatPulse' adds on top
    throat.scale.set(1.2 * throatScale, 0.9 * throatScale, 0.9 * throatScale);

    // hop cycle: crouch (squash, legs fold) -> leap (stretch, legs extend) -> land
    let targetY = 0;
    let stretch = 0;
    let ext = 0;
    if (moving) {
      const ph = gaitCycle(p.gait);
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
    if (hopping) {
      // hop in place: 0.3 s crouch (squash 15%), 0.5 s in the air (stretch 20%, apex 0.17), land with 25% squash, then still
      const a = anticipate(hl, 0, 0.3, 0.5);
      if (hl < 0.3) {
        stretch = a * 0.43;
        ext = 0;
      } else if (hl < 0.8) {
        const k = (hl - 0.3) / 0.5;
        targetY = Math.sin(k * Math.PI) * 0.17;
        stretch = 0.2 * (k < 0.5 ? 1 : 1 - (k - 0.5) * 2);
        ext = k < 0.8 ? 1 : 1 - (k - 0.8) / 0.2;
      }
      if (crossed(0.8, 2)) spring.impulse(0.25);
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
    bob = approach(bob, targetY, hopping ? 40 : 20, dt);
    stretchK = approach(stretchK, stretch, 22, dt);
    legExt = approach(legExt, ext, 18, dt);
    root.position.y = bob;

    // wake stretch: one back leg (right) extends fully behind, 0.6-1.6 s
    let sideStretch = 0;
    if (anim === 'stretch') {
      const k = phase(t, 0.6, 1.0);
      if (k >= 0) sideStretch = Math.min(1, overshoot(Math.min(1, k * 2)));
      else if (t >= 1.6) sideStretch = 1 - smooth((t - 1.6) / 0.4);
    }

    // back legs
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      legExtSide[i] = approach(legExtSide[i], Math.max(ext, i === 1 ? sideStretch : 0), 18, dt);
      const le = legExtSide[i];
      let thighRx = -0.2 + 2.6 * le; // knee forward when folded, trailing down-back when extended
      let thighRz = 0;
      let shinRx = -0.8 + 3.4 * le;
      if (anim === 'fall') {
        thighRz = s * 0.7;
      }
      if (anim === 'drag') {
        thighRx = 1.5 + Math.sin(time * 3 + i) * 0.15;
        shinRx = 2.8;
      }
      if (sleepK > 0) {
        thighRz = lerp(thighRz, s * 0.5, sleepK);
        thighRx = lerp(thighRx, -0.3, sleepK);
      }
      if (sitK > 0) thighRx = lerp(thighRx, -0.35, sitK * (1 - le));
      if (anim === 'dance') {
        thighRz = s * (0.3 + Math.sin(time * 6 + i * Math.PI) * 0.3);
      }
      if (hopping && hl >= 0.3 && hl < 0.8) thighRz = s * 0.3; // legs splayed in the air
      if (i === 1) thighRz += s * 0.35 * sideStretch;
      // the stretched leg reaches straight back, level with the floor (it used to point down through it)
      if (i === 1) thighRx += 1.0 * sideStretch;
      if (i === 1) shinRx -= 1.2 * sideStretch;
      if (comaK > 0) {
        thighRx = lerp(thighRx, 1.2 + 0.2 * Math.sin(time * 1.5 + i), comaK); // legs in the air
        thighRz = lerp(thighRz, s * 0.5, comaK);
        shinRx = lerp(shinRx, 1.4, comaK);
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
      if (moving || hopping) rx = -0.15 - legExt * 1.1;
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
      if (anim === 'stretch' && t >= 0.6 && t < 2.0) rx = -0.15 - 0.5 * sideStretch; // braces on the front feet
      if (sleepK > 0) {
        rz = lerp(rz, s * 0.5, sleepK);
        rx = lerp(rx, 0.4, sleepK);
      }
      if (sitK > 0 && anim !== 'think' && anim !== 'wave') rx = lerp(rx, 0.1, sitK);
      arms[i].rotation.z = approach(arms[i].rotation.z, rz, 16, dt);
      arms[i].rotation.x = approach(arms[i].rotation.x, rx, 16, dt);
    }

    // head
    let headYaw = 0;
    let headPitch = 0.18 * sitK;
    let headRoll = 0;
    if (p.glance && !staring) {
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
    // in the air the body tips back (pitch below): bare, the head goes back further; hatted, it cancels the body's tip
    if (moving || hopping) headPitch += hatted ? legExt * 0.15 + stretchK * 0.2 : -legExt * 0.35;
    // --- new anims ---
    if (anim === 'tongue') {
      headRoll = 0.2 * smooth(tl / 0.4) * (tl < 0.6 ? 1 : 1 - smooth((tl - 0.6) / 0.3)); // silent head-tilt anticipation
      if (p.glance) headYaw += p.glance.x * 0.3 * smooth(tl / 0.4);
    }
    if (anim === 'puff') headRoll = Math.sin(time * 1.5) * 0.06; // sways with the croak
    if (anim === 'offended') headPitch = t < 0.3 ? -0.1 : 0.1;
    if (anim === 'stretch') headPitch += 0.15 * (1 - smooth(t / 0.8)) - 0.15 * sideStretch;
    if (anim === 'stare') headPitch = 0;
    if (chomp) headPitch += 0.3 + 0.3 * chompK; // nose down to the treat, three dips
    // micro 'glance': the head yaws a touch (one eye does the real work below)
    if (p.glance && !staring) headYaw += p.glance.x * 0.15 * kGlance;
    head.rotation.y = approach(head.rotation.y, headYaw, 10, dt);
    head.rotation.x = approach(head.rotation.x, headPitch, 10, dt);
    head.rotation.z = approach(head.rotation.z, headRoll, 10, dt);
    head.position.y = lerp(0.46, 0.5, sitK) - 0.08 * sleepK;
    head.position.z = 0.14 + 0.04 * sleepK;

    // tongue (tongueSnap): out for ~150 ms at 0.4 s of each loop
    const tongueK = anim === 'tongue' ? bump(phase(tl, 0.4, 0.15)) : 0;
    tongue.visible = tongueK > 0.01;
    tongue.scale.z = Math.max(0.001, 0.9 * tongueK);

    // eyes
    eyes.blinkEnabled = !staring;
    let eyeState: Parameters<Eyes['update']>[2] = 'open';
    if (anim === 'sleep' || anim === 'faint' || comaK > 0.5) eyeState = 'closed';
    else if (pleased || anim === 'dance' || anim === 'breathe' || (chomp && t > 1.2)) eyeState = 'happy';
    else if (anim === 'drag' || anim === 'fall' || anim === 'listen') eyeState = 'wide';
    else if (anim === 'dizzy') eyeState = 'dizzy';
    else if (anim === 'offended' || sq > 0.25) eyeState = 'squint';
    // wake: one eye opens first (lid override + the other eye held shut), then both half, then open
    let lid = -1;
    let shutR = 1;
    if (anim === 'stretch') {
      if (t < 0.4) {
        lid = 0.5;
        shutR = 0.16; // right eye still shut → effectively 0.08 open on that side
      } else if (t < 0.8) lid = 0.5;
    }
    eyes.lidOverride = lid;
    eyeR.scale.y = approach(eyeR.scale.y, shutR, 20, dt);
    let look = p.glance;
    if (anim === 'tongue' && p.glance && tl < 0.6) look = { x: p.glance.x * 1.6, y: p.glance.y * 1.6 }; // tracks the fly hard
    if (anim === 'shrug' && crossed(0.6)) eyes.blink(0.6);
    // napping through a sleepy stretch or roll-over (touch.ts): it never opens its eyes
    if (p.asleep) eyeState = 'closed';
    eyes.update(dt, look, eyeState, time);
    // per-eye yaw: stare crosses both eyes every ~3 s; micro 'glance' turns one eye only
    const cross = staring ? bump(phase(time % 3, 2.5, 0.5)) : 0;
    let yawL = 0.5 * cross;
    let yawR = -0.5 * cross;
    if (p.glance) yawR += p.glance.x * 0.6 * kGlance;
    eyeL.rotation.y = approach(eyeL.rotation.y, yawL, 24, dt);
    eyeR.rotation.y = approach(eyeR.rotation.y, yawR, 24, dt);
    // eyes retract while swallowing; bulge upward under a squish
    const retract = anim === 'tongue' ? bump(phase(tl, 0.6, 0.4)) : 0;
    eyes.group.position.y = -0.08 * retract + 0.05 * sq;
    const es = 1 - 0.3 * retract;
    eyes.group.scale.set(es, es, es);
    mouthLine.scale.y = pleased || anim === 'dance' ? 0.9 : anim === 'fall' || anim === 'drag' ? 1.1 : anim === 'sleep' ? 0.2 : 0.5;
    mouthLine.scale.x = anim === 'fall' ? 0.6 : 1;
    if (anim === 'tongue' && tl >= 0.35 && tl < 0.6) mouthLine.scale.y = 1.0;
    if (chompK > 0) mouthLine.scale.y = 0.5 + 0.9 * chompK;

    // facing
    let yawTarget = p.facing === 1 ? 1.05 : -1.05;
    if (!moving && anim !== 'tailchase' && anim !== 'spin') yawTarget *= 0.3;
    if (anim === 'spin') yawTarget = yaw + dt * 11;
    if (anim === 'tailchase') yawTarget = yaw + dt * 6;
    if (hopping) yawTarget = lerp(yawTarget, 0, glanceAtUser(hl, 0.9, 0.4)); // a look at the user after each landing
    yawTarget += backYaw; // offended turns its back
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
    if (moving || hopping) pitch = -legExt * 0.15 - stretchK * 0.2;
    if (anim === 'puff') roll = Math.sin(time * 1.5) * 0.05; // gentle sway
    if (anim === 'stretch') pitch = -0.12 * sideStretch; // nose down as the leg goes back
    const faintTarget = anim === 'faint' ? (t < 0.5 ? 0 : Math.PI / 2) : 0;
    faintRoll = approach(faintRoll, faintTarget, 6, dt);
    root.rotation.z = roll + faintRoll;
    root.rotation.x = pitch;
    if (anim === 'faint' && t < 0.5) root.position.y = Math.sin(t * Math.PI * 2) * 0.12 + 0.02;
    if (faintRoll > 0.3) root.position.y = 0.4 * (faintRoll / (Math.PI / 2));
    applyComa(root, comaK, 0.8);

    // squash & stretch + squish (all volume preserving)
    const ss = squishScale(sq, 0.85);
    const st = Math.max(0.2, 1 + stretchK);
    const sy = ss.sy * spring.sy * st;
    const sxz = (ss.sxz * spring.sxz) / Math.sqrt(st);
    root.scale.set(sxz, sy, sxz);
    if (p.squishPoint && sq > 0.01) {
      root.rotation.z += -p.squishPoint.x * 0.25 * sq;
      root.rotation.x += p.squishPoint.y * 0.15 * sq;
    }
    prevT = t;
    prevAnim = anim;
  }

  return {
    root,
    eyeState: () => eyes.state,
    height: 0.8,
    colors: COLORS.map((c) => ({ id: c.id, name: c.name })),
    setColor,
    applyPalette,
    update,
    mouth: mouthAnchor,
    head,
    setHeadwear: (id: string | null) => {
      hatted = !!id;
    },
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
