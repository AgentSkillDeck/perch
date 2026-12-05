import type { PetPalette } from '../../../shared/pet-palette.js';
/**
 * Guinea pig rig (Nugget): a long, round, tailless potato on four tiny legs. See design/species/guineapig.json.
 *
 * It must read as a guinea pig, not the hamster: the body is about 1.8x as long as it is tall (the hamster is a
 * sphere), the head is fused to the front with a broad blunt muzzle, the petal ears droop sideways, the eyes sit on
 * the sides of the head, there are no cheek pouches and no tail, and it rests in a clear 3/4 view so the length shows.
 *
 * Anim map: hop = popcorn (no wind-up, twist at the apex: the signature), reach = wheek (front half up, mouth calls),
 * gulp = chewing a hay strand, melt = content flop (and the food coma), stare = freeze (breathing stops),
 * shiver = hide in the wooden hideout (only the face pokes out), offended = teeth chatter, then turns its rump,
 * dance = rumblestrut (hip sway), groom = face wash + nose-to-rump shake, walk / run = trot on tiny legs (gait.ts),
 * loaf / sleep = legs tucked, chomp = nibble, refusePush = sniff, nose-push, head shake.
 * Micros: blink, sniff (nose wiggle), earFlick, jiggle (fur ripple). Each is a short additive bump, nothing accumulates.
 */
import { legSwing } from '../../../shared/gait.js';
import * as THREE from 'three';
import type { PetPose, PetRig, RigDefinition } from './types.js';
import {
  aliasAnim,
  approach,
  box,
  bump,
  capsule,
  chompDip,
  clamp01,
  disposeGroup,
  Eyes,
  glanceAtUser,
  lerp,
  mat,
  MicroTwitch,
  overshoot,
  phase,
  sphere,
  SquashSpring,
  squishScale,
  torus,
} from './rig-utils.js';

type Pattern = 'none' | 'tri' | 'bicolour' | 'rosette' | 'long';
interface Preset {
  id: string;
  name: string;
  body: number;
  accent: number;
  /** second patch colour (tricolour black); bicolours repeat the accent */
  patch2: number;
  belly: number;
  extra: number;
  nose: number;
  pattern: Pattern;
}

const COLORS: readonly Preset[] = [
  { id: 'tricolour', name: 'Tricolour', body: 0xf7f1e6, accent: 0xd9873a, patch2: 0x2e2826, belly: 0xfbf7ef, extra: 0xe9a3a6, nose: 0xd99598, pattern: 'tri' },
  { id: 'cream', name: 'Cream', body: 0xf0dcb2, accent: 0xe2c08c, patch2: 0xe2c08c, belly: 0xf9eed8, extra: 0xe8a3a5, nose: 0xd8979a, pattern: 'none' },
  { id: 'ginger-white', name: 'Ginger and white', body: 0xf8f3ea, accent: 0xd27f36, patch2: 0xd27f36, belly: 0xfcf9f3, extra: 0xe9a2a4, nose: 0xd99598, pattern: 'bicolour' },
  { id: 'black-white', name: 'Black and white', body: 0xf8f5f0, accent: 0x2b2727, patch2: 0x2b2727, belly: 0xfdfbf8, extra: 0xe6a0a3, nose: 0x3a3030, pattern: 'bicolour' },
  { id: 'abyssinian', name: 'Abyssinian rosette', body: 0xb06f3a, accent: 0x7a4924, patch2: 0x7a4924, belly: 0xd8a874, extra: 0xe0989a, nose: 0x5a3a2a, pattern: 'rosette' },
  { id: 'peruvian', name: 'Peruvian long-hair', body: 0xe9d3a6, accent: 0xa5713d, patch2: 0xa5713d, belly: 0xf5e8cc, extra: 0xe6a4a5, nose: 0xc98f8f, pattern: 'long' },
];

const OWN_FOOD_ANIMS = ['chomp', 'coma', 'refusePush'] as const;

// body layout (units; feet at y = 0, facing +z)
const TORSO_R = 0.3;
const TORSO_S = { x: 1.1, y: 0.86, z: 1.6 } as const;
const TORSO_Y = 0.27;
const TORSO_Z = -0.06;
const HEAD_Y = 0.3;
const HEAD_Z = 0.37;
const HIP_Y = 0.1;
const SKULL_R = 0.225;
/** the whole body sits back a little so the long pet (head out front) is centred on the root */
const BODY_Z = -0.09;

/** A patch of the torso / skull surface: a partial sphere just outside the parent's own sphere, so it follows its scale. */
function shell(r: number, m: THREE.Material, phiStart: number, phiLen: number, thetaStart: number, thetaLen: number): THREE.Mesh {
  const g = new THREE.SphereGeometry(r * 1.012, 24, 16, phiStart, phiLen, thetaStart, thetaLen);
  return new THREE.Mesh(g, m);
}

export function createGuineaPig(): PetRig {
  const root = new THREE.Group();
  const bodyM = mat(COLORS[0].body, { roughness: 0.95 });
  const accentM = mat(COLORS[0].accent, { roughness: 0.95 });
  const patch2M = mat(COLORS[0].patch2, { roughness: 0.95 });
  const bellyM = mat(COLORS[0].belly, { roughness: 0.95 });
  const extraM = mat(COLORS[0].extra, { roughness: 0.6 });
  const noseM = mat(COLORS[0].nose, { roughness: 0.5 });
  const darkM = mat(0x2a201c, { roughness: 0.7 });
  const toothM = mat(0xfffbf0, { roughness: 0.4 });
  const whiskerM = mat(0xd9d2c8, { roughness: 0.6 });
  const hayM = mat(0xc9b25a, { roughness: 0.9 });
  const woodM = mat(0xc89a62, { roughness: 0.85, side: THREE.DoubleSide });
  const rimM = mat(0xa87a45, { roughness: 0.85 });

  // ---- body: one long round mass (the hamster is a sphere; this is a potato) ----
  const body = new THREE.Group();
  const torso = sphere(TORSO_R, bodyM, TORSO_S.x, TORSO_S.y, TORSO_S.z, 24);
  torso.position.set(0, TORSO_Y, TORSO_Z);
  const belly = sphere(0.27, bellyM, 1.0, 0.62, 1.45, 18);
  belly.position.set(0, 0.2, -0.02);
  body.add(belly, torso);

  // coat patterns: shells on the torso (children of the torso mesh, so they breathe and squash with it)
  // SphereGeometry: x = -r cos(phi) sin(theta), z = r sin(phi) sin(theta): phi 0 = left, π/2 = front, π = right, 3π/2 = back
  const saddle = shell(TORSO_R, accentM, Math.PI * 0.95, Math.PI * 1.05, 0, 1.5); // rump and back half
  const flank = shell(TORSO_R, patch2M, 0.35, 0.8, 0.45, 0.75); // front left shoulder
  const flankR = shell(TORSO_R, accentM, Math.PI * 0.62, 0.5, 0.45, 0.8); // a small right shoulder spot
  torso.add(saddle, flank, flankR);
  // Abyssinian rosettes: whorls of fur over the back and sides
  const rosettes = new THREE.Group();
  const ROSETTE_AT: [number, number][] = [
    [0.55, 0.7], [Math.PI - 0.55, 0.7], [1.2, 1.1], [Math.PI - 1.2, 1.1],
    [Math.PI * 1.25, 0.85], [Math.PI * 1.75, 0.85], [Math.PI * 1.5, 0.45], [Math.PI / 2, 0.4],
  ];
  for (const [ph, th] of ROSETTE_AT) {
    const n = new THREE.Vector3(-Math.cos(ph) * Math.sin(th), Math.cos(th), Math.sin(ph) * Math.sin(th));
    const r = torus(0.055, 0.02, accentM);
    r.position.copy(n).multiplyScalar(TORSO_R * 0.99);
    r.lookAt(n.clone().multiplyScalar(2));
    const tuft = sphere(0.03, bodyM, 1, 1, 0.8, 8);
    tuft.position.copy(n).multiplyScalar(TORSO_R * 1.03);
    rosettes.add(r, tuft);
  }
  torso.add(rosettes);
  // Peruvian long hair: a skirt that hangs to the floor, and a fringe over the head
  const hairM = mat(COLORS[5].body, { roughness: 1, side: THREE.DoubleSide });
  // a soft mop: a bigger, lower coat over the body, with long locks hanging to the floor all round
  const skirt = new THREE.Group();
  const coat = sphere(TORSO_R, hairM, 1.24, 0.82, 1.7, 24);
  coat.position.y = 0.05;
  skirt.add(coat);
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * Math.PI * 2;
    const lock = sphere(0.055, hairM, 0.8, 1.5 + (i % 3) * 0.2, 0.8, 8);
    lock.position.set(Math.cos(a) * TORSO_R * 1.16, -0.05 + (i % 2) * 0.03, Math.sin(a) * TORSO_R * 1.6);
    lock.rotation.set(Math.sin(a) * 0.25, 0, -Math.cos(a) * 0.25);
    skirt.add(lock);
  }
  skirt.position.set(0, 0.17, TORSO_Z - 0.02);
  body.add(skirt);

  // ---- head: fused to the front, broad blunt muzzle, eyes on the sides, petal ears, no cheek pouches ----
  const head = new THREE.Group();
  head.position.set(0, HEAD_Y, HEAD_Z);
  const skull = sphere(SKULL_R, bodyM, 1.0, 0.92, 1.08, 22);
  head.add(skull);
  // the neck: no visible neck at all, the head runs straight into the shoulders
  const neck = sphere(0.21, bodyM, 1.05, 0.88, 1.0, 18);
  neck.position.set(0, HEAD_Y - 0.03, HEAD_Z - 0.13);
  body.add(neck);
  const headL = shell(SKULL_R, patch2M, -Math.PI / 2, Math.PI - 0.32, 0, Math.PI * 0.62); // left half, blaze left white
  const headR = shell(SKULL_R, accentM, Math.PI / 2 + 0.32, Math.PI - 0.32, 0, Math.PI * 0.62); // right half
  skull.add(headL, headR);
  const fringe = sphere(0.16, hairM, 1.25, 0.5, 1.2, 14); // Peruvian fringe
  fringe.position.set(0, 0.15, 0.02);
  fringe.rotation.x = 0.25;
  head.add(fringe);
  const muzzle = sphere(0.13, bellyM, 1.12, 0.8, 0.85, 16);
  muzzle.position.set(0, -0.06, 0.165);
  const nose = sphere(0.03, noseM, 1.3, 0.75, 0.7, 10);
  nose.position.set(0, -0.015, 0.27);
  const noseSplit = box(0.006, 0.03, 0.006, darkM);
  noseSplit.position.set(0, -0.045, 0.27);
  const mouth = box(0.05, 0.012, 0.012, darkM);
  mouth.position.set(0, -0.1, 0.237);
  const teeth: THREE.Mesh[] = [];
  for (const s of [-1, 1]) {
    const tooth = box(0.016, 0.03, 0.008, toothM);
    tooth.position.set(s * 0.009, -0.085, 0.25);
    tooth.visible = false;
    head.add(tooth);
    teeth.push(tooth);
  }
  head.add(muzzle, nose, noseSplit, mouth);
  const eyes = new Eyes({ spacing: 0.165, radius: 0.046, pupil: 0.043, y: 0.045, z: 0.135, whiteColor: 0x1a1512, color: 0x0c0a09 });
  // eyes on the sides of the head (a prey animal), turned out from the front
  eyes.group.children.forEach((e, i) => (e.rotation.y = (i === 0 ? -1 : 1) * 0.55));
  head.add(eyes.group);
  const whiskers: THREE.Mesh[] = [];
  for (const s of [-1, 1]) {
    for (let i = 0; i < 2; i++) {
      const w = box(0.15, 0.004, 0.004, whiskerM);
      w.position.set(s * 0.15, -0.05 + i * 0.025, 0.2);
      w.rotation.y = -s * 0.45;
      w.rotation.z = s * (i === 0 ? -0.12 : 0.1);
      head.add(w);
      whiskers.push(w);
    }
  }
  // petal ears: droop sideways, open forward
  const earGroups: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const g = new THREE.Group();
    g.position.set(s * 0.14, 0.15, -0.06);
    const outer = sphere(0.092, accentM, 1.0, 0.8, 0.28, 14);
    outer.position.set(s * 0.06, 0.03, 0);
    const inner = sphere(0.062, extraM, 1.0, 0.74, 0.25, 12);
    inner.position.set(s * 0.06, 0.025, 0.014);
    g.add(outer, inner);
    g.rotation.set(-0.2, s * 0.5, -s * 0.8);
    head.add(g);
    earGroups.push(g);
  }
  // hay strand (hay chew): sticks out of the corner of the mouth and shortens bite by bite
  const hay = new THREE.Group();
  hay.position.set(0.03, -0.1, 0.245);
  hay.rotation.set(0.35, 0.55, 0);
  const strand = box(0.014, 0.008, 0.26, hayM);
  strand.position.z = 0.13;
  const strand2 = box(0.012, 0.007, 0.2, hayM);
  strand2.position.set(0.01, 0.006, 0.1);
  strand2.rotation.y = -0.35;
  hay.add(strand, strand2);
  hay.visible = false;
  head.add(hay);
  const mouthAnchor = new THREE.Object3D();
  mouthAnchor.position.set(0, -0.1, 0.285);
  head.add(mouthAnchor);
  body.add(head);

  // ---- legs: four short legs with tiny pink feet, barely showing under the body ----
  const legs: THREE.Group[] = [];
  const LEG_AT: [number, number][] = [
    [-0.16, 0.24],
    [0.16, 0.24],
    [-0.17, -0.34],
    [0.17, -0.34],
  ];
  for (const [x, z] of LEG_AT) {
    const leg = new THREE.Group();
    leg.position.set(x, HIP_Y, z);
    const upper = capsule(0.05, 0.02, bodyM);
    upper.position.y = -0.035;
    const foot = sphere(0.048, extraM, 1, 0.45, 1.5, 10);
    foot.position.set(0, -0.08, 0.025);
    leg.add(upper, foot);
    body.add(leg);
    legs.push(leg);
  }
  root.add(body);

  // ---- hideout prop: a little wooden arch the pet backs into (shiver) ----
  const hideout = new THREE.Group();
  const HR = 0.42;
  const arch = new THREE.Mesh(new THREE.CylinderGeometry(HR, HR, 0.78, 24, 1, true, Math.PI / 2, Math.PI), woodM);
  arch.rotation.x = Math.PI / 2;
  const back = new THREE.Mesh(new THREE.CircleGeometry(HR, 24, 0, Math.PI), woodM);
  back.position.z = -0.39;
  const rimF = torus(HR, 0.03, rimM, Math.PI);
  rimF.position.z = 0.39;
  const rimB = torus(HR, 0.03, rimM, Math.PI);
  rimB.position.z = -0.39;
  const planks: THREE.Mesh[] = [];
  for (const a of [0.55, 1.15, 1.99, 2.59]) {
    const pl = box(0.012, 0.012, 0.78, rimM);
    pl.position.set(Math.cos(a) * (HR + 0.005), Math.sin(a) * (HR + 0.005), 0);
    planks.push(pl);
  }
  hideout.add(arch, back, rimF, rimB, ...planks);
  hideout.position.set(0, 0, -0.16);
  hideout.scale.setScalar(0.001);
  hideout.visible = false;
  root.add(hideout);

  // ---- state ----
  let yaw = 0;
  let bob = 0;
  let sitK = 0;
  let tuckK = 0;
  let reachK = 0;
  let flopK = 0;
  let hideK = 0;
  let rollK = 0;
  let faintRoll = 0;
  let stretchK = 0;
  let runK = 0;
  let shakeK = 0;
  let earAlt = 0;
  let prevAnim = '';
  let prevT = 0;
  const tw = new MicroTwitch();
  const spring = new SquashSpring();

  function showPattern(pt: Pattern) {
    const patched = pt === 'tri' || pt === 'bicolour';
    saddle.visible = patched;
    flank.visible = patched;
    flankR.visible = pt === 'tri';
    headL.visible = patched;
    headR.visible = patched;
    rosettes.visible = pt === 'rosette';
    skirt.visible = pt === 'long';
    fringe.visible = pt === 'long';
  }

  function setColor(id: string) {
    const c = COLORS.find((x) => x.id === id) ?? COLORS[0];
    bodyM.color.setHex(c.body);
    accentM.color.setHex(c.accent);
    patch2M.color.setHex(c.patch2);
    bellyM.color.setHex(c.belly);
    extraM.color.setHex(c.extra);
    noseM.color.setHex(c.nose);
    hairM.color.setHex(c.body);
    eyes.setColors('#0c0a09', '#1a1512');
    showPattern(c.pattern);
  }

  /** A custom colour (src/shared/pet-palette.ts derivePalette): plain coat, markings on the ears and the rump. */
  function applyPalette(p: PetPalette) {
    bodyM.color.set(p.base);
    accentM.color.set(p.markings);
    patch2M.color.set(p.markings);
    bellyM.color.set(p.belly);
    extraM.color.set(p.nose);
    noseM.color.set(p.nose);
    hairM.color.set(p.base);
    showPattern('none');
    saddle.visible = true;
    eyes.setColors(p.eye, p.eye); // beady eyes: the whole eye takes the colour
  }

  function update(p: PetPose, dt: number) {
    const time = p.time * p.tempo;
    const t = p.t * p.tempo;
    const anim = aliasAnim(p.anim, OWN_FOOD_ANIMS);
    if (anim !== prevAnim) prevT = 0;
    tw.fire(p.micro, time);
    if (p.micro.includes('blink')) eyes.blink(0.15);
    if (p.micro.includes('earFlick')) earAlt = 1 - earAlt;
    const crossed = (at: number, loop = 0): boolean =>
      loop > 0 ? Math.floor((t - at) / loop) > Math.floor((prevT - at) / loop) : prevT < at && t >= at;

    const moving = anim === 'walk' || anim === 'run';
    const running = anim === 'run' && p.speed > 6;
    const popcorn = anim === 'hop';
    const freeze = anim === 'stare';
    const wheek = anim === 'reach' || anim === 'wave';
    const chew = anim === 'gulp';
    const nibble = anim === 'chomp';
    const flop = anim === 'melt' || anim === 'coma';
    const hiding = anim === 'shiver';
    const chatter = anim === 'offended';
    const strut = anim === 'dance';
    const rolling = anim === 'tumble';
    const sleeping = anim === 'sleep';
    const groom = anim === 'groom';
    const refuse = anim === 'refusePush';
    const pleased = anim === 'happy' || p.pet > 0.3;
    const sq = p.squish;

    spring.step(dt);

    // --- posture weights ---
    const sitTarget = anim === 'sit' || anim === 'breathe' || anim === 'listen' || anim === 'think' || groom || chew || nibble ? 1 : 0;
    sitK = approach(sitK, sitTarget, 8, dt);
    tuckK = approach(tuckK, anim === 'loaf' || sleeping || hiding || rolling ? 1 : 0, 6, dt);
    reachK = approach(reachK, wheek ? (t < 0.3 ? overshoot(t / 0.3, 0.1) : 1) : 0, 10, dt);
    flopK = approach(flopK, flop ? (t < 0.35 ? overshoot(t / 0.35, 0.12) : 1) : 0, 9, dt);
    hideK = approach(hideK, hiding ? 1 : 0, hiding ? 7 : 10, dt);
    rollK = approach(rollK, rolling || anim === 'fall' ? 1 : 0, 14, dt);
    runK = approach(runK, running ? 1 : 0, 8, dt);
    const faintTarget = anim === 'faint' ? (t < 0.4 ? 0 : Math.PI) : 0;
    faintRoll = approach(faintRoll, faintTarget, 6, dt);

    // --- breathing (stops in a freeze) and the fur ripple micro ---
    const breath = anim === 'breathe' ? p.breath : Math.sin(time * (sleeping ? 1.5 : 2.4));
    const breathAmp = freeze ? 0 : anim === 'breathe' ? 0.08 : sleeping ? 0.03 : 0.02;
    const ripple = tw.k('jiggle', 0.3) * 0.03;
    const purr = p.pet > 0.2 ? Math.sin(time * Math.PI * 2 * 18) * 0.006 * p.pet : 0; // the purr shows as a tiny vibration
    torso.scale.set(
      TORSO_S.x * (1 + breathAmp * breath + ripple + 0.06 * tuckK + 0.14 * flopK),
      TORSO_S.y * (1 + breathAmp * 0.6 * breath - ripple + 0.04 * tuckK - 0.2 * flopK),
      TORSO_S.z * (1 + 0.08 * stretchK + 0.04 * flopK - 0.2 * rollK),
    );
    torso.position.y = TORSO_Y - 0.05 * tuckK - 0.07 * flopK;
    belly.position.y = 0.2 - 0.05 * tuckK - 0.07 * flopK;
    skirt.position.y = 0.17 - 0.05 * tuckK - 0.07 * flopK;

    // --- locomotion and jumps ---
    let targetY = 0;
    let stretch = 0;
    let bodyTwist = 0;
    let headTwist = 0;
    let splay = 0;
    if (moving) {
      targetY = Math.abs(Math.sin(p.gait)) * (running ? 0.03 : 0.012);
      stretch = running ? 0.08 : 0;
    }
    if (popcorn) {
      // popcorn: no wind-up, straight up, the rump kicks one way and the head flicks the other at the apex
      const pl = t % 0.8;
      const n = Math.floor(t / 0.8);
      const dir = n % 2 === 0 ? 1 : -1;
      const j = pl < 0.42 ? Math.sin((pl / 0.42) * Math.PI) : 0;
      targetY = j * 0.26;
      bodyTwist = 0.45 * j * dir;
      headTwist = -0.6 * j * dir;
      splay = j;
      stretch = j * 0.06;
      if (crossed(0.42, 0.8)) spring.impulse(0.22);
    }
    if (anim === 'happy') {
      targetY = Math.abs(Math.sin(t * 8)) * 0.06;
      stretch = Math.sin(t * 8) * 0.04;
    }
    if (strut) bodyTwist = Math.sin(time * Math.PI * 2 * 2) * 0.2; // rumblestrut: hips sway at 2 Hz
    bob = approach(bob, targetY, 40, dt);
    stretchK = approach(stretchK, stretch, 22, dt);
    root.position.y = bob;
    body.rotation.y = bodyTwist;
    body.rotation.z = strut ? Math.sin(time * Math.PI * 2 * 2 + 0.6) * 0.05 : 0;
    body.position.x = purr;

    // body pitch and lift: wheek rises on the front, groom sits back, the tumble rolls
    let bodyPitch = -0.32 * reachK - 0.1 * sitK;
    if (groom) bodyPitch -= 0.16;
    if (rolling) bodyPitch += (t * Math.PI * 2.4) % (Math.PI * 2);
    body.rotation.x = bodyPitch;
    body.position.y = 0.06 * reachK + 0.05 * rollK;
    // hide: backs into the hideout until only the face pokes out (the peek slides it a little further out)
    const peek = hiding ? Math.max(0, Math.sin(t * 0.9)) * 0.08 : 0;
    body.position.z = BODY_Z - 0.14 * hideK + peek;

    // --- legs: diagonal trot from the distance-driven gait (never time), tucked, splayed, flopped ---
    for (let i = 0; i < 4; i++) {
      const leg = legs[i];
      const front = i < 2;
      const s = i % 2 === 0 ? -1 : 1;
      const legPhase = i === 0 || i === 3 ? 0 : Math.PI;
      let rx = 0;
      let rz = 0;
      let lift = 0;
      if (moving) {
        const g = legSwing(p.gait, legPhase);
        rx = g.swing * (running ? 0.95 : 0.7);
        lift = g.lift * (running ? 0.035 : 0.025);
      }
      if (strut) rx = Math.sin(time * Math.PI * 2 * 2 + legPhase) * 0.35; // stepping in place
      if (popcorn) {
        rz = s * 0.55 * splay;
        rx = (front ? -0.4 : 0.5) * splay;
      }
      if (anim === 'fall' || anim === 'drag') {
        rz = s * 0.7;
        rx = Math.sin(time * 10 + i) * 0.4;
      }
      // pose weights blend over the gait (never replace it)
      if (reachK > 0) rx = lerp(rx, front ? -0.5 : 0.25, reachK);
      if (anim === 'wave' && i === 1) {
        rx = -1.5 + Math.sin(time * 12) * 0.35;
        rz = 0.3;
      }
      if (groom && front) {
        rx = -2.1 + Math.sin(time * Math.PI * 2 * 5 + i * Math.PI) * 0.3;
        rz = -s * 0.25;
      }
      if (flopK > 0) rx = lerp(rx, front ? -1.0 : 1.4, flopK); // hind feet slide out behind, front paws forward
      if (refuse && front && t >= 0.6 && t < 1.3) rx = -0.5 * bump((t - 0.6) / 0.7);
      leg.rotation.x = approach(leg.rotation.x, rx, 18, dt);
      leg.rotation.z = approach(leg.rotation.z, rz, 18, dt);
      // loaf / sleep / hide / ball: legs fold away under the body
      const fold = Math.max(tuckK, rollK) * (1 - flopK);
      leg.scale.y = Math.max(0.15, 1 - 0.85 * fold);
      leg.position.y = HIP_Y + lift + 0.02 * fold - 0.05 * flopK;
      leg.visible = rollK < 0.8;
    }

    // --- head ---
    let hYaw = headTwist;
    let hPitch = 0.04 * sitK;
    let hRoll = 0;
    if (p.glance && !freeze) {
      hYaw += p.glance.x * 0.35;
      hPitch += -p.glance.y * 0.2;
    }
    if (wheek) hPitch += -0.42 * reachK; // nose up to the sky
    if (anim === 'sniff') hPitch += -0.25 + Math.sin(time * 3) * 0.05;
    if (anim === 'think') {
      hRoll = 0.22;
      hPitch -= 0.15;
    }
    if (anim === 'listen') {
      hRoll = -0.15;
      hPitch -= 0.1;
    }
    if (anim === 'dizzy') {
      hRoll = Math.sin(time * 6) * 0.3;
      hYaw = Math.cos(time * 4) * 0.3;
    }
    if (chatter && t < 0.95) hPitch += -0.25; // head raised, a warning
    if (strut) hPitch += -0.2;
    if (groom) hPitch += 0.35;
    if (chew) hPitch += 0.08 + Math.abs(Math.sin(time * Math.PI * 6)) * 0.035;
    if (nibble) hPitch += 0.25 + chompDip(t) * 0.12;
    if (refuse) {
      if (t < 0.6) hPitch += 0.35; // sniff it
      else if (t < 1.3) hPitch += 0.2;
      else hYaw += Math.sin(t * 18) * 0.35 * Math.max(0, 1 - (t - 1.3) / 0.8); // head shake
    }
    if (anim === 'shake') hYaw += Math.sin(t * 18) * 0.35 * Math.max(0, 1 - t / 0.8);
    if (flopK > 0) hPitch += 0.18 * flopK;
    if (sleeping) hPitch += 0.12;
    if (p.pet > 0.05) hPitch += 0.12 * p.pet; // leans into the hand
    // nose-to-rump shake at the end of a wash, and after a squish release / recover
    if ((groom && t % 2.4 > 2.0) || (anim === 'shrug' && t < 0.5)) shakeK = 1;
    shakeK = Math.max(0, shakeK - dt * 3);
    hYaw += Math.sin(time * 40) * 0.14 * shakeK;
    body.rotation.z += Math.sin(time * 40 + 1) * 0.05 * shakeK;
    head.rotation.y = approach(head.rotation.y, hYaw, 12, dt);
    head.rotation.x = approach(head.rotation.x, hPitch, 12, dt);
    head.rotation.z = approach(head.rotation.z, hRoll, 12, dt);
    head.position.y = HEAD_Y - 0.04 * tuckK - 0.08 * flopK;
    head.position.z = HEAD_Z + (refuse && t >= 0.6 && t < 1.3 ? 0.06 * bump((t - 0.6) / 0.7) : 0); // nose-push

    // mouth: wheek calls, teeth chatter, yawns, chewing
    let open = 0;
    if (wheek) open = bump(phase(t % 0.7, 0.05, 0.4)) * 1.0;
    if (chatter && t < 0.95) open = Math.sin(time * Math.PI * 2 * 15) > 0 ? 0.45 : 0;
    if (anim === 'yawn') open = bump(phase(t % 2.4, 0.2, 1.2)) * 1.3;
    if (chew || nibble) open = Math.abs(Math.sin(time * Math.PI * 6)) * 0.35;
    mouth.scale.set(1 + 0.4 * open, 1 + 2.5 * open + (pleased ? 0.4 : 0), 1);
    mouth.position.y = -0.1 - 0.018 * open;
    for (const tooth of teeth) tooth.visible = open > 0.3;

    // hay strand: shortens in steps as it is chewed in (a 3 s loop, a fresh strand each time)
    hay.visible = chew;
    if (chew) {
      const k = (t % 3) / 3;
      const len = 1 - 0.85 * Math.floor(k * 6) / 6;
      strand.scale.z = len;
      strand.position.z = 0.13 * len;
      strand2.visible = Math.floor(t / 3) % 2 === 1;
    }

    // nose wiggle (the sniff micro, faster while sniffing about) and whiskers
    const sniffK = Math.max(tw.k('sniff', 0.3), anim === 'sniff' ? 1 : 0);
    const wig = freeze ? 0 : Math.sin(time * Math.PI * 2 * 10) * sniffK;
    nose.scale.set(1.3 * (1 + 0.08 * wig), 0.75 * (1 + 0.15 * wig), 0.7);
    nose.position.y = -0.015 + 0.006 * wig;
    for (let i = 0; i < whiskers.length; i++) {
      const s = i < 2 ? -1 : 1;
      whiskers[i].rotation.z = s * (i % 2 === 0 ? -0.12 : 0.1) + wig * 0.08 * (i % 2 === 0 ? 1 : -1);
    }

    // ears: petals droop sideways; up for a freeze, flat for a run, one flicks on the earFlick micro
    const flick = tw.k('earFlick', 0.25);
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      let rz = -s * 0.8;
      let rx = -0.2;
      if (freeze || anim === 'listen') rz = -s * 0.45;
      if (runK > 0) rx = lerp(rx, 0.7, runK);
      if (popcorn) rz = -s * (0.8 + 0.5 * splay);
      if (sq > 0.1) rz = lerp(rz, -s * 1.4, sq);
      if (flopK > 0) rz = lerp(rz, -s * 1.3, flopK);
      earGroups[i].rotation.z = approach(earGroups[i].rotation.z, rz, 14, dt);
      earGroups[i].rotation.x = approach(earGroups[i].rotation.x, rx, 14, dt);
      // the flick is additive on the settled pose, so the end keyframe is back at rest
      earGroups[i].rotation.x += i === earAlt ? flick * 0.6 : 0;
      earGroups[i].visible = rollK < 0.8;
    }

    // --- eyes: dark beads; wide for a freeze, closed asleep and flopped out ---
    eyes.blinkEnabled = !freeze;
    let eyeState: Parameters<Eyes['update']>[2] = 'open';
    if (anim === 'faint' || sleeping) eyeState = 'closed';
    else if (pleased || popcorn || strut || anim === 'breathe') eyeState = 'happy';
    else if (freeze || anim === 'drag' || anim === 'fall' || hiding) eyeState = 'wide';
    else if (anim === 'dizzy') eyeState = 'dizzy';
    else if (sq > 0.25 || chatter) eyeState = 'squint';
    else if (anim === 'loaf' || flopK > 0.5) eyeState = 'half';
    eyes.lidOverride = -1;
    // napping through a sleepy stretch or roll-over (touch.ts): it never opens its eyes
    if (p.asleep) eyeState = 'closed';
    eyes.update(dt, p.glance, eyeState, time);

    // --- facing: a clear 3/4 view at rest so the long body reads; side-on while trotting ---
    let yawTarget = p.facing === 1 ? 1.35 : -1.35;
    if (!moving && anim !== 'spin' && anim !== 'tailchase') yawTarget = p.facing * 0.72;
    if (anim === 'spin') yawTarget = yaw + dt * 11;
    if (anim === 'tailchase') yawTarget = yaw + dt * 7;
    if (rolling) yawTarget = p.facing * 1.4;
    if (popcorn) yawTarget = lerp(yawTarget, p.facing * 0.4, glanceAtUser(t % 0.8, 0.5, 0.3));
    if (chatter && t >= 0.95) yawTarget += Math.PI * 0.85; // turns its rump to the user
    if (hiding) yawTarget = p.facing * 0.45; // the door faces the user
    yaw = anim === 'spin' || anim === 'tailchase' ? yawTarget : approach(yaw, yawTarget, 7, dt);
    root.rotation.y = yaw;

    // --- roll / pitch ---
    let roll = 0;
    let pitch = 0;
    if (anim === 'dizzy') roll = Math.sin(time * 5) * 0.12;
    if (anim === 'drag') {
      roll = Math.sin(time * 2.5) * 0.08;
      pitch = -0.3;
    }
    root.rotation.z = roll + faintRoll;
    root.rotation.x = pitch;
    if (anim === 'faint' && t < 0.4) root.position.y = Math.sin(t * Math.PI * 2.5) * 0.08 + 0.02;
    if (faintRoll > 0.3) root.position.y = 0.6 * (faintRoll / Math.PI); // belly up, four tiny feet in the air

    // --- hideout prop: pops in with an overshoot, shrinks away after ---
    hideout.visible = hideK > 0.01;
    if (hideout.visible) {
      const hs = hiding ? overshoot(clamp01(hideK), 0.1) : hideK;
      hideout.scale.setScalar(Math.max(0.001, hs));
    }

    // --- squash and stretch + squish ---
    const ss = squishScale(sq, 0.85);
    const st = Math.max(0.2, 1 + stretchK * 0.5);
    const sy = ss.sy * spring.sy / Math.sqrt(st);
    const sxz = ss.sxz * spring.sxz;
    root.scale.set(sxz, sy, sxz * st);
    if (p.squishPoint && sq > 0.01) {
      root.rotation.z += -p.squishPoint.x * 0.25 * sq;
      root.rotation.x += p.squishPoint.y * 0.15 * sq;
    }
    prevT = t;
    prevAnim = anim;
  }

  setColor(COLORS[0].id);

  const rig: PetRig & { head: THREE.Object3D } = {
    root,
    eyeState: () => eyes.state,
    height: 0.75,
    colors: COLORS.map((c) => ({ id: c.id, name: c.name })),
    setColor,
    applyPalette,
    update,
    mouth: mouthAnchor,
    head,
    legs,
    dispose: () => disposeGroup(root),
  };
  return rig;
}

export const guineapigRig: RigDefinition = {
  id: 'guineapig',
  name: 'Nugget the guinea pig',
  species: 'guineapig',
  personality: 'an excitable foodie with big wheek energy, popcorns when happy, easily spooked but brave once fed',
  defaultColor: 'tricolour',
  create: createGuineaPig,
};
