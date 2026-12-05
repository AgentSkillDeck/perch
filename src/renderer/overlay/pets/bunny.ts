import type { PetPalette } from '../../../shared/pet-palette.js';
/**
 * Bunny rig (Clover): a dumpling with ears. See design/species-additions/bunny-hamster.md §1.
 *
 * Anim map: hop = binky (rump and head counter-twist, feet kick out), melt = side flop, reach = periscope,
 * offended = thump (one hind foot stamps, dust ring), sniff = chin-mark, knead = dig, groom = face wash,
 * sleep = eyes-open nap (lids at 0.3, nose twitch stops), walk/run = hop gait driven by pose.gait,
 * chomp = nibble, refusePush = nose-push, coma = long flop.
 */
import { gaitCycle } from '../../../shared/gait.js';
import * as THREE from 'three';
import type { PetPose, PetRig, RigDefinition } from './types.js';
import {
  aliasAnim,
  anticipate,
  approach,
  box,
  bump,
  capsule,
  clamp01,
  disposeGroup,
  Eyes,
  glanceAtUser,
  hitStop,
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
  { id: 'white', name: 'Cloud white', body: 0xf6f2ec, accent: 0xe8dfd6, belly: 0xfffaf4, extra: 0xf3b6c0, lop: false, dutch: false },
  { id: 'lop-grey', name: 'Grey lop', body: 0x9a9aa3, accent: 0x7d7d87, belly: 0xe9e6ea, extra: 0xe9a6b4, lop: true, dutch: false },
  { id: 'brown', name: 'Wild brown', body: 0x9a7352, accent: 0x7a583d, belly: 0xe8d6c2, extra: 0xd99aa0, lop: false, dutch: false },
  { id: 'dutch', name: 'Dutch', body: 0x2b2522, accent: 0xf7f3ee, belly: 0xf7f3ee, extra: 0xe39aa4, lop: false, dutch: true },
];

const OWN_FOOD_ANIMS = ['chomp', 'coma', 'refusePush'] as const;

export function createBunny(): PetRig {
  const root = new THREE.Group();
  const bodyM = mat(COLORS[0].body, { roughness: 0.9 });
  const accentM = mat(COLORS[0].accent, { roughness: 0.9 });
  const bellyM = mat(COLORS[0].belly, { roughness: 0.95 });
  const extraM = mat(COLORS[0].extra, { roughness: 0.6 });
  const blushM = mat(COLORS[0].extra, { transparent: true, opacity: 0.5, roughness: 0.7 });
  const toothM = mat(0xffffff, { roughness: 0.3 });
  const dustM = mat(0xd9cfc0, { transparent: true, opacity: 0.6, roughness: 1 });
  const sparkM = mat(0xfff2a8, { emissive: 0xfff2a8, emissiveIntensity: 0.8, transparent: true, opacity: 0.9 });

  // ---- body (dumpling) ----
  const body = new THREE.Group();
  const torso = sphere(0.32, bodyM, 1.05, 0.9, 1.15);
  torso.position.y = 0.32;
  const chest = sphere(0.26, bellyM, 0.9, 0.7, 1);
  chest.position.set(0, 0.26, 0.14);
  // Dutch saddle: a white band wrapping the front of the body (visible only for dutch)
  const saddle = sphere(0.33, accentM, 1.02, 0.6, 1.0);
  saddle.position.set(0, 0.3, 0.12);
  saddle.visible = false;
  body.add(torso, chest, saddle);

  // ---- rump group: hips, hind feet and the pom tail (pivot at the back of the body) ----
  const rump = new THREE.Group();
  rump.position.set(0, 0.26, -0.18);
  const hindFeet: THREE.Mesh[] = [];
  for (const s of [-1, 1]) {
    const foot = sphere(0.09, bodyM, 0.8, 0.45, 1.8);
    foot.position.set(s * 0.2, -0.21, 0.22);
    rump.add(foot);
    hindFeet.push(foot);
  }
  const tail = new THREE.Group();
  tail.position.set(0, 0.02, -0.2);
  const pom = sphere(0.08, bellyM);
  tail.add(pom);
  rump.add(tail);
  body.add(rump);

  // ---- front paws ----
  const paws: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const paw = new THREE.Group();
    paw.position.set(s * 0.13, 0.22, 0.22);
    const upper = capsule(0.045, 0.12, bodyM);
    upper.position.y = -0.07;
    const tip = sphere(0.05, accentM, 1, 0.7, 1.1, 10);
    tip.position.set(0, -0.15, 0.02);
    paw.add(upper, tip);
    body.add(paw);
    paws.push(paw);
  }

  // ---- head ----
  const head = new THREE.Group();
  head.position.set(0, 0.72, 0.12);
  const skull = sphere(0.26, bodyM, 1.08, 0.95, 0.95);
  const blaze = box(0.09, 0.34, 0.12, accentM); // Dutch white blaze up the face
  blaze.position.set(0, 0.02, 0.2);
  blaze.visible = false;
  head.add(skull, blaze);
  for (const s of [-1, 1]) {
    const puff = sphere(0.09, bellyM, 1.1, 0.85, 0.9, 12);
    puff.position.set(s * 0.08, -0.08, 0.2);
    head.add(puff);
    const blush = sphere(0.045, blushM, 1.3, 0.8, 0.5, 8);
    blush.position.set(s * 0.2, -0.05, 0.14);
    head.add(blush);
  }
  const nose = sphere(0.03, extraM, 1.1, 0.8, 0.9, 10);
  nose.position.set(0, -0.02, 0.28);
  head.add(nose);
  const teeth = new THREE.Group();
  for (const s of [-1, 1]) {
    const tooth = box(0.02, 0.035, 0.012, toothM);
    tooth.position.set(s * 0.013, -0.125, 0.255);
    teeth.add(tooth);
  }
  teeth.visible = false;
  head.add(teeth);
  const eyes = new Eyes({ spacing: 0.13, radius: 0.055, pupil: 0.046, y: 0.03, z: 0.2, whiteColor: 0xf4eeea });
  head.add(eyes.group);
  const mouthAnchor = new THREE.Object3D();
  mouthAnchor.position.set(0, -0.08, 0.3);
  head.add(mouthAnchor);

  // ---- ears: 3-link follow chains ----
  interface Ear {
    base: THREE.Group;
    links: THREE.Group[];
    vel: number[];
    ang: number[];
  }
  const ears: Ear[] = [];
  for (const s of [-1, 1]) {
    const base = new THREE.Group();
    base.position.set(s * 0.1, 0.2, -0.02);
    const links: THREE.Group[] = [];
    let parent: THREE.Object3D = base;
    for (let i = 0; i < 3; i++) {
      const link = new THREE.Group();
      link.position.y = i === 0 ? 0 : 0.1;
      const seg = capsule(0.06, 0.1, i === 0 ? bodyM : accentM);
      seg.scale.z = 0.45;
      seg.position.y = 0.05;
      const inner = sphere(0.035, extraM, 0.8, 1.4, 0.3, 8);
      inner.position.set(0, 0.05, 0.03);
      link.add(seg, inner);
      parent.add(link);
      parent = link;
      links.push(link);
    }
    base.rotation.x = -0.17;
    base.rotation.z = -s * 0.12;
    head.add(base);
    ears.push({ base, links, vel: [0, 0, 0], ang: [0, 0, 0] });
  }
  body.add(head);
  root.add(body);

  // ---- sprites: thump dust ring, dig dust, chin sparkle ----
  const dustRing = torus(0.12, 0.012, dustM);
  dustRing.rotation.x = Math.PI / 2;
  dustRing.position.set(0.2, 0.01, 0.1);
  dustRing.visible = false;
  root.add(dustRing);
  const digDust: THREE.Mesh[] = [];
  for (let i = 0; i < 6; i++) {
    const d = box(0.025, 0.025, 0.025, dustM);
    d.visible = false;
    root.add(d);
    digDust.push(d);
  }
  const sparkle = sphere(0.02, sparkM, 1, 1, 1, 6);
  sparkle.visible = false;
  root.add(sparkle);

  // ---- state ----
  let yaw = 0;
  let bob = 0;
  let sitK = 0;
  let sleepK = 0;
  let flopRoll = 0;
  let faintRoll = 0;
  let periscope = 0;
  let stretchK = 0;
  let lop = false;
  let dutch = false;
  let prevT = 0;
  let prevAnim = '';
  let dustT = -1;
  let nextTwitch = 0;
  let twitchK = 0;
  const tw = new MicroTwitch();
  const spring = new SquashSpring();

  function setColor(id: string) {
    const c = COLORS.find((x) => x.id === id) ?? COLORS[0];
    bodyM.color.setHex(c.body);
    accentM.color.setHex(c.accent);
    bellyM.color.setHex(c.belly);
    extraM.color.setHex(c.extra);
    blushM.color.setHex(c.extra);
    lop = c.lop;
    dutch = c.dutch;
    blaze.visible = dutch;
    saddle.visible = dutch;
  }

  /** A custom colour (src/shared/pet-palette.ts derivePalette). The only colour code added for custom colours. */
  function applyPalette(p: PetPalette) {
    bodyM.color.set(p.base);
    accentM.color.set(p.markings);
    bellyM.color.set(p.belly);
    extraM.color.set(p.nose);
    blushM.color.set(p.nose);
    dutch = false;
    blaze.visible = false;
    saddle.visible = false;
    eyes.setColors(p.eye);
  }

  function update(p: PetPose, dt: number) {
    const time = p.time * p.tempo;
    const t = p.t * p.tempo;
    const anim = aliasAnim(p.anim, OWN_FOOD_ANIMS);
    const started = anim !== prevAnim;
    tw.fire(p.micro, time);
    if (p.micro.includes('blink')) eyes.blink(0.21);
    const crossed = (at: number, loop = 0): boolean =>
      loop > 0 ? Math.floor((t - at) / loop) > Math.floor((prevT - at) / loop) : prevT < at && t >= at;

    const moving = anim === 'walk' || anim === 'run';
    const running = anim === 'run';
    const binky = anim === 'hop';
    const flop = anim === 'melt' || anim === 'coma';
    const sleeping = anim === 'sleep';
    const thump = anim === 'offended';
    const dig = anim === 'knead';
    const groom = anim === 'groom';
    const chin = anim === 'sniff';
    const nibble = anim === 'chomp' || anim === 'gulp';
    const refuse = anim === 'refusePush';
    const pleased = anim === 'happy' || p.pet > 0.3;
    const sq = p.squish;
    const bl = t % 1.6; // binky loop
    const gl = t % 2.4; // groom loop
    const cl = t % 1.5; // chin-mark loop
    const tl = t % 1.4; // thump loop

    spring.step(dt);

    // --- posture blends ---
    const sitTarget = anim === 'sit' || anim === 'loaf' || anim === 'breathe' || anim === 'listen' || anim === 'think' || sleeping || groom ? 1 : 0;
    sitK = approach(sitK, sitTarget, 8, dt);
    sleepK = approach(sleepK, sleeping || anim === 'loaf' ? 1 : 0, 4, dt);
    periscope = approach(periscope, anim === 'reach' ? (t < 0.35 ? overshoot(t / 0.35, 0.12) : 1) : 0, 10, dt);
    // side flop: roll 90° about z over 0.35 s with a 12 % overshoot; faint (bonk5) goes belly-up instead
    const flopTarget = flop ? (Math.PI / 2) * overshoot(t / 0.35, 0.12) : 0;
    flopRoll = approach(flopRoll, flopTarget, flop ? 30 : 6, dt);
    const faintTarget = anim === 'faint' ? (t < 0.4 ? 0 : Math.PI) : 0;
    faintRoll = approach(faintRoll, faintTarget, 6, dt);

    // --- breathing ---
    const breath = anim === 'breathe' ? p.breath : Math.sin(time * (sleeping ? 1.2 : 2.3));
    const breathAmp = anim === 'breathe' ? 0.1 : sleeping ? 0.03 : 0.02;
    torso.scale.set(1.05 + breathAmp * breath, 0.9 + breathAmp * 0.6 * breath + 0.06 * sleepK, 1.15 + breathAmp * breath + 0.05 * sleepK);
    torso.position.y = 0.32 - 0.04 * sleepK;

    // --- hop gait (walk / run): crouch, push, air, land; ears lag one hop ---
    let targetY = 0;
    let stretch = 0;
    let legExt = 0;
    if (moving) {
      const ph = gaitCycle(p.gait);
      if (ph < 0.25) {
        stretch = -0.12 * Math.sin((ph / 0.25) * Math.PI);
      } else {
        const k = (ph - 0.25) / 0.75;
        const air = Math.sin(k * Math.PI);
        targetY = air * (running ? 0.16 : 0.22);
        stretch = (k < 0.5 ? 0.15 : 0.15 * (1 - (k - 0.5) * 2)) * (running ? 0.8 : 1);
        legExt = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
      }
    }
    // binky: anticipation crouch, leap with a twist, 80 ms hang at the apex, land
    let rumpYaw = 0;
    let headYawTwist = 0;
    let feetKick = 0;
    if (binky) {
      const a = anticipate(bl, 0, 0.25, 0.55);
      if (bl < 0.25) stretch = a * 0.4;
      else if (bl < 0.8) {
        const k = (bl - 0.25) / 0.55;
        // hang: flatten the apex for ~80 ms
        const hang = k > 0.42 && k < 0.58 ? 0.5 : k;
        targetY = Math.sin(hang * Math.PI) * 0.34;
        const tw2 = Math.sin(Math.min(1, k * 1.3) * Math.PI);
        rumpYaw = -0.61 * tw2;
        headYawTwist = 0.61 * tw2;
        feetKick = tw2;
        stretch = 0.18 * (k < 0.5 ? 1 : 1 - (k - 0.5) * 2);
      }
      if (crossed(0.8, 1.6)) spring.impulse(0.22);
    }
    if (anim === 'happy') {
      targetY = Math.abs(Math.sin(t * 7)) * 0.12;
      stretch = Math.sin(t * 7) * 0.06;
    }
    if (anim === 'dance') {
      targetY = Math.abs(Math.sin(time * 6)) * 0.1;
      stretch = Math.sin(time * 12) * 0.04;
    }
    // thump: rump lifts, one hind foot stamps at 0.45 s with a hit-stop and a dust ring
    let rumpLift = 0;
    let stampFoot = 0;
    if (thump) {
      rumpLift = tl < 0.45 ? smooth(tl / 0.3) * 0.08 : tl < 0.5 ? 0.08 : 0.08 * (1 - smooth((tl - 0.5) / 0.3));
      stampFoot = tl < 0.45 ? smooth(tl / 0.3) : 0;
      if (crossed(0.45, 1.4)) {
        spring.impulse(0.18);
        dustT = 0;
      }
    }
    if (anim === 'fall' || anim === 'drag') legExt = anim === 'fall' ? 1 : 0.4;
    if (p.pet > 0.3) stretch = Math.sin(time * 5) * 0.03 * p.pet;
    bob = approach(bob, targetY, binky || moving ? 40 : 20, dt);
    stretchK = approach(stretchK, stretch, 22, dt);
    root.position.y = bob;
    const frozen = thump && hitStop(tl, 0.45, 0.06);

    // --- rump, hind feet, tail ---
    rump.rotation.y = approach(rump.rotation.y, rumpYaw, 18, dt);
    rump.rotation.x = approach(rump.rotation.x, -rumpLift * 2.5 - 0.2 * legExt, 14, dt);
    rump.position.y = 0.26 + rumpLift;
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      const f = hindFeet[i];
      let rx = -0.3 * legExt;
      let rz = s * 0.5 * feetKick;
      let y = -0.21;
      if (thump && i === 1) y += 0.08 * stampFoot;
      if (anim === 'reach') rx = 0.3 * periscope;
      if (flopRoll > 0.3) rz = s * 0.6; // legs out straight on the floor
      if (dig) rx = 0.2;
      f.rotation.x = approach(f.rotation.x, rx, 16, dt);
      f.rotation.z = approach(f.rotation.z, rz, 16, dt);
      f.position.y = approach(f.position.y, y, 30, dt);
    }
    // pom tail: 1-link follow (lags the bob)
    tail.rotation.x = approach(tail.rotation.x, -bob * 2 + (pleased ? Math.sin(time * 10) * 0.3 : 0), 12, dt);

    // --- front paws: groom (face wash), reach (tucked), dig (alternate scrape 8 Hz), nibble (hold) ---
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      let rx = 0;
      let rz = -s * 0.1;
      if (moving || binky) rx = -0.3 - legExt * 0.9;
      if (groom) {
        // both paws up over the face; the second half of the loop washes one ear bent forward
        const up = gl < 1.4 ? 1 : 0.7;
        rx = -2.2 * up + Math.sin(time * 14) * 0.25;
        rz = -s * 0.35;
      }
      if (anim === 'reach') {
        rx = -1.4 * periscope;
        rz = -s * 0.5 * periscope;
      }
      if (dig) {
        const ph = Math.sin(time * Math.PI * 2 * 8 + i * Math.PI);
        rx = -0.9 + ph * 0.5;
      }
      if (nibble || anim === 'think') {
        rx = i === 1 || nibble ? -1.9 : 0;
        rz = -s * 0.5;
      }
      if (anim === 'wave' && i === 1) {
        rz = 2.2 + Math.sin(time * 12) * 0.3;
        rx = -0.4;
      }
      if (anim === 'dance') {
        rz = s * (0.8 + Math.sin(time * 6 + i * Math.PI) * 0.5);
        rx = -0.8;
      }
      if (anim === 'fall') {
        rz = s * 1.4;
        rx = Math.sin(time * 12 + i) * 0.4;
      }
      if (flopRoll > 0.3 || faintRoll > 0.3) {
        rx = -0.6;
        rz = s * 0.4;
      }
      if (sleepK > 0.5) rx = lerp(rx, 0.3, sleepK);
      paws[i].rotation.x = approach(paws[i].rotation.x, rx, 16, dt);
      paws[i].rotation.z = approach(paws[i].rotation.z, rz, 16, dt);
    }
    // dig dust: pixel cubes fly back between the hind legs
    for (let i = 0; i < digDust.length; i++) {
      const d = digDust[i];
      if (!dig) {
        d.visible = false;
        continue;
      }
      const k = ((time * 2.2 + i / digDust.length) % 1);
      d.visible = true;
      d.position.set((i % 2 === 0 ? -1 : 1) * 0.05 * (1 + k), 0.03 + Math.sin(k * Math.PI) * 0.12, 0.2 - k * 0.7);
      d.rotation.set(k * 4, k * 3, 0);
      (d.material as THREE.MeshStandardMaterial).opacity = 0.6 * (1 - k);
    }

    // --- head ---
    let headYaw = headYawTwist;
    let headPitch = 0.1 * sitK;
    let headRoll = 0;
    if (p.glance && !sleeping) {
      headYaw += p.glance.x * 0.4;
      headPitch += -p.glance.y * 0.25;
    }
    if (anim === 'think') {
      headRoll = 0.25;
      headPitch -= 0.3;
    }
    if (anim === 'listen') {
      headRoll = -0.2;
      headPitch -= 0.1;
    }
    if (anim === 'dizzy') {
      headRoll = Math.sin(time * 6) * 0.3;
      headYaw = Math.cos(time * 4) * 0.3;
    }
    if (anim === 'reach') headPitch -= 0.25 * periscope;
    if (chin) {
      // chin-mark: the head dips and the chin drags down 2 to 3 times; sparkle at the contact point
      const stroke = cl < 1.2 ? Math.abs(Math.sin((cl / 0.4) * Math.PI)) : 0;
      headPitch += 0.55 * stroke + 0.2;
      sparkle.visible = stroke > 0.85;
      sparkle.position.set(0.12 * p.facing, 0.46 + 0.05 * Math.sin(time * 20), 0.42);
      sparkle.scale.setScalar(0.8 + 0.6 * Math.sin(time * 25));
    } else sparkle.visible = false;
    if (groom) headPitch += 0.3 + (gl >= 1.4 ? 0.2 : 0);
    if (dig) headPitch += 0.5;
    if (nibble) headPitch += 0.2 + Math.abs(Math.sin(time * (anim === 'gulp' ? 24 : 12))) * 0.08;
    if (refuse) {
      // sniff, then push the food away with the nose, then a head shake
      if (t < 0.6) headPitch += 0.35;
      else if (t < 1.2) headYaw += p.facing * 0.9 * smooth((t - 0.6) / 0.6);
      else headYaw += Math.sin((t - 1.2) * 18) * 0.35 * Math.max(0, 1 - (t - 1.2) / 0.6);
    }
    if (anim === 'shake') headYaw += Math.sin(t * 18) * 0.4 * Math.max(0, 1 - t / 0.8);
    if (sleeping) headPitch += 0.25;
    if (p.pet > 0.05) headPitch += -0.15 * p.pet;
    if (moving || binky) headPitch += -legExt * 0.25;
    head.rotation.y = approach(head.rotation.y, headYaw, 10, dt);
    head.rotation.x = approach(head.rotation.x, headPitch, 10, dt);
    head.rotation.z = approach(head.rotation.z, headRoll, 10, dt);
    head.position.y = 0.72 - 0.1 * sleepK + 0.22 * periscope;
    head.position.z = 0.12 + 0.04 * sleepK - 0.06 * periscope;
    body.rotation.x = -0.9 * periscope; // periscope: the body pitches up on the hind feet
    body.position.y = 0.18 * periscope;

    // nose twitch: 10 Hz bursts, every ~1.8 s (or the sniff micro); stops entirely in deep sleep
    const sniffMicro = tw.k('sniff', 0.3);
    if (time > nextTwitch && !sleeping) {
      nextTwitch = time + 1.4 + Math.random() * 0.8;
      twitchK = 0.3;
    }
    twitchK = Math.max(0, twitchK - dt);
    const twitching = sleeping ? 0 : Math.max(twitchK > 0 ? 1 : 0, sniffMicro);
    const twitchY = twitching > 0 ? 0.95 + 0.15 * Math.sin(time * Math.PI * 2 * 10) : 1;
    nose.scale.set(1.1, 0.8 * twitchY, 0.9);
    teeth.visible = anim === 'yawn' && t > 0.3 && t < 1.2;

    // --- ears: upright or lop; follow chains lag the head; behaviours drive asymmetry ---
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      const ear = ears[i];
      let baseX = lop ? 0.35 : -0.17 - 0.12 * legExt;
      let baseZ = lop ? -s * 1.5 : -s * 0.12;
      // one-ear-down idle asymmetry (earDown behaviour rides on 'idle'); earFlick micro on one ear
      if (anim === 'idle' && !lop && i === 0) baseZ += -s * 0.5 * (0.5 + 0.5 * Math.sin(time * 0.3));
      const flick = tw.k('earFlick', 0.22);
      if (i === 1) baseZ += s * 0.5 * flick;
      if (running) baseX = lop ? 0.6 : 1.4; // pinned flat
      if (anim === 'reach') {
        baseZ += -s * 0.2 * Math.sin(time * 2 + i * 2) * periscope; // swivel independently
        baseX = lop ? 0.2 : -0.3;
      }
      if (binky) baseZ += -s * 0.6 * feetKick; // ears flick out
      if (anim === 'dizzy') baseZ += Math.sin(time * 9 + i * Math.PI) * 0.8; // helicopter
      if (sq > 0.1 || anim === 'squish') baseX = lerp(baseX, 1.3, Math.max(sq, anim === 'squish' ? 1 : 0)); // flat
      if (anim === 'offended') baseX = lerp(baseX, 1.0, 0.6);
      if (flopRoll > 0.3 || faintRoll > 0.3) baseZ += -s * 0.9; // fanned on the floor
      if (groom && gl >= 1.4 && i === 0) baseX = 1.6; // ear bent forward between the paws
      if (sleeping) baseX = lop ? 0.5 : 0.4;
      if (p.glance && !lop) baseZ += -p.glance.x * 0.1;
      ear.base.rotation.x = approach(ear.base.rotation.x, baseX, 12, dt);
      ear.base.rotation.z = approach(ear.base.rotation.z, baseZ, 12, dt);
      // follow chain: each link springs toward 0 but is driven by the bob velocity, so ears lag one hop
      const drive = (targetY - bob) * 6;
      for (let j = 0; j < 3; j++) {
        const stiff = 60 - j * 12;
        const damp = 8;
        const target = -drive * (0.5 + j * 0.5) * (lop ? 0.4 : 1);
        ear.vel[j] += (-(ear.ang[j] - target) * stiff - ear.vel[j] * damp) * dt;
        ear.ang[j] += ear.vel[j] * dt;
        ear.ang[j] = Math.max(-0.9, Math.min(0.9, ear.ang[j]));
        ear.links[j].rotation.x = ear.ang[j] * (j === 0 ? 0.3 : 1);
      }
    }

    // --- eyes ---
    eyes.blinkEnabled = true;
    let eyeState: Parameters<Eyes['update']>[2] = 'open';
    if (anim === 'faint') eyeState = 'closed';
    else if (pleased || anim === 'dance' || anim === 'breathe' || binky) eyeState = 'happy';
    else if (anim === 'drag' || anim === 'fall' || anim === 'listen' || anim === 'stare') eyeState = 'wide';
    else if (anim === 'dizzy') eyeState = 'dizzy';
    else if (thump || sq > 0.25) eyeState = 'squint';
    else if (flop || anim === 'loaf') eyeState = 'half';
    // bunnies nap with their eyes open: lids at 0.3 during sleep
    eyes.lidOverride = sleeping ? 0.3 : -1;
    const look = refuse && t >= 0.6 && t < 1.2 ? { x: p.facing, y: -0.3 } : p.glance;
    // napping through a sleepy stretch or roll-over (touch.ts): it never opens its eyes
    if (p.asleep) eyeState = 'closed';
    eyes.update(dt, look, eyeState, time);

    // --- facing ---
    let yawTarget = p.facing === 1 ? 1.05 : -1.05;
    if (!moving && anim !== 'spin' && anim !== 'tailchase') yawTarget *= 0.3;
    if (anim === 'spin') yawTarget = yaw + dt * 11;
    if (anim === 'tailchase') yawTarget = yaw + dt * 6;
    if (binky) yawTarget = lerp(yawTarget, 0, glanceAtUser(bl, 0.95, 0.4));
    if (thump) yawTarget += Math.PI * 0.75 * (tl > 0.6 ? smooth((tl - 0.6) / 0.4) : 0); // turns its back after the stamp
    if (dig) yawTarget = p.facing * 1.4; // faces the edge
    yaw = anim === 'spin' || anim === 'tailchase' ? yawTarget : approach(yaw, yawTarget, 7, dt);
    root.rotation.y = yaw;

    // --- roll / pitch ---
    let roll = 0;
    let pitch = 0;
    if (anim === 'dance') roll = Math.sin(time * 6) * 0.18;
    if (anim === 'dizzy') roll = Math.sin(time * 5) * 0.12;
    if (anim === 'drag') {
      roll = Math.sin(time * 2.5) * 0.08;
      pitch = -0.3;
    }
    if (anim === 'fall') pitch = Math.sin(time * 4) * 0.25;
    if (moving || binky) pitch = -legExt * 0.12 - stretchK * 0.2;
    if (dig) pitch = 0.25; // rump up 10°+
    root.rotation.z = roll + flopRoll * (p.facing === 1 ? 1 : -1) + faintRoll;
    root.rotation.x = pitch;
    if (flopRoll > 0.3) root.position.y = 0.26 * (flopRoll / (Math.PI / 2));
    if (anim === 'faint' && t < 0.4) root.position.y = Math.sin(t * Math.PI * 2.5) * 0.1 + 0.02;
    if (faintRoll > 0.3) root.position.y = 0.55 * (faintRoll / Math.PI);

    // --- thump dust ring: expands 0 → 0.25 and fades over 300 ms ---
    if (dustT >= 0) {
      dustT += dt;
      const k = dustT / 0.3;
      if (k >= 1) {
        dustT = -1;
        dustRing.visible = false;
      } else {
        dustRing.visible = true;
        const r = 0.25 * k;
        dustRing.scale.set(r / 0.12, r / 0.12, 1);
        dustRing.position.set(0.2, 0.01, 0.3);
        dustM.opacity = 0.6 * (1 - k);
      }
    }

    // --- squash & stretch + squish ---
    const ss = squishScale(sq, 0.85);
    const st = Math.max(0.2, 1 + stretchK);
    const sy = ss.sy * spring.sy * st;
    const sxz = (ss.sxz * spring.sxz) / Math.sqrt(st);
    root.scale.set(sxz, sy, sxz);
    if (p.squishPoint && sq > 0.01) {
      root.rotation.z += -p.squishPoint.x * 0.25 * sq;
      root.rotation.x += p.squishPoint.y * 0.15 * sq;
    }
    if (!frozen) prevT = t;
    prevAnim = anim;
  }

  return {
    root,
    eyeState: () => eyes.state,
    height: 1.0,
    colors: COLORS.map((c) => ({ id: c.id, name: c.name })),
    setColor,
    applyPalette,
    update,
    mouth: mouthAnchor,
    head,
    dispose: () => disposeGroup(root),
  };
}

export const bunnyRig: RigDefinition = {
  id: 'bunny',
  name: 'Clover the bunny',
  species: 'bunny',
  personality: 'dramatic but sweet, binkies when happy, thumps when wronged, forgives by lunch',
  defaultColor: 'brown',
  create: createBunny,
};
