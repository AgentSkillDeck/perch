import type { PetPalette } from '../../../shared/pet-palette.js';
import * as THREE from 'three';
import type { PetPose, PetRig, RigDefinition } from './types.js';
import type { EyeState } from './rig-utils.js';
import {
  aliasAnim,
  anticipate,
  applyComa,
  approach,
  bump,
  chompDip,
  disposeGroup,
  Eyes,
  glanceAtUser,
  glossy,
  lerp,
  mat,
  MicroTwitch,
  overshoot,
  phase,
  smooth,
  sphere,
  squishScale,
  torus,
} from './rig-utils.js';

const COLORS = [
  { id: 'green', name: 'Mint green', body: 0x5fd3a0, core: 0x2f9a6c },
  { id: 'blue', name: 'Blueberry', body: 0x5fa8f0, core: 0x2f62b8 },
  { id: 'pink', name: 'Strawberry', body: 0xf58ac2, core: 0xc04f8f },
  { id: 'purple', name: 'Grape', body: 0xa98cf0, core: 0x6c4fc0 },
  { id: 'lava', name: 'Lava', body: 0xf0783c, core: 0xb83a1f },
];

const OWN_FOOD_ANIMS = ['chomp', 'coma', 'absorb'] as const;
/** food tint fades out over this many seconds */
const TINT_FADE_S = 10;

export function createSlime(): PetRig {
  const root = new THREE.Group();
  const bodyM = glossy(COLORS[0].body, { transparent: true, opacity: 0.92, roughness: 0.18 });
  const coreM = mat(COLORS[0].core, { roughness: 0.6 });
  const darkM = mat(0x1e2a26);

  const jelly = new THREE.Group();
  // everything that is "the one slime" lives in mainBody so the split anim can swap it for two halves
  const mainBody = new THREE.Group();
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
    mainBody.add(cheek);
  }
  // tiny drip blobs on top for charm
  const drip = sphere(0.09, bodyM, 1, 1.2, 1, 10);
  drip.position.set(0.12, 0.86, 0.02);
  mainBody.add(body, core, highlight, eyes.group, mouth, drip);
  jelly.add(mainBody);

  // bubble burp: a translucent sphere that rises through the body (puff anim)
  const bubbleM = glossy(0xffffff, { transparent: true, opacity: 0.45, roughness: 0.1, depthWrite: false });
  const bubble = sphere(0.1, bubbleM, 1, 1, 1, 14);
  bubble.visible = false;
  jelly.add(bubble);

  // split: two half-size blobs with tiny eyes, hidden until the split anim
  const halves: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const g = new THREE.Group();
    const blob = sphere(0.3, bodyM, 1, 0.84, 1, 20);
    blob.position.y = 0.25;
    for (const e of [-1, 1]) {
      const dot = sphere(0.035, darkM, 1, 1, 0.6, 8);
      dot.position.set(e * 0.09, 0.3, 0.27);
      g.add(dot);
    }
    g.add(blob);
    g.visible = false;
    g.userData.side = s;
    jelly.add(g);
    halves.push(g);
  }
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
  let meltK = 0;
  // one-shot bookkeeping for the choreographed anims
  let lastAnim = '';
  let reachSnapped = false;
  let shrugKicked = false;
  let puffCycle = -1;
  let splitCycle = -1;
  let jiggleArmed = false;
  let absorbKicked = false;
  let comaK = 0; // feeding: on its back, very full
  // feeding tint: the body lerps toward a food colour that fades out over TINT_FADE_S
  const baseColor = new THREE.Color(COLORS[0].body);
  const baseCore = new THREE.Color(COLORS[0].core);
  let tint: THREE.Color | null = null;
  let tintAge = 0;
  const tw = new MicroTwitch();

  function setColor(id: string) {
    const c = COLORS.find((x) => x.id === id) ?? COLORS[0];
    baseColor.setHex(c.body);
    baseCore.setHex(c.core);
    bodyM.color.setHex(c.body);
    coreM.color.setHex(c.core);
  }

  /** A custom colour (src/shared/pet-palette.ts derivePalette). The only colour code added for custom colours. */
  function applyPalette(p: PetPalette) {
    baseColor.set(p.base);
    baseCore.set(p.dark);
    if (!tint) {
      bodyM.color.copy(baseColor);
      coreM.color.copy(baseCore);
    }
    eyes.setColors(p.eye);
  }

  function setTint(hex: string | null) {
    if (!hex) {
      tint = null;
      bodyM.color.copy(baseColor);
      coreM.color.copy(baseCore);
      return;
    }
    tint = new THREE.Color(hex);
    tintAge = 0;
  }

  function update(p: PetPose, dt: number) {
    const anim = aliasAnim(p.anim, OWN_FOOD_ANIMS);
    const time = p.time * p.tempo;
    const t = p.t * p.tempo;

    // ---- micro-idle layer ----
    tw.fire(p.micro, time);
    if (p.micro.includes('blink')) eyes.blink();
    if (tw.playing('jiggle', 0.3)) {
      if (!jiggleArmed) {
        jiggleArmed = true;
        wobbleV += 0.6; // ≈ 0.04 scale impulse on the jelly spring
      }
    } else jiggleArmed = false;
    const glanceK = tw.k('glance', 0.4);

    if (anim !== lastAnim) {
      lastAnim = anim;
      reachSnapped = false;
      shrugKicked = false;
      absorbKicked = false;
      puffCycle = -1;
      splitCycle = -1;
    }
    // feeding: absorb = a jelly bulge as the food goes in; chomp = three nods; coma = on its back
    const absorbing = anim === 'absorb';
    const chompK = anim === 'chomp' ? chompDip(t) : 0;
    comaK = approach(comaK, anim === 'coma' ? 1 : 0, 5, dt);
    if (tint) {
      tintAge += dt;
      const k = Math.max(0, 1 - tintAge / TINT_FADE_S);
      bodyM.color.copy(baseColor).lerp(tint, 0.7 * k);
      coreM.color.copy(baseCore).lerp(tint, 0.5 * k);
      if (k <= 0) tint = null;
    }

    const moving = anim === 'walk' || anim === 'run';
    const hopFreq = anim === 'run' ? 7 : 4.2;

    // per-frame overrides the choreographed anims can set
    let exX = 1; // extra non-uniform x scale (reach, bulge)
    let exZ = 1;
    let jellyX = 0; // one-sided lean of the jelly within root (never root.position.x)
    let bodyScaleX = 1; // main body sphere pinch (split)
    let leanExtra = 0;
    let jellyYawTarget = 0;
    let faceUser = 0;
    let eyesVisible = true;
    let eyeOverride: EyeState | null = null;
    let mouthOverride: { x: number; y: number } | null = null;
    let dripBulge = 0;
    let showMain = true;
    bubble.visible = false;

    // squash & stretch hop while moving / happy / dance
    let sy = 1;
    let sxz = 1;
    let y = 0;
    if (moving || anim === 'happy' || anim === 'dance') {
      const f = anim === 'happy' ? 6 : anim === 'dance' ? 5 : hopFreq;
      // moving: one bounce per stride (distance-driven, so no sliding); happy/dance stay time-based
      const ph = moving ? p.gait % (Math.PI * 2) : (time * f) % (Math.PI * 2);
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
    } else if (anim === 'hop') {
      // mega bounce: max canvas-safe height, 45% squash on contact, stretched in the air (volume preserving)
      const u = ((time * 4.5) / (Math.PI * 2)) % 1;
      if (u < 0.7) {
        const a = Math.sin((u / 0.7) * Math.PI);
        y = a * 0.17; // canvas-safe max rise
        sy = 1 + 0.22 * a;
      } else {
        const c = Math.sin(((u - 0.7) / 0.3) * Math.PI);
        sy = 1 - 0.45 * c;
      }
      sxz = 1 / Math.sqrt(sy);
    } else if (anim === 'melt') {
      // puddle: flat and wide over 0.4 s, eyes peek from the top (see eye compensation below)
      const k = smooth(t / 0.4);
      sy = lerp(1, 0.25, k);
      sxz = lerp(1, 1.5, k); // 1.6 in the recipe; 1.5 keeps the puddle inside the canvas
    } else if (anim === 'stretch') {
      // reform tall with a slow sway
      const k = smooth(t / 0.5);
      sy = lerp(1, 1.3, k);
      sxz = lerp(1, 0.88, k);
      leanExtra = Math.sin(time * 1.5) * 0.08 * k;
      eyeOverride = 'happy';
    } else if (anim === 'shrug') {
      // splat flat, pause, reform with wobbles; eyes reappear last
      if (t < 0.5) {
        sy = 0.5;
        sxz = 1 / Math.sqrt(0.5);
      } else {
        const k = overshoot((t - 0.5) / 0.5, 0.12);
        sy = lerp(0.5, 1, k);
        sxz = 1 / Math.sqrt(Math.max(0.3, sy));
        if (!shrugKicked) {
          shrugKicked = true;
          wobbleV += 2.5;
        }
      }
      eyesVisible = t >= 0.9;
      faceUser = glanceAtUser(t, 1.0, 0.5);
    } else if (anim === 'offended') {
      // dented top, slow protest wobble, then it turns its back
      sy = 0.9 + Math.sin(time * 3) * 0.03;
      sxz = 1 / Math.sqrt(sy);
      leanExtra = Math.sin(time * 3) * 0.06;
      eyeOverride = 'squint';
      mouthOverride = { x: 0.8, y: -0.5 }; // frown
      jellyYawTarget = Math.PI * smooth((t - 1) / 0.5);
    } else if (anim === 'reach') {
      // stretch toward the cursor on one side (max 1.35x, canvas-safe), touch at ~0.8 s, snap back with wobbles
      const dir = p.glance ?? { x: p.facing, y: 0 };
      const ry0 = Math.max(0, dir.y);
      const len = Math.hypot(dir.x, ry0) || 1;
      const rx = dir.x / len;
      const ry = ry0 / len;
      const a = anticipate(t, 0, 0.2, 0.6);
      exX = 1 + 0.35 * a * Math.abs(rx);
      sy = 1 + 0.35 * a * ry;
      exZ = 1 / Math.sqrt(Math.max(0.3, exX * sy));
      jellyX = 0.08 * Math.max(0, a) * rx;
      leanExtra = -0.25 * Math.max(0, a) * rx;
      if (t >= 0.8 && !reachSnapped) {
        reachSnapped = true;
        wobbleV += 2.0;
      }
      if (t >= 0.7 && t < 1.2) eyeOverride = 'happy';
    } else if (anim === 'puff') {
      // bubble burp, every 2.5 s: a bubble rises 1.5 s, the top bulges, pop → wobble
      const c = t % 2.5;
      const cyc = Math.floor(t / 2.5);
      if (c < 1.5) {
        const k = c / 1.5;
        bubble.visible = true;
        bubble.position.set(Math.sin(k * 6) * 0.05, lerp(0.12, 0.78, k), 0.05);
        const bs = lerp(0.5, 1.1, k);
        bubble.scale.set(bs, bs, bs);
      }
      const bul = bump(phase(c, 1.1, 0.5));
      sy += 0.14 * bul;
      sxz -= 0.05 * bul;
      dripBulge = bul;
      if (bul > 0.2) mouthOverride = { x: 0.8, y: 1.2 + bul };
      if (c >= 1.5 && puffCycle !== cyc) {
        puffCycle = cyc;
        wobbleV += 1.6;
      }
    } else if (absorbing) {
      // the food slides in: a bulge travels up the body, a wobble kick as it settles, then a grin
      const bul = bump(phase(t, 0.05, 0.6));
      sy = 1 + 0.2 * bul;
      sxz = 1 + 0.08 * bul;
      dripBulge = bul;
      if (t >= 0.5 && !absorbKicked) {
        absorbKicked = true;
        wobbleV += 1.8;
      }
      eyeOverride = t < 0.5 ? 'wide' : 'happy';
      mouthOverride = t < 0.5 ? { x: 0.9, y: 1.4 } : { x: 1.6, y: 1.2 };
    } else if (chompK > 0 || anim === 'chomp') {
      // no mouth to chomp with: three quick nods and squashes
      sy = 1 - 0.12 * chompK;
      sxz = 1 / Math.sqrt(sy);
      mouthOverride = { x: 1, y: 0.5 + 1.2 * chompK };
      if (t > 1.2) eyeOverride = 'happy';
    } else if (comaK > 0.01 && anim === 'coma') {
      sy = 1.1 + 0.05 * comaK; // rounder, belly up
      sxz = 1.05;
      eyeOverride = 'closed';
    } else if (anim === 'split') {
      // pinch 1 s → two halves wobble apart, look at each other → slide together → merge with a jiggle (4 s loop)
      const c = t % 4;
      const cyc = Math.floor(t / 4);
      if (c < 1) {
        const k = smooth(c);
        bodyScaleX = lerp(1, 0.6, k);
        sy += 0.08 * k;
      } else if (c < 3) {
        showMain = false;
        const sep = c < 2.2 ? 0.25 * overshoot((c - 1) / 0.8, 0.12) : 0.25 * (1 - smooth((c - 2.2) / 0.8));
        const look = Math.min(1, (c - 1) / 0.3);
        const settle = Math.exp(-(c - 1) * 2.5);
        for (const h of halves) {
          const s = h.userData.side as number;
          h.position.x = s * sep;
          h.rotation.y = -s * 0.7 * look;
          const wy = 1 + 0.1 * Math.sin(time * 14 + s) * settle;
          h.scale.set(1 / Math.sqrt(wy), wy, 1 / Math.sqrt(wy));
          h.rotation.z = -s * 0.15 * (sep / 0.25);
        }
      } else if (splitCycle !== cyc) {
        splitCycle = cyc;
        wobbleV += 1.8;
      }
    }
    // idle breathing
    const breath = Math.sin(time * (anim === 'sleep' ? 1.4 : 2.2)) * (anim === 'sleep' ? 0.03 : 0.035);
    sy += breath;
    sxz -= breath * 0.5;

    // jelly spring: squish input drives it, release boings back
    const sq = p.squish;
    if (prevSquish > 0.15 && sq < 0.05) wobbleV += prevSquish * 3; // release impulse (Pet3D adds the main overshoot)
    prevSquish = sq;
    const k = 60;
    const damp = 5;
    wobbleV += (-k * wobble - damp * wobbleV) * dt;
    wobble += wobbleV * dt;
    const ss = squishScale(sq, 1.0); // deepest squash of all pets, volume preserving
    sy = sy * ss.sy + wobble * 0.5;
    sxz = sxz * ss.sxz - wobble * 0.3;
    if (p.squishPoint && sq > 0.01) {
      // bulge out around the press point
      const b = 1 + 0.06 * sq;
      exX *= b;
      exZ *= b;
    }

    const syJ = Math.max(0.2, sy);
    jelly.scale.set(sxz * exX, syJ, sxz * exZ);
    jelly.position.x = jellyX;
    body.scale.x = approach(body.scale.x, bodyScaleX, 14, dt);
    core.scale.x = body.scale.x;
    drip.scale.y = 1.2 + 0.6 * dripBulge;
    mainBody.visible = showMain;
    for (const h of halves) h.visible = !showMain;
    hopY = approach(hopY, y, 25, dt); // the canvas follows the lift (pets/stage.ts), so no cap
    root.position.y = hopY;

    // melted: keep the eyes round and peeking from the top of the puddle
    meltK = approach(meltK, anim === 'melt' ? 1 : 0, 10, dt);
    const topWorld = 0.84 * syJ - 0.07;
    eyes.group.scale.set(lerp(1, 1.4 / (sxz * exX), meltK), lerp(1, 1 / syJ, meltK), 1);
    eyes.group.position.y = lerp(0, (topWorld - 0.46) / syJ, meltK);
    eyes.group.visible = eyesVisible;

    // lean / glance
    let lean = leanExtra;
    let tilt = 0;
    if (moving) lean = (anim === 'run' ? 0.3 : 0.15) * p.facing;
    if (anim === 'dance') lean = Math.sin(time * 5) * 0.25;
    if (anim === 'dizzy') lean = Math.sin(time * 5) * 0.2;
    if (anim === 'chomp') tilt += 0.35 * chompK; // nods at the treat
    if (anim === 'think') lean = 0.2;
    if (anim === 'listen') lean = -0.2;
    if (p.glance) tilt = -p.glance.y * 0.15 * (1 + glanceK);
    if (p.squishPoint && sq > 0.01) {
      lean += -p.squishPoint.x * 0.3 * sq;
      tilt += p.squishPoint.y * 0.2 * sq;
    }
    const faintTarget = anim === 'faint' ? (t < 0.5 ? 0 : Math.PI / 2) : 0;
    faintRoll = approach(faintRoll, faintTarget, 6, dt);
    jelly.rotation.z = approach(jelly.rotation.z, lean, 8, dt) + faintRoll;
    jelly.rotation.x = approach(jelly.rotation.x, tilt, 8, dt);
    jelly.rotation.y = approach(jelly.rotation.y, jellyYawTarget, 6, dt);

    let yawTarget = p.facing === 1 ? 0.55 : -0.55;
    if (!moving) yawTarget *= 0.4;
    if (p.glance) yawTarget += p.glance.x * 0.35 * (1 + 1.5 * glanceK); // glance micro: head follows the eyes
    if (faceUser > 0) yawTarget = lerp(yawTarget, 0, faceUser);
    if (anim === 'spin') yawTarget = yaw + dt * 11;
    if (anim === 'tailchase') yawTarget = yaw + dt * 6;
    yaw = anim === 'spin' || anim === 'tailchase' ? yawTarget : approach(yaw, yawTarget, 6, dt);
    root.rotation.y = yaw;
    root.rotation.z = 0;
    root.position.y = hopY;
    applyComa(root, comaK, 0.95);

    let eyeState: EyeState = 'open';
    if (anim === 'sleep' || anim === 'faint') eyeState = 'closed';
    else if (anim === 'happy' || p.pet > 0.3 || anim === 'dance' || anim === 'breathe') eyeState = 'happy';
    else if (anim === 'drag' || anim === 'fall' || anim === 'listen') eyeState = 'wide';
    else if (anim === 'dizzy') eyeState = 'dizzy';
    else if (sq > 0.25) eyeState = 'squint';
    if (eyeOverride) eyeState = eyeOverride;
    // napping through a sleepy stretch or roll-over (touch.ts): it never opens its eyes
    if (p.asleep) eyeState = 'closed';
    eyes.update(dt, faceUser > 0 ? { x: 0, y: 0.1 } : p.glance, eyeState, time);
    const grin = anim === 'happy' || p.pet > 0.3 || anim === 'dance';
    if (mouthOverride) mouth.scale.set(mouthOverride.x, mouthOverride.y, 1);
    else mouth.scale.set(grin ? 1.6 : anim === 'fall' ? 0.7 : 1, grin ? 1.2 : anim === 'fall' ? 1.4 : 0.5, 1);
    (highlight.material as THREE.MeshStandardMaterial).opacity = anim === 'sleep' ? 0.4 : 0.8;
  }

  return {
    root,
    eyeState: () => eyes.state,
    height: 0.95,
    colors: COLORS.map((c) => ({ id: c.id, name: c.name })),
    setColor,
    applyPalette,
    setTint,
    update,
    mouth: mouthAnchor,
    head: mainBody,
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
