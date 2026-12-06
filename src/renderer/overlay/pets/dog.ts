import type { PetPalette } from '../../../shared/pet-palette.js';
import * as THREE from 'three';
import { legSwing } from '../../../shared/gait.js';
import type { PetPose, PetRig, RigDefinition } from './types.js';
import type { EyeState } from './rig-utils.js';
import { bakeRest, Coat, PART } from './coat.js';
import type { PetCoat } from '../../../shared/coat.js';
import {
  aliasAnim,
  applyComa,
  approach,
  bump,
  capsule,
  chompDip,
  cone,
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
  tailChain,
  tailWave,
  squishScale,
  torus,
} from './rig-utils.js';

interface DogColor {
  id: string;
  name: string;
  body: number;
  white: number;
  marking: number;
  ear: number;
}

const COLORS: readonly DogColor[] = [
  { id: 'corgi', name: 'Corgi', body: 0xe8923a, white: 0xfff6ea, marking: 0xd3782a, ear: 0xf4b4a4 },
  { id: 'tricolor', name: 'Tricolour', body: 0x4a2f26, white: 0xfbf5ec, marking: 0xd3904a, ear: 0xd3904a },
  { id: 'cream', name: 'Cream', body: 0xf3dfb9, white: 0xfffaf0, marking: 0xdcc091, ear: 0xf4b4a4 },
  { id: 'black', name: 'Black', body: 0x2b2728, white: 0xf4efe8, marking: 0x4a4345, ear: 0xc48f93 },
];

/**
 * A dog shape: the same rig and the same moves, with its own ears, legs, snout, tail and coat (research
 * pet-lover-next-level.md #3: about eight shapes cover most real dogs; these are the first three).
 */
export interface DogShape {
  id: string;
  /** prick (the corgi's big triangles), drop (a retriever's soft hanging ears) or fluffy (a doodle's curly ones) */
  ears: 'prick' | 'drop' | 'fluffy';
  /** extra leg length, rig units (the corgi's are 0: long and low) */
  leg: number;
  /** muzzle length × */
  snout: number;
  /** body length × (the corgi is the long one) */
  body: number;
  /** nub (corgi), otter (a retriever's thick, long tail) or plume (a doodle's curly tail held up) */
  tail: 'nub' | 'otter' | 'plume';
  /** smooth, soft (a short double coat) or curly (a doodle's fleece) */
  coat: 'smooth' | 'soft' | 'curly';
  /** muzzle in the coat colour (a doodle's teddy face) instead of white */
  plainFace?: boolean;
  colors: readonly DogColor[];
}

export const CORGI: DogShape = { id: 'dog', ears: 'prick', leg: 0, snout: 1, body: 1, tail: 'nub', coat: 'smooth', colors: COLORS };

/** A Labrador or golden retriever, or a mixed-breed dog of that build: the most common dog shape there is. */
export const RETRIEVER: DogShape = {
  id: 'retriever',
  ears: 'drop',
  leg: 0.17,
  snout: 1.35,
  body: 0.9,
  tail: 'otter',
  coat: 'soft',
  colors: [
    { id: 'golden', name: 'Golden', body: 0xd9a24e, white: 0xf3d9a8, marking: 0xb8822f, ear: 0xc98d4a },
    { id: 'yellow', name: 'Yellow Lab', body: 0xe8cf9c, white: 0xf6e8c8, marking: 0xd0b27a, ear: 0xd7b886 },
    { id: 'black', name: 'Black Lab', body: 0x2a2627, white: 0x3a3436, marking: 0x1f1c1d, ear: 0x2a2627 },
    { id: 'chocolate', name: 'Chocolate', body: 0x6b4130, white: 0x7d4f3b, marking: 0x55331f, ear: 0x6b4130 },
    { id: 'red', name: 'Fox red', body: 0xb9652e, white: 0xd99a62, marking: 0x9a4f22, ear: 0xb9652e },
    { id: 'mixed', name: 'Tan and white', body: 0xa87849, white: 0xf7f0e4, marking: 0x6e4a2c, ear: 0x8c623b },
  ],
};

/** A Cavoodle, Labradoodle or other poodle cross: curly fleece, teddy-bear face, fluffy ears. */
export const DOODLE: DogShape = {
  id: 'doodle',
  ears: 'fluffy',
  leg: 0.12,
  snout: 0.88,
  body: 0.88,
  tail: 'plume',
  coat: 'curly',
  plainFace: true,
  colors: [
    { id: 'apricot', name: 'Apricot', body: 0xe0a66e, white: 0xebba88, marking: 0xc98a52, ear: 0xd99a60 },
    { id: 'cream', name: 'Cream', body: 0xf1e1c4, white: 0xf7ecd8, marking: 0xdcc6a0, ear: 0xe9d6b2 },
    { id: 'red', name: 'Red', body: 0xae5a2c, white: 0xbf6b3a, marking: 0x8f4620, ear: 0xa35228 },
    { id: 'chocolate', name: 'Chocolate', body: 0x5e3b2a, white: 0x6e4633, marking: 0x4a2d20, ear: 0x5a3828 },
    { id: 'black', name: 'Black', body: 0x2b2729, white: 0x353033, marking: 0x211e20, ear: 0x2b2729 },
    { id: 'caramel', name: 'Caramel', body: 0xc7894f, white: 0xd8a06a, marking: 0xa86e3a, ear: 0xbe7f47 },
  ],
};

export const DOG_SHAPES: readonly DogShape[] = [CORGI, RETRIEVER, DOODLE];

/** One tail type: where it grows from and its shape (tailChain). */
export interface DogTail {
  /** base (y, z) in the rear group: inside the haunch, at the croup, so the tail grows out of the body */
  base: readonly [number, number];
  segs: number;
  segLen: number;
  /** radius along the tail, 0 = root .. 1 = tip (non-increasing) */
  radius: (u: number) => number;
  /** rest bend of each joint (rad, + = up): the tail's natural curve */
  rest: readonly number[];
}

export const DOG_TAILS: Record<DogShape['tail'], DogTail> = {
  // the corgi's short fluffy stump, pale at the end
  nub: { base: [0.16, -0.2], segs: 2, segLen: 0.05, radius: (u) => 0.072 - 0.024 * u, rest: [0, 0.2] },
  // a retriever's otter tail: thick at the root, tapering, hanging from the croup with an upward sweep to the tip
  otter: { base: [0.18, -0.2], segs: 7, segLen: 0.058, radius: (u) => 0.026 + 0.046 * Math.pow(1 - u, 1.2), rest: [0, 0.05, 0.09, 0.13, 0.16, 0.17, 0.16] },
  // a doodle's plume: carried up and curling forward over the back, a pom of curls at the end
  plume: { base: [0.18, -0.19], segs: 6, segLen: 0.05, radius: (u) => 0.068 - 0.018 * u, rest: [0, 0.3, 0.36, 0.4, 0.38, 0.32] },
};
const TAIL = DOG_TAILS;

const TAU = Math.PI * 2;
const OWN_FOOD_ANIMS = ['chomp', 'coma', 'bury'] as const;

export function createDog(shape: DogShape = CORGI): PetRig {
  const root = new THREE.Group();
  const C = shape.colors;
  const bodyM = mat(C[0].body);
  const whiteM = mat(C[0].white);
  const markM = mat(C[0].marking);
  const earM = mat(C[0].ear);
  // coats: painted markings for every dog; the doodle's curls and the retriever's soft coat are shading on the fur
  const coat = new Coat({ mark: markM.color, white: whiteM.color });
  coat.attach(bodyM, 'fur');
  coat.attach(whiteM, 'belly');
  coat.attach(markM, 'fur');
  coat.setCurl(shape.coat === 'curly' ? 1 : 0);
  coat.setFluff(shape.coat === 'soft' ? 0.3 : shape.coat === 'curly' ? 0.4 : 0);
  /** a face in the coat colour (doodle) uses the body material where the corgi has white */
  const faceM = shape.plainFace ? bodyM : whiteM;
  const LEG = shape.leg;
  /** how far the snout reaches past the corgi's */
  const SN = (shape.snout - 1) * 0.15;
  const darkM = mat(0x2a2320, { roughness: 0.4 });
  const tongueM = mat(0xf27a92, { roughness: 0.45 });
  const cheekM = mat(0xf7a6a0, { transparent: true, opacity: 0.55 });

  // ---- body: long loaf, front + wiggling rear ----
  const body = new THREE.Group();
  const TORSO_Z = 1.3 * shape.body;
  const torso = sphere(0.3, bodyM, 1, 0.85, TORSO_Z);
  torso.position.set(0, 0.36, 0.06);
  const chest = sphere(0.26, shape.plainFace ? bodyM : whiteM, 0.92, 0.62, 1.25 * shape.body);
  chest.position.set(0, 0.26, 0.12);
  body.add(torso, chest);

  const REAR_Z = -0.26 * shape.body;
  const rear = new THREE.Group();
  rear.position.set(0, 0.36, REAR_Z);
  const haunch = sphere(0.3, bodyM, 1.04, 0.92, 1);
  haunch.name = 'haunch';
  const haunchBelly = sphere(0.24, whiteM, 0.9, 0.65, 0.9);
  haunchBelly.position.set(0, -0.1, 0.02);
  rear.add(haunch, haunchBelly);
  body.add(rear);

  // ---- head ----
  const head = new THREE.Group();
  head.position.set(0, 0.74, 0.34);
  const skull = sphere(0.28, bodyM, 1.08, 0.96, 0.96);
  const muzzle = sphere(0.15, faceM, shape.snout > 1 ? 1.1 : 1.25, 0.8, 0.95 * shape.snout);
  muzzle.position.set(0, -0.09, 0.2 + SN * 0.6);
  const blaze = sphere(0.07, whiteM, 0.75, 2.1, 0.5);
  blaze.position.set(0, 0.07, 0.235);
  blaze.visible = shape.id === 'dog'; // the corgi's white stripe up the face
  const nose = sphere(0.045, darkM, 1.25, 0.85, 0.8, 10);
  nose.position.set(0, -0.04, 0.345 + SN);
  const mouthLine = torus(0.05, 0.011, darkM, Math.PI);
  mouthLine.rotation.z = Math.PI;
  mouthLine.position.set(0, -0.105, 0.33 + SN);
  mouthLine.scale.y = 0.5;
  const eyes = new Eyes({ spacing: 0.12, radius: 0.064, pupil: 0.042, y: 0.04, z: 0.225 });
  // brow dots
  for (const s of [-1, 1]) {
    const brow = sphere(0.035, markM, 1.3, 0.7, 0.5, 8);
    brow.position.set(s * 0.12, 0.14, 0.225);
    head.add(brow);
    const cheek = sphere(0.045, cheekM, 1.4, 0.9, 0.5, 8);
    cheek.position.set(s * 0.2, -0.06, 0.18);
    head.add(cheek);
  }
  // ears: the corgi's big triangles (slightly floppy), or soft drop ears that hang by the cheeks
  const ears: THREE.Group[] = [];
  const prick = shape.ears === 'prick';
  for (const s of [-1, 1]) {
    const ear = new THREE.Group();
    if (prick) {
      ear.position.set(s * 0.2, 0.2, -0.04);
      const outer = cone(0.11, 0.3, bodyM, 4);
      outer.rotation.y = Math.PI / 4;
      outer.scale.z = 0.55;
      outer.position.y = 0.12;
      const inner = cone(0.065, 0.2, earM, 4);
      inner.rotation.y = Math.PI / 4;
      inner.scale.z = 0.5;
      inner.position.set(0, 0.1, 0.035);
      ear.add(outer, inner);
      ear.rotation.z = -s * 0.4;
    } else if (shape.ears === 'drop') {
      // a soft flap hinged at the top of the head, hanging down past the eye
      ear.position.set(s * 0.25, 0.13, -0.03);
      const flap = sphere(0.1, earM, 0.42, 1.35, 0.95, 14);
      flap.position.set(s * 0.02, -0.11, 0);
      ear.add(flap);
    } else {
      // fluffy: a bigger, rounder flap of curls, a few puffs on top of each other
      ear.position.set(s * 0.25, 0.14, -0.03);
      const flap = sphere(0.11, earM, 0.55, 1.4, 1, 14);
      flap.position.set(s * 0.03, -0.12, 0);
      const puff = sphere(0.08, earM, 0.8, 0.9, 0.9, 12);
      puff.position.set(s * 0.04, -0.22, 0.01);
      ear.add(flap, puff);
    }
    head.add(ear);
    ears.push(ear);
  }
  if (shape.ears === 'fluffy') {
    // the doodle's topknot and cheek fluff: a teddy-bear head
    const topknot = sphere(0.17, bodyM, 1.15, 0.7, 1, 16);
    topknot.position.set(0, 0.2, 0.02);
    head.add(topknot);
    for (const s of [-1, 1]) {
      const cheekFluff = sphere(0.1, faceM, 0.9, 0.85, 0.9, 12);
      cheekFluff.position.set(s * 0.12, -0.12, 0.17);
      head.add(cheekFluff);
    }
  }
  // tongue: hinged under the muzzle
  const tongue = new THREE.Group();
  tongue.position.set(0, -0.14, 0.28 + SN);
  const tongueMesh = sphere(0.045, tongueM, 0.85, 0.35, 1.5, 10);
  tongueMesh.position.set(0, -0.015, 0.05);
  tongue.add(tongueMesh);
  head.add(skull, muzzle, blaze, nose, mouthLine, eyes.group, tongue);
  body.add(head);

  const mouthAnchor = new THREE.Object3D();
  mouthAnchor.position.set(0, -0.1, 0.38 + SN);
  head.add(mouthAnchor);

  // ---- legs: stubby (corgi) or long; a long hind leg gets a thigh and a hock that bends, so it is not a stilt ----
  const legs: THREE.Group[] = [];
  /** the lower leg of each long leg (null on the corgi's stubby ones): bends at the knee / hock */
  const shanks: (THREE.Group | null)[] = [];
  /** the long hind legs' thighs: they flatten when the dog lies down (sploot), so they never sink through the floor */
  const thighs: THREE.Mesh[] = [];
  const legPos: [number, number][] = [
    [-0.17, 0.26],
    [0.17, 0.26],
    [-0.17, -0.3],
    [0.17, -0.3],
  ];
  const legR = shape.coat === 'curly' ? 0.08 : 0.07;
  const longLegs = LEG > 0;
  /** knee (front) / stifle (hind) height below the hip, for long legs */
  const KNEE = 0.1;
  legPos.forEach(([x, z], i) => {
    const leg = new THREE.Group();
    leg.position.set(x, 0.2, z * (i < 2 ? 1 : shape.body));
    const legM = i < 2 && shape.id === 'dog' ? whiteM : bodyM;
    const pawM = shape.id === 'dog' ? whiteM : bodyM;
    const paw = sphere(0.08, pawM, 1, 0.65, 1.15, 10);
    if (!longLegs) {
      // longer legs reach further down from the same hip: the body is lifted by the same amount (LEG)
      const upper = capsule(legR, 0.08, legM);
      upper.position.y = -0.07;
      paw.position.set(0, -0.15, 0.02);
      leg.add(upper, paw);
      shanks.push(null);
    } else {
      // upper leg (thigh / forearm) from the hip to the knee, then a jointed lower leg that tapers to the paw. Matching
      // radii where the parts meet (a sphere at each joint, the tail's construction), so the bend never shows a seam.
      const hind = i >= 2;
      const rHip = legR * (hind ? 1.08 : 1);
      const rKnee = legR * 0.96;
      const rAnkle = legR * 0.8;
      const hip = sphere(rHip, legM, 1, 1, 1, 14);
      const top = cylinder(rHip, rKnee, KNEE, legM, 16);
      top.position.y = -KNEE / 2;
      leg.add(hip, top);
      if (hind) {
        // the thigh: a muscled ellipsoid that grows out of the haunch and tapers into the leg
        const thigh = sphere(0.1, bodyM, 0.86, 1.5, 1.22, 16);
        thigh.position.set(0, -0.02, 0.012);
        leg.add(thigh);
        thighs.push(thigh);
      }
      const shank = new THREE.Group();
      shank.position.y = -KNEE;
      const lowLen = 0.15 + LEG - KNEE;
      const knee = sphere(rKnee, legM, 1, 1, 1, 16);
      const low = cylinder(rKnee, rAnkle, lowLen, legM, 16);
      low.position.y = -lowLen / 2;
      paw.position.set(0, -lowLen, 0.02);
      shank.add(knee, low, paw);
      leg.add(shank);
      shanks.push(shank);
    }
    legs.push(leg);
    if (i < 2) body.add(leg);
    else {
      leg.position.set(x, -0.16, -0.04 * shape.body);
      rear.add(leg);
    }
  });

  // ---- tail: one smooth tapered tube on a joint chain (rig-utils tailChain), grown out of the top of the haunch ----
  // nub = the corgi's short fluffy stump (it helicopters), otter = a retriever's long tail, thick at the root and tapering,
  // feathered underneath, hanging with an upward sweep at the end; plume = a doodle's curly tail carried up over the back.
  const tail = new THREE.Group();
  const T = TAIL[shape.tail];
  tail.position.set(0, T.base[0], T.base[1]);
  const chain = tailChain({
    segs: T.segs,
    segLen: T.segLen,
    radius: T.radius,
    material: (i) => (shape.tail === 'nub' && i === T.segs - 1 ? whiteM : bodyM),
  });
  tail.add(chain.joints[0]);
  if (shape.tail === 'otter') {
    // the feathering: a soft fringe of longer hair along the underside, overlapping so it is one continuous fringe
    for (let i = 1; i < T.segs - 1; i++) {
      const r = chain.radii[i];
      const fringe = sphere(1, whiteM, r * 0.78, r * (1.05 + 0.35 * Math.sin((i / T.segs) * Math.PI)), T.segLen * 1.0, 12);
      fringe.position.set(0, -r * 0.55, -T.segLen / 2);
      chain.joints[i].add(fringe);
    }
  } else if (shape.tail === 'plume') {
    // a pom of curls at the end of the curl
    const pom = sphere(0.085, bodyM, 1, 1, 1.1, 16);
    pom.position.z = -T.segLen * 0.9;
    chain.joints[T.segs - 1].add(pom);
  }
  rear.add(tail);

  root.add(body);

  // ---- animation state ----
  let yaw = 0;
  let bob = 0;
  let faintRoll = 0;
  let sitK = 0;
  let sleepK = 0;
  let loafK = 0;
  let tailSpinA = 0;
  let tongueK = 1;
  let wiggleK = 0;
  let flickEar = 0;
  let flickArmed = false;
  let comaK = 0; // feeding: on its back, very full
  const tw = new MicroTwitch();

  function setColor(id: string) {
    const c = C.find((x) => x.id === id) ?? C[0];
    bodyM.color.setHex(c.body);
    whiteM.color.setHex(c.white);
    markM.color.setHex(c.marking);
    earM.color.setHex(c.ear);
  }

  /** A custom colour (src/shared/pet-palette.ts derivePalette). The only colour code added for custom colours. */
  function applyPalette(p: PetPalette) {
    bodyM.color.set(p.base);
    whiteM.color.set(p.belly);
    markM.color.set(p.markings);
    earM.color.set(p.nose);
    eyes.setColors(p.eye);
  }

  /** Decaying head-to-tail body shake: returns the root roll; call sites lag head/rear/ears by phase. */
  function shakeRoll(s: number, dur: number, amp: number, hz = 10): number {
    if (s < 0 || s > dur) return 0;
    return Math.sin(s * TAU * hz) * amp * Math.exp(-(s / dur) * 2.2);
  }

  function update(p: PetPose, dt: number) {
    const t = p.t * p.tempo;
    const time = p.time * p.tempo;
    const anim = aliasAnim(p.anim, OWN_FOOD_ANIMS);

    // ---- micro-idle layer ----
    tw.fire(p.micro, time);
    if (p.micro.includes('blink')) eyes.blink();
    const glanceK = tw.k('glance', 0.4);
    const earFlickK = tw.k('earFlick', 0.25);
    // feeding: chomp = three head dips at the treat; bury = digging (front paws alternate fast, nose down)
    const chomp = anim === 'chomp';
    const chompK = chomp ? chompDip(t) : 0;
    const burying = anim === 'bury';
    comaK = approach(comaK, anim === 'coma' ? 1 : 0, 5, dt);
    if (tw.playing('earFlick', 0.25)) {
      if (!flickArmed) {
        flickArmed = true;
        flickEar = Math.random() < 0.5 ? 0 : 1;
      }
    } else flickArmed = false;
    const tailTwitchRaw = tw.raw('tailTwitch', 0.5);

    const moving = anim === 'walk' || anim === 'run';
    const legFreq = anim === 'run' ? 12 : 7;
    const legAmp = anim === 'run' ? 0.95 : 0.7;
    const pleased = anim === 'happy' || p.pet > 0.3;

    // ---- choreography windows for the new anims ----
    // play bow weight (front down, rear up): bow loops, shrug and stretch use it one-shot
    let bowK = 0;
    let bowHop = 0;
    if (anim === 'bow') {
      const c = t % 2.2;
      bowK = c < 1.5 ? smooth(c / 0.25) : 1 - overshoot((c - 1.5) / 0.5, 0.12);
      bowHop = bump((c - 1.5) / 0.3) * 0.08;
    }
    if (burying) bowK = smooth(t / 0.3); // front down, rear up while digging
    // shrug: hop 0-0.3, shake 0.3-0.9, play bow toward the cursor 0.9-1.4, then normal
    let shakeS = -1;
    let shakeDur = 1;
    let shakeAmp = 0.25;
    if (anim === 'shrug') {
      bowHop = bump(t / 0.3) * 0.12;
      shakeS = t - 0.3;
      shakeDur = 0.6;
      shakeAmp = 0.22;
      if (t >= 0.9) bowK = t < 1.4 ? smooth((t - 0.9) / 0.2) : 1 - smooth((t - 1.4) / 0.3);
    }
    // groom: scratch 0-1.4, shake 1.4-2.4 (loop)
    const groomC = anim === 'groom' ? t % 2.4 : -1;
    const scratching = groomC >= 0 && groomC < 1.4;
    if (groomC >= 1.4) {
      shakeS = groomC - 1.4;
      shakeDur = 1.0;
      shakeAmp = 0.25;
    }
    const shake = shakeRoll(shakeS, shakeDur, shakeAmp);
    const shakeLag = (lag: number) => shakeRoll(shakeS - lag, shakeDur, shakeAmp);
    // stretch: wake stretch 0-1.2, yawn 1.2-2.0, then normal
    let stretchK = 0;
    let yawnK = 0;
    if (anim === 'stretch') {
      stretchK = t < 1.2 ? smooth(t / 0.25) : 1 - smooth((t - 1.2) / 0.3);
      yawnK = bump(phase(t, 1.2, 0.8));
      yawnK = Math.min(1, yawnK * 1.6);
    }
    // sniff: 2 s cycle with a hard sniff at 1.2 s
    const sniffC = anim === 'sniff' ? t % 2 : -1;
    const hardSniff = sniffC >= 0 ? phase(sniffC, 1.2, 0.5) : -1;
    // offended: sits with its back turned, peeks back twice
    const peek = anim === 'offended' ? Math.max(glanceAtUser(t, 0.6, 0.4), glanceAtUser(t, 1.2, 0.4)) : 0;

    let sitTarget = anim === 'sit' || anim === 'breathe' || anim === 'listen' || anim === 'think' || anim === 'offended' || scratching ? 1 : 0;
    if (anim === 'faint' || comaK > 0.01) sitTarget = 0;
    const sleepTarget = anim === 'sleep' ? 1 : 0;
    sitK = approach(sitK, sitTarget, 8, dt);
    sleepK = approach(sleepK, sleepTarget, 4, dt);
    loafK = approach(loafK, anim === 'loaf' ? 1 : 0, 6, dt);

    // body pose: sit = front up, rear planted; sleep = flat pancake (corgi sploot); loaf = sploot, awake
    body.rotation.x = -0.45 * sitK;
    // long legs lift the body; lying down, sitting or bowing folds them, so the lift goes (most of it, or some)
    const down = Math.min(1, Math.max(sleepK, loafK, comaK, faintRoll / (Math.PI / 2)) + 0.3 * sitK + 0.3 * bowK + 0.3 * stretchK);
    body.position.y = LEG * (1 - down) + 0.08 * sitK - 0.14 * sleepK - 0.14 * loafK - 0.03 * bowK;
    body.position.z = 0.1 * sitK;
    body.scale.set(1 + 0.08 * sleepK + 0.06 * loafK, (1 - 0.28 * sleepK) * (1 - 0.25 * loafK), 1 + 0.06 * sleepK + 0.04 * loafK);
    rear.position.y = 0.36 - 0.02 * sitK - LEG * 0.75 * sitK * (1 - Math.max(sleepK, loafK));
    rear.scale.set(1 + 0.12 * sitK, 1 - 0.1 * sitK, 1);

    // breathing
    const breath = anim === 'breathe' ? p.breath : Math.sin(time * (anim === 'sleep' ? 1.5 : 2.6));
    const breathAmp = anim === 'breathe' ? 0.14 : anim === 'sleep' ? 0.04 : 0.025;
    torso.scale.set(1 + breathAmp * breath, 0.85 + breathAmp * 0.8 * breath, 1.3 + breathAmp * breath);
    if (comaK > 0) torso.scale.multiplyScalar(1 + 0.15 * comaK); // rounder belly
    // sploot sigh: chest inflates then drops over the first second
    let sigh = 0;
    if (anim === 'loaf') {
      const k = t / 1.0;
      sigh = k < 0.45 ? smooth(k / 0.45) : 1 - smooth((k - 0.45) / 0.3);
    }
    chest.scale.set(0.92 * (1 + 0.2 * sigh), 0.62 * (1 + 0.35 * sigh), 1.25 * (1 + 0.1 * sigh));

    // butt wiggle
    const wiggleTarget = moving ? 1 : pleased || anim === 'dance' ? 0.7 : anim === 'bow' ? 0.5 : 0;
    wiggleK = approach(wiggleK, wiggleTarget, 8, dt);
    const wf = moving ? legFreq : 9;
    rear.rotation.y = Math.sin(time * wf) * 0.22 * wiggleK;
    rear.rotation.z = Math.cos(time * wf) * 0.14 * wiggleK + shakeLag(0.09) * 0.7;
    rear.rotation.x = 0.35 * sitK;

    // legs
    for (let i = 0; i < 4; i++) {
      const leg = legs[i];
      const legPhase = i === 0 || i === 3 ? 0 : Math.PI;
      let rx = 0;
      let rz = 0;
      // trot: diagonal pairs; each paw lifts while it travels forward and plants again
      let lift = 0;
      if (moving) {
        const g = legSwing(p.gait, legPhase);
        rx = g.swing * legAmp;
        lift = g.lift * (anim === 'run' ? 0.07 : 0.05);
      }
      if (anim === 'sniff') rx = Math.sin(time * legFreq * 0.7 + legPhase) * legAmp * 0.7;
      if (anim === 'drag') rx = Math.sin(time * 3 + i) * 0.25 + (i < 2 ? 0.5 : -0.3);
      if (anim === 'fall') {
        rx = i < 2 ? -1 : 1;
        rz = (i % 2 ? 1 : -1) * 0.6;
      }
      // pose weights blend over the gait (never replace it): a weight still fading out must not freeze the walk
      if (sitK > 0) rx = lerp(rx, i >= 2 ? (longLegs ? -1.3 : -1.4) : 0.45, sitK);
      if (sleepK > 0) {
        rx = lerp(rx, i < 2 ? (longLegs ? -1.5 : -1.2) : longLegs ? 1.75 : 1.3, sleepK);
        rz = lerp(rz, (i % 2 ? 1 : -1) * 0.5, sleepK);
      }
      if (loafK > 0) {
        // sploot: hind legs point backwards, front paws forward
        rx = lerp(rx, i < 2 ? (longLegs ? -1.5 : -1.2) : longLegs ? 1.75 : 1.5, loafK);
        rz = lerp(rz, (i % 2 ? 1 : -1) * 0.35, loafK);
      }
      if (anim === 'wave' && i === 1) {
        rx = -2.1;
        rz = 0.75 + Math.sin(time * 14) * 0.35;
      }
      if (anim === 'dance') rx = Math.sin(time * 8 + legPhase) * 0.7;
      if (anim === 'happy') rx = Math.sin(t * 9 + legPhase) * 0.5;
      if (bowK > 0 || stretchK > 0) {
        const k = Math.max(bowK, stretchK);
        rx = lerp(rx, i < 2 ? -1.6 : 0.15, k);
      }
      if (scratching && i === 3) {
        // right hind leg scratching near the right ear at 9 Hz
        rx = -2.0 + Math.sin(groomC * TAU * 9) * 0.35;
        rz = 0.55;
      }
      // bury: front paws dig alternately at 5 Hz
      if (burying && i < 2 && t > 0.3) rx = -1.0 + Math.sin(time * TAU * 5 + (i === 0 ? 0 : Math.PI)) * 0.75;
      // coma: legs in the air, a lazy wiggle
      if (comaK > 0) {
        rx = lerp(rx, (i < 2 ? -0.5 : 0.5) + 0.25 * Math.sin(time * 1.5 + i), comaK);
        rz = lerp(rz, (i % 2 ? 1 : -1) * 0.4, comaK);
      }
      leg.rotation.x = approach(leg.rotation.x, rx, 18, dt);
      leg.rotation.z = approach(leg.rotation.z, rz, 18, dt);
      const shank = shanks[i];
      if (shank) {
        // the knee / hock: a hind leg flexes as its paw comes forward and folds right under in a sit; a front paw tucks
        // back as it lifts; lying down they stretch out straight
        const hind = i >= 2;
        let bend = hind ? 0.12 + 0.55 * Math.max(0, -leg.rotation.x) * (1 - sitK) : 0.04 * Math.max(0, leg.rotation.x);
        if (moving) bend += (hind ? 3 : 5) * lift;
        if (hind) bend = lerp(bend, 2.9, sitK);
        bend *= 1 - Math.max(sleepK, loafK, comaK);
        if (scratching && i === 3) bend = 0.9;
        if (!hind && (bowK > 0 || stretchK > 0)) bend = lerp(bend, 0, Math.max(bowK, stretchK));
        shank.rotation.x = approach(shank.rotation.x, bend, 18, dt);
      }
      leg.position.y = approach(leg.position.y, (i < 2 ? 0.2 : -0.16) + lift, 24, dt);
    }
    for (const thigh of thighs) {
      const flat = Math.max(sleepK, loafK, comaK);
      thigh.scale.set(0.86, 1.5 - 0.5 * flat, 1.22 - 0.3 * flat);
    }

    // tail: a travelling wag down the chain (the tip a beat behind the root); the corgi's nub helicopters when pleased
    // (a long tail never does: a happy retriever or doodle wags wide and fast, the whole back end with it)
    const heli = (pleased || anim === 'dance') && shape.tail === 'nub' ? 1 : 0;
    let wag = moving ? 9 : anim === 'tailchase' ? 12 : 2.5;
    let amp = anim === 'sleep' || anim === 'faint' ? 0.05 : moving ? 0.45 : 0.25;
    if (anim === 'bow') {
      wag = 40;
      amp = 0.5;
    } else if (anim === 'sniff') {
      wag = hardSniff >= 0 ? 24 : 5;
      amp = 0.35;
    } else if (anim === 'offended') {
      wag = 3; // the tail betrays it
      amp = 0.15;
    } else if (anim === 'loaf') {
      wag = 1.8;
      amp = 0.3;
    } else if (burying) {
      wag = 14; // busy
      amp = 0.4;
    }
    if (shape.tail !== 'nub' && (pleased || anim === 'dance')) {
      wag = 15;
      amp = 0.6;
    }
    wag += 12 * glanceK; // glance micro: a short wag burst
    amp += 0.2 * glanceK;
    const twitch = tailTwitchRaw >= 0 ? Math.sin(tailTwitchRaw * TAU * 2) * 0.5 : 0; // two quick wags
    // carriage (the base joint's pitch, rad, + = up): low and relaxed at rest, up when happy, low and still when annoyed,
    // hanging when carried or asleep; then each breed's own set (a retriever's hangs, a doodle's is carried up)
    const up = pleased || anim === 'dance' ? 1 : 0;
    let carriage =
      anim === 'sleep' || anim === 'faint' || anim === 'coma' ? -0.75 : anim === 'drag' || anim === 'fall' ? -0.95 : anim === 'offended' ? -0.85 : moving ? (anim === 'run' ? 0.05 : -0.1) : -0.3;
    if (anim === 'tailchase') carriage = 0.45;
    if (anim === 'bow' || burying) carriage = 0.55;
    if (anim === 'sniff') carriage = 0.25;
    carriage += 0.6 * up;
    if (shape.tail === 'otter') carriage -= anim === 'offended' ? 0.15 : 0.25;
    if (shape.tail === 'plume') carriage = anim === 'offended' || anim === 'drag' || anim === 'fall' ? -0.35 : anim === 'sleep' || anim === 'faint' ? -0.2 : 0.85 + 0.2 * up;
    if (shape.tail === 'nub') carriage = Math.max(-0.35, carriage + 0.55);
    // sitting: the tail lies back along the floor behind the sitting dog (the rear group is tipped back by the sit)
    carriage = lerp(carriage, shape.tail === 'plume' ? 0.5 : shape.tail === 'nub' ? 0.1 : -0.1, sitK * (1 - up));
    if (loafK > 0) carriage = lerp(carriage, shape.tail === 'plume' ? 0.2 : -0.05, loafK);
    // the curl relaxes when the tail is lowered (annoyed, asleep), tightens a little when happy
    const curlK = anim === 'offended' || anim === 'sleep' || anim === 'faint' ? 0.35 : 1 + (shape.tail === 'plume' ? 0 : 0.25) * up;
    let baseYaw = 0;
    let basePitch = carriage;
    if (heli) {
      // helicopter: the stump sweeps a cone, round and round
      tailSpinA += dt * 22;
      baseYaw = Math.sin(tailSpinA) * 0.55;
      basePitch = carriage + 0.15 + Math.cos(tailSpinA) * 0.4;
    }
    tail.rotation.x = heli ? basePitch : approach(tail.rotation.x, basePitch, 8, dt);
    tail.rotation.y = heli ? baseYaw : approach(tail.rotation.y, 0, 10, dt);
    const nj = chain.joints.length;
    for (let i = 0; i < nj; i++) {
      const j = chain.joints[i];
      // idle sway: a slow lift and fall along the tail on top of the wag
      const sway = Math.sin(time * 1.3 - i * 0.6) * 0.025 * (moving ? 0.5 : 1);
      j.rotation.x = T.rest[i] * curlK + (i > 0 ? sway : 0);
      j.rotation.y = heli ? 0 : tailWave(time, wag, amp * 1.6, i, nj) + (twitch * (i + 1)) / nj;
    }

    // tongue: out most of the time, in when sleeping / thinking / squished
    const tongueTarget =
      anim === 'sleep' || anim === 'think' || anim === 'faint' || anim === 'offended' || anim === 'sniff' || p.squish > 0.3
        ? 0
        : anim === 'listen' || anim === 'sit'
          ? 0.4
          : 1;
    tongueK = approach(tongueK, tongueTarget, 8, dt);
    const pant = moving || pleased || anim === 'tailchase' || anim === 'bow' ? Math.sin(time * 16) * 0.08 : Math.sin(time * 4) * 0.03;
    tongue.scale.set(1, Math.max(0.01, tongueK), Math.max(0.01, tongueK));
    tongue.rotation.x = 0.25 + pant;

    // ears: perk when listening, flop back when moving fast, droop when sad/sleep
    const perk = anim === 'listen' || anim === 'think' || anim === 'bow' ? 1 : 0;
    const flop = anim === 'run' || anim === 'fall' || anim === 'drag' ? 1 : 0;
    const droop = anim === 'sleep' || anim === 'faint' || anim === 'dizzy' || p.squish > 0.3 ? 1 : 0;
    const earsBack = anim === 'offended' ? 1 : Math.max(yawnK, loafK * 0.5);
    if (!prick) {
      // drop ears: hang by the cheeks, lift at the base when alert, fly back at a run, bounce when happy
      for (let i = 0; i < 2; i++) {
        const s = i === 0 ? -1 : 1;
        let rz = s * (0.1 + 0.35 * flop + 0.05 * earsBack) - s * 0.12 * perk;
        let rx = -0.3 * perk + 0.7 * flop + 0.35 * earsBack - 0.1 * droop;
        if (moving && !flop) rx += Math.sin(p.gait + i) * 0.18;
        if (anim === 'happy' || anim === 'dance') rz += s * Math.abs(Math.sin(time * 9 + i * Math.PI)) * 0.25;
        if (scratching && i === 1) rz += Math.sin(groomC * TAU * 9) * 0.2;
        ears[i].rotation.z = approach(ears[i].rotation.z, rz, 10, dt);
        ears[i].rotation.x = approach(ears[i].rotation.x, rx, 10, dt);
        ears[i].rotation.z += shakeLag(0.17) * 1.6;
        if (i === flickEar) ears[i].rotation.z += s * 0.35 * earFlickK;
      }
    }
    for (let i = 0; i < (prick ? 2 : 0); i++) {
      const s = i === 0 ? -1 : 1;
      let rz = -s * (0.4 - 0.2 * perk + 0.5 * droop - 0.25 * earsBack);
      let rx = -0.1 * perk + 0.9 * flop * -1 + 0.3 * droop + 0.55 * earsBack;
      if (moving && !flop) rx += Math.sin(p.gait + i) * 0.12;
      if (anim === 'happy' || anim === 'dance') rz += Math.sin(time * 9 + i * Math.PI) * 0.12;
      if (scratching && i === 1) rz += Math.sin(groomC * TAU * 9) * 0.15;
      ears[i].rotation.z = approach(ears[i].rotation.z, rz, 10, dt);
      ears[i].rotation.x = approach(ears[i].rotation.x, rx, 10, dt);
      // additive: shake lag and the ear-flick micro
      ears[i].rotation.z += shakeLag(0.17) * 1.2;
      if (i === flickEar) {
        ears[i].rotation.z += -s * 0.6 * earFlickK;
        ears[i].rotation.x += -0.35 * earFlickK;
      }
    }

    // head: glance + tilts. Counter the body's sit tilt so the head stays level.
    let headYaw = 0;
    let headPitch = 0.45 * sitK;
    let headRoll = 0;
    if (p.glance && anim !== 'offended') {
      headYaw += p.glance.x * 0.5 * (1 + glanceK);
      headPitch += -p.glance.y * 0.3 * (1 + glanceK);
    }
    if (anim === 'think') {
      headRoll = 0.3;
      headPitch -= 0.3;
    }
    if (anim === 'listen') {
      headRoll = -0.35;
      headPitch -= 0.1;
    }
    if (anim === 'dizzy') {
      headRoll = Math.sin(time * 6) * 0.35;
      headYaw = Math.cos(time * 4) * 0.3;
    }
    if (anim === 'dance') {
      headRoll = Math.sin(time * 8) * 0.3;
      headPitch += Math.abs(Math.sin(time * 8)) * -0.2;
    }
    if (anim === 'tailchase') headYaw = -1.2;
    if (anim === 'happy') headPitch += Math.sin(t * 9) * 0.1;
    if (p.pet > 0.05) headPitch += -0.25 * p.pet;
    if (anim === 'sleep') headPitch += 0.55;
    if (anim === 'drag') headPitch -= 0.2;
    if (anim === 'sniff') {
      headPitch += 0.5; // nose to the ground
      headYaw += Math.sin(time * TAU * 8) * 0.05;
      if (hardSniff >= 0) headPitch += Math.abs(Math.sin(hardSniff * Math.PI * 3)) * 0.14; // 3 quick bobs
    }
    if (scratching) {
      headRoll = -0.4;
      headYaw = 0.3;
      headPitch += 0.1;
    }
    if (anim === 'offended') headYaw = p.facing * 1.1 * peek;
    if (anim === 'loaf') headPitch += 0.12 * loafK;
    headPitch -= 0.4 * bowK + 0.5 * stretchK + 0.35 * yawnK;
    // chomp: nose down to the treat, three dips; bury: nose to the ground, following the paws
    if (chomp) headPitch += 0.4 + 0.3 * chompK;
    if (burying) headPitch += 1.0 + Math.sin(time * TAU * 5) * 0.06;
    head.rotation.y = approach(head.rotation.y, headYaw, 10, dt);
    head.rotation.x = approach(head.rotation.x, headPitch, 10, dt);
    head.rotation.z = approach(head.rotation.z, headRoll, 10, dt) + shakeLag(0.06) * -0.8;
    head.position.y = lerp(0.74, 0.7, sitK) - 0.1 * sleepK - 0.1 * loafK;
    head.position.z = lerp(0.34, 0.3, sitK) + 0.08 * sleepK + 0.06 * loafK;
    nose.position.x = anim === 'sniff' ? Math.sin(time * TAU * 8 + 1) * 0.01 : 0;

    // eyes
    let eyeState: EyeState = 'open';
    if (anim === 'sleep' || anim === 'faint' || comaK > 0.5) eyeState = 'closed';
    else if (pleased || anim === 'dance' || anim === 'breathe' || (chomp && t > 1.2)) eyeState = 'happy';
    else if (anim === 'drag' || anim === 'fall' || anim === 'listen') eyeState = 'wide';
    else if (anim === 'dizzy') eyeState = 'dizzy';
    else if (p.squish > 0.25) eyeState = 'squint';
    if (scratching || yawnK > 0.3 || burying) eyeState = 'squint';
    else if (anim === 'loaf') eyeState = 'half';
    else if (anim === 'bow') eyeState = 'happy';
    const look = anim === 'offended' ? (peek > 0 ? { x: p.facing * 0.8, y: 0 } : { x: -p.facing * 0.4, y: -0.2 }) : p.glance;
    // napping through a sleepy stretch or roll-over (touch.ts): it never opens its eyes
    if (p.asleep) eyeState = 'closed';
    eyes.update(dt, look, eyeState, time);
    let mouthY = pleased ? 1.4 : anim === 'fall' ? 1.6 : 0.5;
    if (anim === 'bow') mouthY = 1.3;
    if (anim === 'offended') mouthY = -0.4;
    mouthY = lerp(mouthY, 2.2, yawnK);
    if (chompK > 0) mouthY = 0.5 + 1.8 * chompK;
    mouthLine.scale.y = mouthY;

    // whole-body motion
    let targetY = 0;
    if (moving) targetY = Math.abs(Math.sin(p.gait)) * (anim === 'run' ? 0.07 : 0.03);
    if (anim === 'sniff') targetY = Math.abs(Math.sin(time * legFreq * 0.7)) * 0.02;
    if (anim === 'happy') targetY = Math.abs(Math.sin(t * 9)) * 0.16;
    if (anim === 'dance') targetY = Math.abs(Math.sin(time * 8)) * 0.1;
    if (p.pet > 0.3) targetY = Math.abs(Math.sin(time * 9)) * 0.04 * p.pet;
    targetY += bowHop;
    bob = approach(bob, targetY, 20, dt); // the canvas follows the lift (pets/stage.ts), so no cap
    root.position.y = bob;

    // facing
    let yawTarget = p.facing === 1 ? 1.05 : -1.05;
    if (!moving && anim !== 'tailchase' && anim !== 'spin') yawTarget *= 0.3;
    if (anim === 'offended') yawTarget += Math.PI; // back to the camera
    if (anim === 'shrug' && p.glance) yawTarget += p.glance.x * 0.5 * bowK; // bow toward the cursor
    if (anim === 'spin') yawTarget = yaw + dt * 11;
    if (anim === 'tailchase') yawTarget = yaw + dt * 7.5;
    yaw = anim === 'spin' || anim === 'tailchase' ? yawTarget : approach(yaw, yawTarget, 7, dt);
    root.rotation.y = yaw;

    // roll / pitch / faint
    let roll = shake;
    let pitch = 0.3 * bowK + 0.2 * stretchK;
    if (anim === 'dance') roll = Math.sin(time * 8) * 0.18;
    if (anim === 'dizzy') roll = Math.sin(time * 5) * 0.12;
    if (anim === 'run') pitch = -0.08;
    if (anim === 'drag') {
      roll = Math.sin(time * 2.5) * 0.08;
      pitch = -0.3;
    }
    if (anim === 'fall') pitch = Math.sin(time * 4) * 0.2;
    if (anim === 'tailchase') pitch = 0.1;
    const faintTarget = anim === 'faint' ? (t < 0.5 ? 0 : Math.PI / 2) : 0;
    faintRoll = approach(faintRoll, faintTarget, 6, dt);
    root.rotation.z = roll + faintRoll;
    root.rotation.x = pitch;
    if (anim === 'faint' && t < 0.5) root.position.y = Math.sin(t * Math.PI * 2) * 0.12 + 0.02;
    if (faintRoll > 0.3) root.position.y = 0.17 * (faintRoll / (Math.PI / 2));
    applyComa(root, comaK, 1.05);

    // squish (volume preserving)
    const sq = p.squish;
    const ss = squishScale(sq, 0.85);
    root.scale.set(ss.sxz, ss.sy, ss.sxz);
    if (p.squishPoint && sq > 0.01) {
      root.rotation.z += -p.squishPoint.x * 0.25 * sq;
      root.rotation.x += p.squishPoint.y * 0.15 * sq;
    }
  }

  /** Coat & markings (src/shared/coat.ts): painted patches (dogs have no cat patterns). */
  function setCoat(c: PetCoat | null) {
    coat.setPatches(c?.patches);
  }

  bakeRest(root, new Map<THREE.Object3D, number>([[tail, PART.tail], ...ears.map((e) => [e, PART.ear] as [THREE.Object3D, number]), [head, PART.head], ...legs.map((l) => [l, PART.leg] as [THREE.Object3D, number])]));

  return {
    root,
    eyeState: () => eyes.state,
    height: 1.05 + LEG,
    colors: C.map((c) => ({ id: c.id, name: c.name })),
    setColor,
    applyPalette,
    setCoat,
    update,
    mouth: mouthAnchor,
    head,
    legs,
    dispose: () => disposeGroup(root),
  };
}

export const dogRig: RigDefinition = {
  id: 'dog',
  name: 'Biscuit the dog',
  species: 'dog',
  personality: 'enthusiastic, loyal, thinks every noise is a visitor, would do anything for a sock',
  defaultColor: 'corgi',
  create: () => createDog(CORGI),
};

/** The retriever (or mixed breed of that build): the dog rig with drop ears, long legs, a long snout and an otter tail. */
export const retrieverRig: RigDefinition = {
  id: 'retriever',
  name: 'Goldie the retriever',
  species: 'retriever',
  personality: 'soft-mouthed, food-motivated, brings you things, leans on you, never met a stranger',
  defaultColor: 'golden',
  create: () => createDog(RETRIEVER),
};

/** The doodle (a Cavoodle or other poodle cross): the dog rig with fluffy ears, a teddy face and a curly coat. */
export const doodleRig: RigDefinition = {
  id: 'doodle',
  name: 'Teddy the doodle',
  species: 'doodle',
  personality: 'bouncy velcro dog, follows you room to room, prances, head tilts, a clown with curls',
  defaultColor: 'apricot',
  create: () => createDog(DOODLE),
};
