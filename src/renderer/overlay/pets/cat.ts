import type { PetPalette } from '../../../shared/pet-palette.js';
import * as THREE from 'three';
import type { PetPose, PetRig, RigDefinition } from './types.js';
import { bakeRest, Coat, PART } from './coat.js';
import { catCoat, type CoatPattern, type PetCoat } from '../../../shared/coat.js';
import { legSwing } from '../../../shared/gait.js';
import { aliasAnim, applyComa, approach, box, bump, capsule, chompDip, cone, cylinder, disposeGroup, Eyes, glanceAtUser, lerp, mat, MicroTwitch, phase, smooth, sphere, squishScale, torus, type EyeState } from './rig-utils.js';

const OWN_FOOD_ANIMS = ['chomp', 'coma', 'refusePush'] as const;

/**
 * Colour presets. The older five keep the cat's own look (three stripes over the back); the coat presets (src/shared/
 * coat.ts) carry their pattern, drawn by the coat shader (coat.ts): picking "Tuxedo" from the colour menu is a tuxedo.
 */
const COLORS: readonly { id: string; name: string; body: number; belly: number; stripe: number; ear: number; pattern?: CoatPattern; dark?: number }[] = [
  { id: 'orange', name: 'Orange tabby', body: 0xf0953c, belly: 0xfbe2bd, stripe: 0xc56a1f, ear: 0xf7b6a3 },
  { id: 'grey', name: 'Grey', body: 0x9aa1ad, belly: 0xe8ebef, stripe: 0x6e7580, ear: 0xf2b4b4 },
  { id: 'black', name: 'Black', body: 0x3a3740, belly: 0x6c6878, stripe: 0x2a2730, ear: 0xd79aa0 },
  { id: 'cream', name: 'Cream', body: 0xf5e2c3, belly: 0xfff8ea, stripe: 0xd9bb8d, ear: 0xf7b6a3 },
  { id: 'calico', name: 'Calico', body: 0xf4efe6, belly: 0xffffff, stripe: 0xe38a3c, ear: 0xf7b6a3 },
  { id: 'brown-tabby', name: 'Brown tabby', body: 0xa8835a, belly: 0xead7b8, stripe: 0x4a3626, ear: 0xe9a99a, pattern: 'classic' },
  { id: 'tortie', name: 'Tortoiseshell', body: 0x33292a, belly: 0x3d3131, stripe: 0xd9792f, ear: 0xc98d8f, pattern: 'tortie' },
  { id: 'tuxedo', name: 'Tuxedo', body: 0x27232a, belly: 0xf7f3ec, stripe: 0x27232a, ear: 0xd79aa0, pattern: 'tuxedo' },
  { id: 'colourpoint', name: 'Colourpoint', body: 0xf0e4d0, belly: 0xfaf3e6, stripe: 0x5b4537, ear: 0x8a6a5c, pattern: 'colourpoint' },
];

const TAIL_SEGS = 9;
const TAIL_SEG_LEN = 0.068;
/** rest bend per tail joint (rad about X): back and out from the rump, then up and forward again: a lazy S */
const TAIL_CURVE = [0, -0.5, -0.42, -0.2, 0.08, 0.3, 0.36, 0.3, 0.2];
const LEG_Y = 0.22;

export function createCat(): PetRig {
  const root = new THREE.Group();
  const bodyM = mat(COLORS[0].body);
  const bellyM = mat(COLORS[0].belly);
  const stripeM = mat(COLORS[0].stripe);
  // coats (src/shared/coat.ts): patterns, painted patches and long hair, drawn on the fur by the coat shader
  const coat = new Coat({ mark: stripeM.color, white: bellyM.color });
  coat.attach(bodyM, 'fur');
  coat.attach(bellyM, 'belly');
  const earM = mat(COLORS[0].ear);
  const noseM = mat(0xf27f9a, { roughness: 0.4 });
  const darkM = mat(0x2a2320);

  // ---- body (chubby loaf) ----
  const body = new THREE.Group();
  const torso = sphere(0.34, bodyM, 1, 0.82, 1.12);
  torso.position.y = 0.36;
  const belly = sphere(0.26, bellyM, 1, 0.6, 0.9);
  belly.position.set(0, 0.28, 0.1);
  body.add(torso, belly);
  // stripes on the back: three short arcs over the spine (120° each, centred on top). They used to be horizontal
  // half-rings at belly height, which read as an inflatable ring around the middle.
  const backStripes: THREE.Mesh[] = [];
  for (let i = -1; i <= 1; i++) {
    const ring = torus(0.29, 0.03, stripeM, (Math.PI * 2) / 3);
    backStripes.push(ring);
    ring.rotation.z = Math.PI / 6; // arc spans 30°..150°: the top of the back
    ring.position.set(0, 0.36, i * 0.17);
    ring.scale.set(1, 0.92, 1);
    body.add(ring);
  }

  // ---- head ----
  const head = new THREE.Group();
  head.position.set(0, 0.7, 0.24);
  const skull = sphere(0.27, bodyM, 1.08, 0.95, 0.95);
  const muzzle = sphere(0.14, bellyM, 1.3, 0.75, 0.8);
  muzzle.position.set(0, -0.07, 0.2);
  const nose = sphere(0.035, noseM, 1.2, 0.8, 0.8, 8);
  nose.position.set(0, -0.02, 0.33);
  const mouth = torus(0.045, 0.012, darkM, Math.PI);
  mouth.rotation.z = Math.PI;
  mouth.position.set(0, -0.08, 0.31);
  mouth.scale.y = 0.6;
  const eyes = new Eyes({ spacing: 0.11, radius: 0.062, pupil: 0.038, color: 0x2a4d2a, y: 0.05, z: 0.22 });
  const cheekM = mat(0xf7a6a0, { transparent: true, opacity: 0.55 });
  for (const s of [-1, 1]) {
    const cheek = sphere(0.045, cheekM, 1.4, 0.9, 0.5, 8);
    cheek.position.set(s * 0.17, -0.04, 0.2);
    head.add(cheek);
  }
  const ears: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const ear = new THREE.Group();
    ear.position.set(s * 0.17, 0.2, -0.02);
    const outer = cone(0.09, 0.19, bodyM, 4);
    outer.rotation.y = Math.PI / 4;
    const inner = cone(0.05, 0.12, earM, 4);
    inner.rotation.y = Math.PI / 4;
    inner.position.set(0, -0.015, 0.03);
    ear.add(outer, inner);
    ear.rotation.z = -s * 0.25;
    head.add(ear);
    ears.push(ear);
  }
  const whiskerM = mat(0xfff5e6, { roughness: 0.9 });
  for (const s of [-1, 1]) {
    for (let i = 0; i < 2; i++) {
      const w = box(0.2, 0.008, 0.008, whiskerM);
      w.position.set(s * 0.2, -0.05 - i * 0.03, 0.26);
      w.rotation.z = s * (0.15 - i * 0.3);
      head.add(w);
    }
  }
  head.add(skull, muzzle, nose, mouth, eyes.group);

  // ---- legs ----
  const legs: THREE.Group[] = [];
  const legPos: [number, number][] = [
    [-0.18, 0.2],
    [0.18, 0.2],
    [-0.18, -0.2],
    [0.18, -0.2],
  ];
  for (const [x, z] of legPos) {
    const leg = new THREE.Group();
    leg.position.set(x, LEG_Y, z);
    const upper = capsule(0.075, 0.12, bodyM);
    upper.position.y = -0.08;
    const paw = sphere(0.085, bellyM, 1, 0.7, 1.1, 10);
    paw.position.set(0, -0.2, 0.02);
    leg.add(upper, paw);
    legs.push(leg);
    body.add(leg);
  }

  // ---- tail: one smooth tapered tube (overlapping tapered segments on a joint chain), darker towards the tip ----
  const tail = new THREE.Group();
  tail.position.set(0, 0.4, -0.34);
  const tailSegs: THREE.Group[] = [];
  let parent: THREE.Object3D = tail;
  const tailR = (i: number) => 0.058 - (i / TAIL_SEGS) * 0.026;
  for (let i = 0; i < TAIL_SEGS; i++) {
    const seg = new THREE.Group();
    const m = i >= TAIL_SEGS - 2 ? stripeM : bodyM;
    // a tapered sleeve from this joint to the next, with a ball at the joint so a bend never opens a gap
    const sleeve = cylinder(tailR(i + 1), tailR(i), TAIL_SEG_LEN, m, 14);
    sleeve.position.y = TAIL_SEG_LEN / 2;
    const joint = sphere(tailR(i), m, 1, 1, 1, 14);
    seg.add(sleeve, joint);
    if (i === TAIL_SEGS - 1) {
      const tip = sphere(tailR(i + 1), m, 1, 1, 1, 14);
      tip.position.y = TAIL_SEG_LEN;
      seg.add(tip);
    }
    seg.position.y = i === 0 ? 0 : TAIL_SEG_LEN;
    parent.add(seg);
    parent = seg;
    tailSegs.push(seg);
  }
  body.add(tail);

  // ---- long hair (Coat & markings): a ruff, cheek tufts, a fluffy chest and a plumed tail; hidden on a short coat ----
  const longHair: THREE.Mesh[] = [];
  const ruff = sphere(0.25, bodyM, 1.22, 0.62, 0.95, 18);
  ruff.position.set(0, 0.55, 0.16);
  const bib = sphere(0.17, bellyM, 1.1, 1.05, 0.7, 14);
  bib.position.set(0, 0.42, 0.3);
  body.add(ruff, bib);
  longHair.push(ruff, bib);
  for (const sx of [-1, 1]) {
    // cheek tufts: small and tucked in, so they read as fluff, not ear-muffs
    const tuft = sphere(0.075, bodyM, 0.55, 0.9, 0.75, 12);
    tuft.position.set(sx * 0.235, -0.11, 0.02);
    tuft.rotation.z = sx * 0.7;
    head.add(tuft);
    longHair.push(tuft);
  }
  tailSegs.forEach((seg, i) => {
    if (i === 0) return;
    const plume = sphere(tailR(i) * 2.1, i >= TAIL_SEGS - 2 ? stripeM : bodyM, 1, 1.3, 1, 12);
    plume.position.y = TAIL_SEG_LEN / 2;
    seg.add(plume);
    longHair.push(plume);
  });
  for (const m of longHair) m.visible = false;

  root.add(body, head);

  const mouthAnchor = new THREE.Object3D();
  mouthAnchor.position.set(0, -0.08, 0.36);
  head.add(mouthAnchor);

  // ---- animation state ----
  let yaw = 0;
  let bob = 0;
  let faintRoll = 0;
  let sitK = 0;
  let sleepK = 0;
  let loafK = 0;
  let backTurn = 0; // 0..1 → turned away from the camera (offended)
  let hopSquash = 0;
  let comaK = 0; // feeding: on its back, very full
  const tw = new MicroTwitch();

  function setColor(id: string) {
    const c = COLORS.find((x) => x.id === id) ?? COLORS[0];
    bodyM.color.setHex(c.body);
    bellyM.color.setHex(c.belly);
    stripeM.color.setHex(c.stripe);
    earM.color.setHex(c.ear);
    coat.setPresetPattern(c.pattern);
    syncCoat();
  }

  /** The old back stripes show only on the cat's own look; any coat pattern draws its own. */
  function syncCoat() {
    const own = coat.pattern === 0;
    for (const r of backStripes) r.visible = own;
  }

  /** Coat & markings (src/shared/coat.ts): the chosen coat's pattern, long hair and painted patches. */
  function setCoat(c: PetCoat | null) {
    coat.setPattern(catCoat(c?.coat)?.pattern ?? null);
    const long = c?.longHair === true;
    for (const m of longHair) m.visible = long;
    coat.setFluff(long ? 0.9 : 0);
    coat.setPatches(c?.patches);
    syncCoat();
  }

  /** A custom colour (src/shared/pet-palette.ts derivePalette). The only colour code added for custom colours. */
  function applyPalette(p: PetPalette) {
    bodyM.color.set(p.base);
    bellyM.color.set(p.belly);
    stripeM.color.set(p.markings);
    earM.color.set(p.nose);
    noseM.color.set(p.nose);
    eyes.setColors(p.eye);
    coat.setPresetPattern(null); // a custom colour keeps the chosen coat's pattern (or the cat's own look)
    syncCoat();
  }

  function update(p: PetPose, dt: number) {
    const t = p.t * p.tempo;
    const time = p.time * p.tempo;
    const anim = aliasAnim(p.anim, OWN_FOOD_ANIMS);
    const moving = anim === 'walk' || anim === 'run';
    const legFreq = anim === 'run' ? 11 : 6.5;
    const legAmp = anim === 'run' ? 0.95 : 0.7;

    // micro-idle layer (§9): additive twitches on top of whatever the body does
    tw.fire(p.micro, time);
    if (p.micro.includes('blink')) eyes.blink(0.12);
    const glanceK = tw.k('glance', 0.4);
    const earFlickK = tw.k('earFlick', 0.18);
    const tailTwitchK = tw.k('tailTwitch', 0.25);

    // NEW anim choreography (§10 recipes, design/species/cat.json)
    const loaf = anim === 'loaf' || (anim === 'knead' && t > 0.1);
    const groom = anim === 'groom';
    const groomC = groom ? t % 3.2 : -1; // 0-0.4 paw up, 0.4-1.6 licks, 1.6-2.2 paw over ear, 2.2-3.2 freeze + glance
    const stare = anim === 'stare';
    const stretchA = anim === 'stretch';
    const hop = anim === 'hop';
    const hopC = hop ? t % 1.4 : -1; // 0-0.15 crouch, 0.15-0.6 leap, 0.6-0.8 land squash, rest settle
    const offended = anim === 'offended';
    const shrug = anim === 'shrug';
    const knead = anim === 'knead';
    // feeding: chomp = three head dips at the treat; refusePush = a paw shoves the food sideways, then it sits
    const chomp = anim === 'chomp';
    const chompK = chomp ? chompDip(t) : 0;
    const refusing = anim === 'refusePush';
    const pushK = refusing ? chompDip(t) : 0;
    comaK = approach(comaK, anim === 'coma' ? 1 : 0, 5, dt);

    // targets
    let sitTarget = anim === 'sit' || anim === 'breathe' || anim === 'listen' || anim === 'think' || stare || offended ? 1 : 0;
    if (shrug && t > 0.9) sitTarget = 1;
    if (groom) sitTarget = 1;
    if (refusing && t > 1.2) sitTarget = 1;
    if (comaK > 0.01) sitTarget = 0;
    const sleepTarget = anim === 'sleep' ? 1 : 0;
    if (anim === 'faint') sitTarget = 0;
    sitK = approach(sitK, sitTarget, 8, dt);
    sleepK = approach(sleepK, sleepTarget, 4, dt);
    loafK = approach(loafK, loaf ? 1 : 0, 5, dt);
    backTurn = approach(backTurn, offended && t > 0.5 ? 1 : 0, 4, dt);

    // body pose: sit = tilt torso back & raise front, sleep = flatten, loaf = low and compact
    body.rotation.x = -0.55 * sitK * (1 - loafK) - 0.05 * loafK;
    body.position.y = 0.1 * sitK * (1 - loafK) - 0.12 * sleepK - 0.08 * loafK;
    body.scale.set(1 + 0.1 * sleepK + 0.06 * loafK, 1 - 0.3 * sleepK - 0.12 * loafK, 1 + 0.08 * sleepK + 0.04 * loafK);
    head.position.set(0, lerp(lerp(0.7, 0.82, sitK), 0.62, loafK) - 0.3 * sleepK, lerp(lerp(0.24, 0.16, sitK), 0.22, loafK) + 0.12 * sleepK);
    head.rotation.x = 0.5 * sleepK;

    // stretch: front legs forward, chest down, rear up (pitch -20°) for 1.2 s, then a yawn
    const stretchK = stretchA ? smooth(Math.min(1, t / 0.4)) * (t < 1.2 ? 1 : Math.max(0, 1 - (t - 1.2) / 0.4)) : 0;
    const yawnK = stretchA ? bump(phase(t, 1.2, 0.9)) : 0;
    if (stretchK > 0) {
      // (gentler than it was: a -0.35 tip and a 0.06 drop pushed the hind legs 0.14 through the floor)
      body.rotation.x += -0.15 * stretchK;
      head.position.y += -0.12 * stretchK;
      head.position.z += 0.14 * stretchK;
    }

    // breathing (loaf: breathing only; stare: none)
    const breath = anim === 'breathe' ? p.breath : Math.sin(time * (anim === 'sleep' ? 1.6 : 2.4));
    const breathAmp = stare ? 0 : anim === 'breathe' ? 0.16 : anim === 'sleep' ? 0.04 : 0.025;
    torso.scale.set(1 + breathAmp * breath, 0.82 + breathAmp * 0.8 * breath, 1.12 + breathAmp * breath);
    if (comaK > 0) torso.scale.multiplyScalar(1 + 0.15 * comaK); // rounder belly
    // knead: body bobs 2% per press
    const kneadPh = knead ? (t % 0.7) / 0.7 : -1;
    if (knead) torso.scale.y += 0.02 * Math.abs(Math.sin(kneadPh * Math.PI));

    // legs
    for (let i = 0; i < 4; i++) {
      const leg = legs[i];
      const phase = i === 0 || i === 3 ? 0 : Math.PI;
      let rx = 0;
      let rz = 0;
      // walk / run: diagonal pairs; each paw lifts while it travels forward and plants again
      let lift = 0;
      if (moving) {
        const g = legSwing(p.gait, phase);
        rx = g.swing * legAmp;
        lift = g.lift * (anim === 'run' ? 0.075 : 0.055);
      }
      if (anim === 'drag') rx = Math.sin(time * 3 + i) * 0.25 + 0.3;
      if (anim === 'fall') {
        rx = i < 2 ? -0.9 : 0.9;
        rz = (i % 2 ? 1 : -1) * 0.5;
      }
      // pose weights blend over the gait (never replace it): a weight still fading out must not freeze the walk
      if (sitK > 0) rx = lerp(rx, i >= 2 ? -1.2 : 0.35, sitK); // back legs tuck
      if (sleepK > 0) rx = lerp(rx, i < 2 ? -1.3 : 1.2, sleepK);
      if (anim === 'wave' && i === 1) {
        rx = -2.2;
        rz = Math.sin(time * 14) * 0.35 - 0.3;
      }
      if (anim === 'dance') rx = Math.sin(time * 8 + phase) * 0.6;
      // loaf: legs folded under the body
      if (loafK > 0) rx = lerp(rx, i < 2 ? 1.4 : -1.4, loafK);
      // knead: front paws alternate presses
      if (knead && i < 2) rx = lerp(rx, -0.9 + 0.5 * Math.sin(kneadPh * Math.PI * 2 + (i === 0 ? 0 : Math.PI)), 0.9);
      // groom: right front paw up to the mouth, then over the ear
      if (groom && i === 1) {
        if (groomC < 1.6) rx = -2.0 + 0.25 * Math.sin(time * 12);
        else if (groomC < 2.2) rx = -2.6;
        else rx = -2.4; // frozen mid-groom
      }
      // stretch: front legs forward, rear planted
      if (stretchK > 0) rx = lerp(rx, i < 2 ? -1.3 : 0.2, stretchK);
      // hop: tuck in the air, splay on landing
      if (hop) {
        if (hopC < 0.15) rx = lerp(rx, 0.5, hopC / 0.15);
        else if (hopC < 0.6) rx = i < 2 ? -0.8 : 0.9;
        else rx = 0.3 * Math.max(0, 1 - (hopC - 0.6) / 0.4);
      }
      // shrug: lick one paw after the landing pause
      if (shrug && t > 1.0 && i === 1) rx = -2.0 + 0.2 * Math.sin(time * 10);
      // refusePush: the front right paw lifts and swipes sideways three times
      if (refusing && t <= 1.2 && i === 1) {
        rx = -1.5;
        rz = -(0.2 + 0.9 * pushK);
      }
      // coma: legs in the air, a lazy wiggle
      if (comaK > 0) {
        rx = lerp(rx, (i < 2 ? -0.5 : 0.5) + 0.25 * Math.sin(time * 1.5 + i), comaK);
        rz = lerp(rz, (i % 2 ? 1 : -1) * 0.35, comaK);
      }
      leg.rotation.x = approach(leg.rotation.x, rx, 18, dt);
      leg.rotation.z = approach(leg.rotation.z, rz, 18, dt);
      leg.position.y = approach(leg.position.y, LEG_Y + lift, 24, dt);
      // loaf: legs visually shortened (folded under)
      const legScale = 1 - 0.8 * loafK;
      leg.scale.y = approach(leg.scale.y, legScale, 10, dt);
    }

    // tail
    let tailBase = anim === 'sleep' ? 1.6 : anim === 'sit' ? 0.9 : 0.5;
    let tailWag = anim === 'happy' || p.pet > 0.2 || anim === 'dance' ? 10 : moving ? 4 : 1.5;
    let tailAmp = anim === 'happy' || p.pet > 0.2 ? 0.45 : 0.18;
    if (anim === 'fall' || anim === 'drag') {
      tailBase = -0.6;
      tailAmp = 0.1;
    }
    if (anim === 'tailchase') {
      tailBase = 0.3;
      tailWag = 6;
      tailAmp = 0.35;
    }
    // loaf: tail wraps around the front; offended: one lash
    if (loafK > 0.01) tailBase = lerp(tailBase, 2.0, loafK);
    if (offended) {
      tailBase = 0.6;
      tailAmp = 0.12;
    }
    if (p.pet > 0.2) tailBase = 0.2; // upright quiver when petted
    tail.rotation.x = approach(tail.rotation.x, tailBase, 6, dt);
    const lash = offended ? bump(phase(t, 0.15, 0.35)) : 0;
    for (let i = 0; i < tailSegs.length; i++) {
      const seg = tailSegs[i];
      seg.rotation.z = Math.sin(time * tailWag - i * 0.45) * tailAmp * (i === 0 ? 0.4 : 1) * 0.36 + lash * 0.35 * (i / tailSegs.length) + (i >= TAIL_SEGS - 3 ? tailTwitchK * 0.4 : 0);
      seg.rotation.x = i === 0 ? 0 : (TAIL_CURVE[i] ?? 0) * (1 - 0.6 * loafK) - 0.12 * loafK + 0.06 * sleepK + Math.sin(time * tailWag * 0.5 + i * 0.7) * 0.05;
      // think: tail tip taps
      if (anim === 'think' && i >= TAIL_SEGS - 3) seg.rotation.z += Math.sin(time * 5) * 0.25;
    }

    // ears
    const perk = anim === 'listen' || (anim === 'happy' && t < 0.4) ? 1 : 0;
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      const flat = anim === 'dizzy' || anim === 'faint' || p.squish > 0.3 || offended || refusing ? 1 : 0;
      // judge stare: one ear rotates 40° back at 60% of the hold; earFlick micro: one ear 25° back and return
      const back = (stare && t > 1.2 && i === 1 ? 0.7 : 0) + (i === 1 ? earFlickK * 0.45 : 0);
      ears[i].rotation.z = approach(ears[i].rotation.z, -s * (0.25 - 0.2 * perk + 0.9 * flat), 10, dt);
      ears[i].rotation.x = approach(ears[i].rotation.x, perk * -0.3 + flat * 0.5 + back, 14, dt);
    }

    // head: glance + tilts
    let headYaw = 0;
    let headPitch = 0;
    let headRoll = 0;
    if (p.glance) {
      headYaw = p.glance.x * 0.45;
      headPitch = -p.glance.y * 0.3;
    }
    if (anim === 'think') {
      headRoll = 0.25;
      headPitch = -0.25;
    }
    if (anim === 'listen') headRoll = -0.3;
    if (anim === 'dizzy') {
      headRoll = Math.sin(time * 6) * 0.35;
      headYaw = Math.cos(time * 4) * 0.3;
    }
    if (anim === 'dance') {
      headRoll = Math.sin(time * 8) * 0.3;
      headPitch = Math.abs(Math.sin(time * 8)) * -0.2;
    }
    if (anim === 'tailchase') headYaw = -1.1;
    if (p.pet > 0.05) {
      headPitch += -0.2 * p.pet;
      headRoll += (p.glance?.x ?? 0) * 0.1 * p.pet; // leans toward the hand
    }
    // glance micro: eyes first, then the head follows harder for 0.4 s
    if (glanceK > 0 && p.glance) headYaw += p.glance.x * 0.35 * glanceK;
    // groom: head dips in licks, then the freeze + glance at the user
    if (groom) {
      if (groomC >= 0.4 && groomC < 1.6) headPitch += 0.35 + 0.15 * Math.sin(time * 12);
      else if (groomC < 2.2) headRoll += 0.3;
      if (groomC >= 2.2) {
        const g = glanceAtUser(groomC, 2.2, 1.0);
        headYaw = lerp(headYaw, -yaw, g); // face the camera
        headPitch = lerp(headPitch, -0.05, g);
      }
    }
    // stare: face the camera, slow blink or judge
    if (stare) {
      headYaw = lerp(headYaw, -yaw * 0.9, 0.8);
      headPitch = 0;
    }
    // stretch yawn / knead / loaf head
    if (yawnK > 0) headPitch += -0.3 * yawnK;
    if (loafK > 0) headPitch += 0.1 * loafK;
    // offended: head turned away, glance back over the shoulder at 1.0 s
    if (offended) {
      headPitch += 0.15;
      if (t > 1.0) headYaw += -0.9 * glanceAtUser(t, 1.0, 0.5) * (yaw >= 0 ? 1 : -1);
    }
    // shrug: shake the head after the pause
    if (shrug && t > 0.5 && t < 0.9) headRoll += Math.sin((t - 0.5) * 40) * 0.25 * (1 - (t - 0.5) / 0.4);
    // chomp: nose down to the treat, three dips; refusePush: looks away from the food
    if (chomp) headPitch += 0.35 + 0.3 * chompK;
    if (refusing) {
      headYaw += -0.5;
      headPitch += t <= 1.2 ? 0.15 : -0.1;
    }
    head.rotation.y = approach(head.rotation.y, headYaw, 10, dt);
    head.rotation.x = approach(head.rotation.x, headPitch + 0.5 * sleepK, 10, dt);
    head.rotation.z = approach(head.rotation.z, headRoll, 10, dt);

    // eyes
    let eyeState: EyeState = 'open';
    if (anim === 'sleep' || anim === 'faint' || comaK > 0.5) eyeState = 'closed';
    else if (anim === 'happy' || p.pet > 0.3 || anim === 'dance' || anim === 'breathe' || (chomp && t > 1.2)) eyeState = 'happy';
    else if (refusing) eyeState = 'squint';
    else if (anim === 'drag' || anim === 'fall' || anim === 'listen') eyeState = 'wide';
    else if (anim === 'dizzy') eyeState = 'dizzy';
    else if (p.squish > 0.25 || yawnK > 0.3 || offended) eyeState = 'squint';
    else if (loafK > 0.5 || knead) eyeState = 'half';
    // stare: no blinking for the whole hold; slow blink = a long lid override in the first 1.5 s
    eyes.blinkEnabled = !stare;
    if (stare && t < 1.5) {
      const k = t < 0.6 ? 1 - smooth(t / 0.6) : t < 0.9 ? 0 : smooth((t - 0.9) / 0.6);
      eyes.lidOverride = Math.max(0.08, k);
    } else eyes.lidOverride = -1;
    // napping through a sleepy stretch or roll-over (touch.ts): it never opens its eyes
    if (p.asleep) eyeState = 'closed';
    eyes.update(dt, stare ? { x: 0, y: 0 } : p.glance, eyeState, time);
    mouth.scale.y = anim === 'happy' || p.pet > 0.3 ? 1.6 : anim === 'fall' ? 1.8 : yawnK > 0 ? 0.6 + 1.6 * yawnK : chompK > 0 ? 0.6 + 1.8 * chompK : 0.6;
    mouth.scale.x = anim === 'fall' ? 0.6 : 1;

    // whole-body motion
    let targetY = 0;
    let squashK = 0; // positive = stretched tall, negative = squashed
    if (moving) targetY = Math.abs(Math.sin(p.gait)) * (anim === 'run' ? 0.06 : 0.03);
    if (anim === 'happy') targetY = Math.abs(Math.sin(t * 9)) * 0.18;
    if (anim === 'dance') targetY = Math.abs(Math.sin(time * 8)) * 0.1;
    // hop (pounce): crouch 0.15 s, leap with stretch, land with squash
    if (hop) {
      if (hopC < 0.15) squashK = -0.12 * (hopC / 0.15);
      else if (hopC < 0.6) {
        const k = (hopC - 0.15) / 0.45;
        targetY = Math.sin(k * Math.PI) * 0.16;
        squashK = 0.14 * (1 - k);
      } else if (hopC < 0.8) squashK = -0.18 * bump((hopC - 0.6) / 0.2);
    }
    // shrug (throw landing): squash, pause, then sit
    if (shrug && t < 0.25) squashK = -0.2 * bump(t / 0.25);
    bob = approach(bob, targetY, hop ? 30 : 20, dt);
    hopSquash = approach(hopSquash, squashK, 25, dt);
    root.position.y = bob;

    // facing: 3/4 view toward the walking direction; dragging hangs; tailchase spins; offended turns its back
    let yawTarget = p.facing === 1 ? 1.05 : -1.05;
    if (!moving && anim !== 'tailchase' && anim !== 'spin') yawTarget *= 0.3;
    if (stare) yawTarget = 0;
    if (backTurn > 0) yawTarget = lerp(yawTarget, Math.PI * (p.facing === 1 ? 1 : -1), backTurn);
    if (anim === 'spin') yawTarget = yaw + dt * 11;
    if (anim === 'tailchase') yawTarget = yaw + dt * 7;
    yaw = anim === 'spin' || anim === 'tailchase' ? yawTarget : approach(yaw, yawTarget, 7, dt);
    root.rotation.y = yaw;

    // dance sway, dizzy sway, drag/fall tilt, faint
    let roll = 0;
    let pitch = 0;
    if (anim === 'dance') roll = Math.sin(time * 8) * 0.18;
    if (anim === 'dizzy') roll = Math.sin(time * 5) * 0.12;
    if (anim === 'drag') {
      roll = Math.sin(time * 2.5) * 0.08;
      pitch = -0.25;
    }
    if (anim === 'fall') pitch = Math.sin(time * 4) * 0.2;
    if (stretchK > 0) pitch = lerp(pitch, 0.2, stretchK); // rear up
    const faintTarget = anim === 'faint' ? (t < 0.5 ? 0 : Math.PI / 2) : 0;
    faintRoll = approach(faintRoll, faintTarget, 6, dt);
    root.rotation.z = roll + faintRoll;
    root.rotation.x = pitch;
    if (anim === 'faint' && t < 0.5) root.position.y = Math.sin(t * Math.PI * 2) * 0.12 + 0.02;
    if (faintRoll > 0.3) root.position.y = 0.12 * (faintRoll / (Math.PI / 2));
    applyComa(root, comaK, 1.05);

    // squish: volume-preserving squash under the pointer (max depth 0.85) with a little lean away from it,
    // combined with the hop squash & stretch
    const sq = p.squish;
    const sqs = squishScale(sq, 0.85);
    const sy = sqs.sy * (1 + hopSquash);
    const sx = sqs.sxz / Math.sqrt(1 + hopSquash);
    root.scale.set(sx, sy, sx);
    if (p.squishPoint && sq > 0.01) {
      root.rotation.z += -p.squishPoint.x * 0.25 * sq;
      root.rotation.x += p.squishPoint.y * 0.15 * sq;
    }
  }

  bakeRest(root, new Map<THREE.Object3D, number>([[tail, PART.tail], ...ears.map((e) => [e, PART.ear] as [THREE.Object3D, number]), [head, PART.head], ...legs.map((l) => [l, PART.leg] as [THREE.Object3D, number])]));

  return {
    root,
    eyeState: () => eyes.state,
    height: 1.05,
    colors: COLORS.map((c) => ({ id: c.id, name: c.name })),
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

export const catRig: RigDefinition = {
  id: 'cat',
  name: 'Mochi the cat',
  species: 'cat',
  personality: 'aloof but secretly affectionate, judges your tabs, loves boxes',
  defaultColor: 'orange',
  create: createCat,
};
