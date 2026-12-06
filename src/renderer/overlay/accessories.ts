/**
 * The wardrobe's procedural accessories (src/shared/wardrobe.ts): a few primitives each, no textures, no assets.
 *
 * Each mesh is modelled for the reference head (the cat's skull, radius ~0.27) around its slot's origin:
 * - head: the top of the skull (y = 0), the item sits on it;
 * - face: between the eyes on their front surface (eye centres at x = ±0.11);
 * - neck: the centre of a collar ring of radius ~0.19 lying in the XZ plane, front at +z.
 * src/shared/wardrobe-fit.ts moves and scales it onto each species. Materials and geometry are created fresh for every
 * dress, so disposing one pet never frees another pet's accessory.
 */
import * as THREE from 'three';
import { accessoryFit } from '../../shared/wardrobe-fit.js';
import { WEAR_SLOTS, type Wear } from '../../shared/wardrobe.js';
import type { PetRig } from './pets/types.js';
import { box, cone, cylinder, disposeGroup, glossy, mat, sphere, torus } from './pets/rig-utils.js';

const WEAR_GROUP = 'perch-wear';

function dome(r: number, material: THREE.Material): THREE.Mesh {
  return new THREE.Mesh(new THREE.SphereGeometry(r, 22, 10, 0, Math.PI * 2, 0, Math.PI / 2), material);
}

function ring(r: number, tube: number, material: THREE.Material): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.TorusGeometry(r, tube, 10, 28), material);
  m.rotation.x = Math.PI / 2;
  return m;
}

function heart(size: number, material: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  for (const s of [-1, 1]) {
    const lobe = sphere(size * 0.5, material, 1, 1, 0.6, 12);
    lobe.position.set(s * size * 0.36, size * 0.15, 0);
    g.add(lobe);
  }
  const tip = cone(size * 0.62, size * 0.9, material, 12);
  tip.rotation.z = Math.PI;
  tip.scale.z = 0.6;
  tip.position.y = -size * 0.38;
  g.add(tip);
  return g;
}

function bowShape(w: number, colour: THREE.Material, knotM: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  for (const s of [-1, 1]) {
    const loop = cone(w * 0.42, w * 0.62, colour, 10);
    loop.rotation.z = s * (Math.PI / 2);
    loop.scale.set(1, 1, 0.55);
    loop.position.x = s * w * 0.3;
    g.add(loop);
  }
  const knot = sphere(w * 0.16, knotM, 1, 1, 0.8, 12);
  g.add(knot);
  return g;
}

type Builder = () => THREE.Group;

const BUILDERS: Record<string, Builder> = {
  'party-hat': () => {
    const g = new THREE.Group();
    const c = cone(0.1, 0.26, mat(0x6fc3f7), 18);
    c.position.y = 0.11;
    const band = torus(0.088, 0.016, mat(0xffd54f));
    band.rotation.x = Math.PI / 2;
    band.position.y = 0.0;
    const stripe = torus(0.055, 0.012, mat(0xff8fb1));
    stripe.rotation.x = Math.PI / 2;
    stripe.position.y = 0.1;
    const pom = sphere(0.035, mat(0xff8fb1), 1, 1, 1, 12);
    pom.position.y = 0.245;
    g.add(c, band, stripe, pom);
    g.rotation.z = -0.18;
    return g;
  },
  bandana: () => {
    const g = new THREE.Group();
    const red = mat(0xd9443f);
    g.add(ring(0.19, 0.022, red));
    const tri = cone(0.12, 0.17, red, 3);
    tri.rotation.set(-0.2, 0, Math.PI); // point down
    tri.scale.set(1.2, 1, 0.25);
    tri.position.set(0, -0.07, 0.17);
    const dots = mat(0xffffff);
    for (const [x, y] of [[-0.04, -0.035], [0.04, -0.035], [0, -0.085]] as const) {
      const d = sphere(0.012, dots, 1, 1, 0.4, 8);
      d.position.set(x, y, 0.2);
      g.add(d);
    }
    g.add(tri);
    return g;
  },
  sunglasses: () => {
    const g = new THREE.Group();
    const lensM = glossy(0x1c1d22, { roughness: 0.1 });
    const frameM = mat(0x111111);
    for (const s of [-1, 1]) {
      const lens = cylinder(0.078, 0.078, 0.02, lensM, 20);
      lens.rotation.x = Math.PI / 2;
      lens.scale.set(1.15, 1, 0.9);
      lens.position.set(s * 0.11, 0, 0.035);
      g.add(lens);
      const arm = box(0.012, 0.012, 0.2, frameM);
      arm.position.set(s * 0.19, 0.01, -0.09);
      g.add(arm);
    }
    const bridge = box(0.07, 0.016, 0.016, frameM);
    bridge.position.set(0, 0.02, 0.035);
    g.add(bridge);
    return g;
  },
  bow: () => {
    const g = bowShape(0.17, mat(0xff7aa8), mat(0xe0577f));
    g.position.set(0.1, -0.01, 0.02);
    g.rotation.z = -0.35;
    return g;
  },
  beanie: () => {
    const g = new THREE.Group();
    const knit = mat(0x5b8def, { roughness: 0.95 });
    const cap = dome(0.275, knit);
    cap.scale.set(1.04, 0.82, 1.0);
    cap.position.y = -0.125;
    const cuff = torus(0.272, 0.038, mat(0x3f6fd0, { roughness: 0.95 }));
    cuff.rotation.x = Math.PI / 2;
    cuff.position.y = -0.11;
    const pom = sphere(0.055, mat(0xfff4e0, { roughness: 1 }), 1, 1, 1, 12);
    pom.position.y = 0.11;
    g.add(cap, cuff, pom);
    return g;
  },
  scarf: () => {
    const g = new THREE.Group();
    const wool = mat(0xe8574a, { roughness: 0.95 });
    const r = ring(0.19, 0.045, wool);
    r.scale.set(1, 1, 1.2);
    g.add(r);
    const tail = box(0.075, 0.17, 0.035, wool);
    tail.position.set(0.08, -0.1, 0.18);
    tail.rotation.z = 0.15;
    const stripe = box(0.078, 0.02, 0.038, mat(0xfff1e0));
    stripe.position.set(0.087, -0.15, 0.18);
    stripe.rotation.z = 0.15;
    g.add(tail, stripe);
    return g;
  },
  'flower-crown': () => {
    const g = new THREE.Group();
    const vine = torus(0.19, 0.013, mat(0x5aa64b));
    vine.rotation.x = Math.PI / 2;
    vine.position.y = -0.03;
    g.add(vine);
    const petals = [0xff8fb1, 0xffffff, 0xffd54f, 0xb79cff, 0xff8fb1, 0xffffff, 0xffd54f];
    const centreM = mat(0xffb300);
    petals.forEach((c, i) => {
      const a = (i / petals.length) * Math.PI * 2 + 0.2;
      const f = new THREE.Group();
      f.position.set(Math.sin(a) * 0.19, -0.02, Math.cos(a) * 0.19);
      const pm = mat(c);
      for (let k = 0; k < 5; k++) {
        const b = (k / 5) * Math.PI * 2;
        const p = sphere(0.02, pm, 1, 1, 0.6, 8);
        p.position.set(Math.cos(b) * 0.022, Math.sin(b) * 0.022 + 0.01, 0);
        f.add(p);
      }
      const ctr = sphere(0.014, centreM, 1, 1, 1, 8);
      ctr.position.set(0, 0.01, 0.006);
      f.add(ctr);
      f.lookAt(Math.sin(a) * 2, 0.3, Math.cos(a) * 2);
      g.add(f);
    });
    return g;
  },
  'round-specs': () => {
    const g = new THREE.Group();
    const rim = mat(0x8a5a2b, { roughness: 0.5 });
    const glassM = glossy(0xdff3ff, { transparent: true, opacity: 0.25, roughness: 0.05, depthWrite: false });
    for (const s of [-1, 1]) {
      const r = torus(0.062, 0.009, rim);
      r.position.set(s * 0.11, 0, 0.01);
      const lens = cylinder(0.058, 0.058, 0.004, glassM, 18);
      lens.rotation.x = Math.PI / 2;
      lens.position.set(s * 0.11, 0, 0.01);
      const arm = box(0.01, 0.01, 0.2, rim);
      arm.position.set(s * 0.175, 0.01, -0.09);
      g.add(r, lens, arm);
    }
    const bridge = torus(0.024, 0.008, rim, Math.PI);
    bridge.position.set(0, 0.006, 0.012);
    g.add(bridge);
    return g;
  },
  'bell-collar': () => {
    const g = new THREE.Group();
    g.add(ring(0.19, 0.022, mat(0xd2344b)));
    const gold = mat(0xf2c14e, { metalness: 0.2, roughness: 0.35, emissive: 0x3a2a00 });
    const bell = sphere(0.04, gold, 1, 1, 1, 14);
    bell.position.set(0, -0.045, 0.2);
    const slit = box(0.045, 0.006, 0.01, mat(0x5a4010));
    slit.position.set(0, -0.06, 0.238);
    const loop = torus(0.014, 0.005, gold);
    loop.position.set(0, -0.005, 0.2);
    g.add(bell, slit, loop);
    return g;
  },
  'chef-hat': () => {
    const g = new THREE.Group();
    const white = mat(0xfafafa, { roughness: 0.9 });
    const band = cylinder(0.12, 0.125, 0.09, white, 22);
    band.position.y = 0.02;
    g.add(band);
    for (const [x, z, r] of [[0, 0, 0.1], [-0.07, 0.02, 0.075], [0.07, 0.02, 0.075], [0, -0.06, 0.075], [0, 0.07, 0.07]] as const) {
      const puff = sphere(r, white, 1, 0.85, 1, 14);
      puff.position.set(x, 0.12, z);
      g.add(puff);
    }
    g.rotation.z = 0.12;
    return g;
  },
  headphones: () => {
    const g = new THREE.Group();
    const bandM = mat(0x2f3440, { roughness: 0.5 });
    const band = torus(0.3, 0.02, bandM, Math.PI);
    band.position.set(0, -0.2, -0.04);
    g.add(band);
    const cupM = mat(0xff7a59, { roughness: 0.5 });
    const padM = mat(0x2f3440, { roughness: 0.9 });
    for (const s of [-1, 1]) {
      const cup = cylinder(0.085, 0.085, 0.06, cupM, 18);
      cup.rotation.z = Math.PI / 2;
      cup.position.set(s * 0.3, -0.21, -0.04);
      const pad = cylinder(0.07, 0.07, 0.03, padM, 18);
      pad.rotation.z = Math.PI / 2;
      pad.position.set(s * 0.27, -0.21, -0.04);
      g.add(cup, pad);
    }
    return g;
  },
  'tiny-crown': () => {
    const g = new THREE.Group();
    const gold = mat(0xf5c542, { metalness: 0.2, roughness: 0.35, emissive: 0x3a2a00 });
    const base = cylinder(0.09, 0.085, 0.05, gold, 20);
    base.position.y = 0.0;
    g.add(base);
    const gems = [0xe53950, 0x3fa7f5, 0x52c46b];
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const spike = cone(0.025, 0.06, gold, 6);
      spike.position.set(Math.sin(a) * 0.08, 0.05, Math.cos(a) * 0.08);
      const tip = sphere(0.012, gold, 1, 1, 1, 8);
      tip.position.set(Math.sin(a) * 0.08, 0.085, Math.cos(a) * 0.08);
      g.add(spike, tip);
    }
    for (let i = 0; i < 3; i++) {
      const a = (i - 1) * 0.6;
      const gem = sphere(0.014, mat(gems[i], { roughness: 0.2 }), 1, 1, 0.6, 8);
      gem.position.set(Math.sin(a) * 0.09, 0.0, Math.cos(a) * 0.09);
      g.add(gem);
    }
    g.rotation.z = 0.18;
    return g;
  },
  'wizard-hat': () => {
    const g = new THREE.Group();
    const navy = mat(0x3b3f8f, { roughness: 0.8 });
    const brim = cylinder(0.2, 0.2, 0.014, navy, 24);
    brim.position.y = -0.01;
    const lower = cylinder(0.075, 0.12, 0.17, navy, 20);
    lower.position.y = 0.08;
    const upper = cone(0.075, 0.16, navy, 20);
    upper.position.set(0, 0.075, 0);
    const tipG = new THREE.Group();
    tipG.position.y = 0.165;
    tipG.rotation.z = -0.5;
    tipG.add(upper);
    const star = mat(0xffd54f, { emissive: 0x6b5200 });
    for (const [x, y, z, r] of [[0.03, 0.06, 0.11, 0.02], [-0.05, 0.11, 0.085, 0.014]] as const) {
      const st = sphere(r, star, 1, 1, 0.4, 6);
      st.position.set(x, y, z);
      g.add(st);
    }
    g.add(brim, lower, tipG);
    g.rotation.z = 0.1;
    return g;
  },
  'heart-pin': () => {
    const g = new THREE.Group();
    g.add(ring(0.19, 0.012, mat(0xff9ab8)));
    const h = heart(0.085, glossy(0xe63e62));
    h.position.set(0, -0.05, 0.21);
    h.rotation.x = -0.25;
    g.add(h);
    return g;
  },
  'golden-bow': () => {
    const gold = mat(0xf2c14e, { metalness: 0.2, roughness: 0.35, emissive: 0x3a2a00 });
    const g = bowShape(0.27, gold, mat(0xffe08a, { metalness: 0.2, roughness: 0.35, emissive: 0x3a2a00 }));
    g.position.set(0, 0.03, 0.02);
    g.rotation.z = 0.08;
    return g;
  },
  'kofi-cup-hat': () => {
    const g = new THREE.Group();
    const cupM = mat(0xfdfaf3, { roughness: 0.4 });
    const cup = cylinder(0.1, 0.075, 0.12, cupM, 22);
    cup.position.y = 0.055;
    const coffee = cylinder(0.092, 0.092, 0.01, mat(0x6b3f22, { roughness: 0.3 }), 22);
    coffee.position.y = 0.11;
    const sleeve = cylinder(0.094, 0.085, 0.045, mat(0x29abe0), 22);
    sleeve.position.y = 0.05;
    const handle = torus(0.035, 0.011, cupM);
    handle.position.set(0.1, 0.06, 0);
    const h = heart(0.035, mat(0xff5e6c));
    h.position.set(0, 0.052, 0.094);
    g.add(cup, coffee, sleeve, handle, h);
    g.scale.setScalar(1.3);
    g.rotation.z = -0.12;
    return g;
  },
  // ---------- v0.1.2: the album's new finds ----------
  'bucket-hat': () => {
    const g = new THREE.Group();
    const canvas = mat(0xe9c46a, { roughness: 0.95 });
    const crown = dome(0.16, canvas);
    crown.scale.set(1, 0.75, 1);
    crown.position.y = 0.0;
    const brim = cylinder(0.17, 0.25, 0.04, canvas, 26);
    brim.position.y = -0.005;
    const band = cylinder(0.162, 0.165, 0.03, mat(0x2a9d8f, { roughness: 0.9 }), 26);
    band.position.y = 0.025;
    g.add(crown, brim, band);
    g.rotation.z = 0.08;
    return g;
  },
  'gum-leaf': () => {
    const g = new THREE.Group();
    const leafA = sphere(0.075, mat(0x7fa38a, { roughness: 0.8 }), 0.45, 1, 0.12, 12);
    leafA.position.set(-0.035, 0.06, 0);
    leafA.rotation.z = 0.55;
    const leafB = sphere(0.07, mat(0x9bbfa4, { roughness: 0.8 }), 0.45, 1, 0.12, 12);
    leafB.position.set(0.04, 0.055, 0.005);
    leafB.rotation.z = -0.6;
    const nut = sphere(0.03, mat(0xb07b4f, { roughness: 0.7 }), 1, 1.1, 1, 12);
    nut.position.set(0, 0.0, 0.02);
    const cap = cylinder(0.018, 0.026, 0.012, mat(0x6e4a2f), 10);
    cap.position.set(0, 0.03, 0.02);
    g.add(leafA, leafB, nut, cap);
    g.position.set(0.11, -0.02, 0.03);
    g.rotation.z = -0.35;
    return g;
  },
  'heart-specs': () => {
    const g = new THREE.Group();
    const frame = glossy(0xff6f9c, { roughness: 0.25 });
    const lensM = glossy(0xffd1e0, { transparent: true, opacity: 0.55, roughness: 0.05, depthWrite: false });
    for (const s of [-1, 1]) {
      const h = heart(0.12, frame);
      h.scale.z = 0.25;
      h.position.set(s * 0.11, 0.005, 0.03);
      const lens = heart(0.095, lensM);
      lens.scale.z = 0.2;
      lens.position.set(s * 0.11, 0.01, 0.045);
      const arm = box(0.01, 0.01, 0.2, frame);
      arm.position.set(s * 0.18, 0.01, -0.09);
      g.add(h, lens, arm);
    }
    const bridge = box(0.06, 0.014, 0.014, frame);
    bridge.position.set(0, 0.02, 0.035);
    g.add(bridge);
    return g;
  },
  'bow-tie': () => {
    const g = new THREE.Group();
    g.add(ring(0.19, 0.012, mat(0x2b2d42)));
    const tie = bowShape(0.16, mat(0xc1121f, { roughness: 0.6 }), mat(0x8d0e18, { roughness: 0.6 }));
    tie.position.set(0, -0.03, 0.2);
    g.add(tie);
    return g;
  },
  'pilot-goggles': () => {
    const g = new THREE.Group();
    const brass = mat(0xb8860b, { metalness: 0.4, roughness: 0.35, emissive: 0x2a1c00 });
    const glass = glossy(0x9ad1e8, { transparent: true, opacity: 0.6, roughness: 0.05, depthWrite: false });
    for (const s of [-1, 1]) {
      const rim = cylinder(0.075, 0.08, 0.05, brass, 20);
      rim.rotation.x = Math.PI / 2;
      rim.position.set(s * 0.11, 0, 0.03);
      const lens = cylinder(0.06, 0.06, 0.012, glass, 20);
      lens.rotation.x = Math.PI / 2;
      lens.position.set(s * 0.11, 0, 0.058);
      g.add(rim, lens);
    }
    // the leather strap round the head (mostly hidden behind it)
    const strap = ring(0.27, 0.014, mat(0x6b4226, { roughness: 0.8 }));
    strap.position.set(0, 0.0, -0.23);
    g.add(strap);
    return g;
  },
  'opal-tiara': () => {
    const g = new THREE.Group();
    const silver = mat(0xdfe5ee, { metalness: 0.5, roughness: 0.25, emissive: 0x1a1d22 });
    const band = torus(0.16, 0.012, silver, Math.PI);
    band.rotation.x = Math.PI / 2;
    band.position.set(0, -0.02, 0);
    g.add(band);
    for (const a of [-0.9, -0.45, 0.45, 0.9]) {
      const spike = cone(0.016, 0.06, silver, 6);
      spike.position.set(Math.sin(a) * 0.16, 0.015, Math.cos(a) * 0.16);
      g.add(spike);
    }
    const opal = sphere(0.04, glossy(0x8fe0ee, { roughness: 0.05, iridescence: 1, iridescenceIOR: 1.8, emissive: 0x15303a }), 0.8, 1.1, 0.5, 18);
    opal.position.set(0, 0.04, 0.16);
    const fire = sphere(0.018, mat(0xe7a3f0, { emissive: 0x4a1d52 }), 1, 1, 0.4, 10);
    fire.position.set(-0.008, 0.05, 0.178);
    const setting = cone(0.03, 0.07, silver, 8);
    setting.position.set(0, 0.03, 0.155);
    g.add(setting, opal, fire);
    return g;
  },
  'santa-hat': () => {
    const g = new THREE.Group();
    const red = mat(0xd62828, { roughness: 0.85 });
    const fur = mat(0xfafafa, { roughness: 1 });
    const lower = cylinder(0.08, 0.15, 0.13, red, 22);
    lower.position.y = 0.06;
    const tipG = new THREE.Group();
    tipG.position.set(0, 0.12, 0);
    tipG.rotation.z = -0.95;
    const tip = cone(0.08, 0.17, red, 18);
    tip.position.y = 0.075;
    const pom = sphere(0.04, fur, 1, 1, 1, 12);
    pom.position.y = 0.165;
    tipG.add(tip, pom);
    const cuff = torus(0.15, 0.035, fur);
    cuff.rotation.x = Math.PI / 2;
    cuff.position.y = 0.0;
    g.add(lower, tipG, cuff);
    g.rotation.z = 0.12;
    return g;
  },
  'pumpkin-hat': () => {
    const g = new THREE.Group();
    const orange = mat(0xf28c28, { roughness: 0.7 });
    const rib = mat(0xe57d1a, { roughness: 0.7 });
    const body = sphere(0.13, orange, 1, 0.72, 1, 20);
    body.position.y = 0.075;
    g.add(body);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const lobe = sphere(0.075, rib, 0.7, 1.15, 0.7, 12);
      lobe.position.set(Math.sin(a) * 0.08, 0.075, Math.cos(a) * 0.08);
      g.add(lobe);
    }
    const stem = cylinder(0.016, 0.022, 0.06, mat(0x5b7a2e, { roughness: 0.9 }), 8);
    stem.position.y = 0.18;
    stem.rotation.z = 0.25;
    const leaf = sphere(0.04, mat(0x7fb04a, { roughness: 0.8 }), 1, 0.15, 0.55, 10);
    leaf.position.set(0.045, 0.175, 0.01);
    leaf.rotation.z = -0.4;
    g.add(stem, leaf);
    g.rotation.z = -0.08;
    return g;
  },
  // edition 3
  'acorn-cap': () => {
    const g = new THREE.Group();
    const cupM = mat(0x8a5a2b, { roughness: 0.95 });
    const cup = dome(0.13, cupM);
    cup.scale.y = 0.55;
    const rim = torus(0.128, 0.018, mat(0x6e4320, { roughness: 0.95 }));
    rim.rotation.x = Math.PI / 2;
    // little scales round the cup
    const scaleM = mat(0x7a4d24, { roughness: 1 });
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const bump = sphere(0.022, scaleM, 1, 0.7, 0.6, 8);
      bump.position.set(Math.sin(a) * 0.1, 0.035, Math.cos(a) * 0.1);
      g.add(bump);
    }
    const stalk = cylinder(0.012, 0.016, 0.05, mat(0x5a3818), 8);
    stalk.position.set(0.01, 0.09, 0);
    stalk.rotation.z = -0.35;
    g.add(cup, rim, stalk);
    g.rotation.z = 0.15;
    return g;
  },
  'daisy-chain': () => {
    const g = new THREE.Group();
    g.add(ring(0.19, 0.008, mat(0x5aa64b)));
    const petalM = mat(0xffffff, { roughness: 0.7 });
    const eyeM = mat(0xf2b705);
    for (let i = 0; i < 7; i++) {
      // the front half of the ring, where the daisies show
      const a = -1.35 + (i / 6) * 2.7;
      const f = new THREE.Group();
      f.position.set(Math.sin(a) * 0.19, 0, Math.cos(a) * 0.19);
      for (let k = 0; k < 6; k++) {
        const b = (k / 6) * Math.PI * 2;
        const p = sphere(0.016, petalM, 1.6, 0.7, 0.4, 8);
        p.position.set(Math.cos(b) * 0.02, Math.sin(b) * 0.02, 0);
        p.rotation.z = b;
        f.add(p);
      }
      const eye = sphere(0.011, eyeM, 1, 1, 0.7, 8);
      eye.position.z = 0.006;
      f.add(eye);
      f.lookAt(Math.sin(a) * 2, 0, Math.cos(a) * 2);
      g.add(f);
    }
    return g;
  },
  // rare: five-pointed gold frames with a soft glow and a tiny sparkle on each
  'starry-specs': () => {
    const g = new THREE.Group();
    const gold = mat(0xf5c542, { metalness: 0.45, roughness: 0.3, emissive: 0x4a3600 });
    const lensM = glossy(0xbfe3ff, { transparent: true, opacity: 0.5, roughness: 0.05, iridescence: 1, depthWrite: false });
    const star = (r: number, m: THREE.Material, depth: number) => {
      const shape = new THREE.Shape();
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2 + Math.PI / 2;
        const rr = i % 2 === 0 ? r : r * 0.48;
        if (i === 0) shape.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
        else shape.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      shape.closePath();
      return new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false }), m);
    };
    for (const s of [-1, 1]) {
      const frame = star(0.085, gold, 0.018);
      frame.position.set(s * 0.11, 0.005, 0.02);
      const lens = star(0.06, lensM, 0.008);
      lens.position.set(s * 0.11, 0.005, 0.04);
      const glint = sphere(0.009, mat(0xffffff, { emissive: 0xffffff, emissiveIntensity: 0.8 }), 1, 1, 1, 8);
      glint.position.set(s * 0.11 + 0.025, 0.035, 0.05);
      const arm = box(0.01, 0.01, 0.2, gold);
      arm.position.set(s * 0.18, 0.01, -0.09);
      g.add(frame, lens, glint, arm);
    }
    const bridge = box(0.05, 0.014, 0.014, gold);
    bridge.position.set(0, 0.02, 0.03);
    g.add(bridge);
    return g;
  },
  // keepsake: a soft gold ring floating above the head with one small star (memorial pets, "Make one like my pet")
  halo: () => {
    const g = new THREE.Group();
    const glow = mat(0xf5d56b, { metalness: 0.1, roughness: 0.4, emissive: 0x5a4300 });
    const r = ring(0.13, 0.016, glow);
    r.position.y = 0.13;
    const star = mat(0xffe9a3, { emissive: 0x6b5200 });
    const s1 = sphere(0.022, star, 1, 1, 0.45, 8);
    s1.position.set(0.1, 0.17, 0.09);
    const s2 = sphere(0.012, star, 1, 1, 0.45, 6);
    s2.position.set(0.14, 0.2, 0.05);
    g.add(r, s1, s2);
    g.rotation.z = 0.12;
    return g;
  },
};

/** The ids with a mesh builder (the coverage test checks this against the catalogue). */
export const BUILT_ACCESSORIES: readonly string[] = Object.keys(BUILDERS);

/** One accessory mesh in reference-head space, or null for an unknown id. */
export function buildAccessory(id: string): THREE.Group | null {
  const b = BUILDERS[id];
  if (!b) return null;
  const inner = b();
  const outer = new THREE.Group();
  outer.add(inner);
  outer.name = `wear:${id}`;
  return outer;
}

/** The object accessories hang from: the rig's head anchor, else its mouth's parent. */
export function wearAnchor(rig: PetRig): THREE.Object3D | null {
  return rig.head ?? rig.mouth?.parent ?? null;
}

/** Remove and free whatever the rig wears. */
export function undress(rig: PetRig): void {
  rig.setHeadwear?.(null);
  const anchors = new Set<THREE.Object3D>();
  const head = wearAnchor(rig);
  if (head) anchors.add(head);
  for (const spot of Object.values(rig.wearSpots ?? {})) if (spot) anchors.add(spot.node);
  for (const anchor of anchors) {
    const old = anchor.getObjectByName(WEAR_GROUP);
    if (!old) continue;
    old.parent?.remove(old);
    disposeGroup(old);
  }
}

/**
 * Dress a rig: one child group under the head anchor holding each equipped item, placed by the species fit table.
 * A glTF pet with wear spots (perch_hat …) gets each item on its own spot instead; one without stays bare.
 * Replaces what it wore.
 */
export function dress(rig: PetRig, species: string, wear: Wear): void {
  undress(rig);
  if (rig.wearSpots) {
    dressSpots(rig, wear);
    return;
  }
  const anchor = wearAnchor(rig);
  if (!anchor) return;
  const g = new THREE.Group();
  g.name = WEAR_GROUP;
  for (const slot of WEAR_SLOTS) {
    const id = wear[slot];
    if (!id) continue;
    const fit = accessoryFit(species, id);
    const mesh = fit ? buildAccessory(id) : null;
    if (!fit || !mesh) continue;
    mesh.position.set(fit.x, fit.y, fit.z);
    mesh.scale.set(fit.s * (fit.sx ?? 1), fit.s, fit.s);
    mesh.rotation.x = fit.rx ?? 0;
    g.add(mesh);
    if (slot === 'head') rig.setHeadwear?.(id);
  }
  if (g.children.length) anchor.add(g);
}

function dressSpots(rig: PetRig, wear: Wear): void {
  for (const slot of WEAR_SLOTS) {
    const id = wear[slot];
    const spot = rig.wearSpots?.[slot];
    if (!id || !spot) continue;
    const mesh = buildAccessory(id);
    if (!mesh) continue;
    mesh.scale.setScalar(spot.s);
    let g = spot.node.getObjectByName(WEAR_GROUP);
    if (!g) {
      g = new THREE.Group();
      g.name = WEAR_GROUP;
      spot.node.add(g);
    }
    g.add(mesh);
  }
}
