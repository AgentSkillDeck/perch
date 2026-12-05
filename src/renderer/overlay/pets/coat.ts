/**
 * Coat patterns, painted markings and curly or fluffy fur for the procedural rigs (src/shared/coat.ts), drawn by a
 * small addition to the rigs' own MeshStandardMaterials. Nothing is a texture: every fur vertex gets its position in
 * the rig's rest pose (`aRest`, baked once when the rig is built), and the fragment shader works out the coat from
 * that. Patterns and patches therefore stay put on the body while it walks, sits or curls up, cost nothing per frame
 * on the CPU, and there is no UV seam to hide.
 *
 * Patterns are tuned to the cat rig's proportions (cat.ts) and its parts (PART: body, tail, head, leg, ear). Dogs use
 * the patches and the curly coat only.
 */
import * as THREE from 'three';
import { MAX_PATCHES, PATTERN_INDEX, type CoatPatch, type CoatPattern } from '../../../shared/coat.js';

/** Which fur a material is: the main coat, or the pale belly, chest, muzzle and paws. */
export type CoatRegion = 'fur' | 'belly';

const GLSL_HEAD = /* glsl */ `
uniform int uCoat;
uniform vec3 uMark;
uniform vec3 uWhite;
uniform vec3 uDark;
uniform float uRegion;
uniform float uCurl;
uniform float uFluff;
uniform int uPatchN;
uniform vec4 uPatch[${MAX_PATCHES}];
uniform vec3 uPatchC[${MAX_PATCHES}];
varying vec3 vRest;
varying float vPart;
float pcH(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float pcN(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(pcH(i), pcH(i + vec3(1.0, 0.0, 0.0)), f.x), mix(pcH(i + vec3(0.0, 1.0, 0.0)), pcH(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
             mix(mix(pcH(i + vec3(0.0, 0.0, 1.0)), pcH(i + vec3(1.0, 0.0, 1.0)), f.x), mix(pcH(i + vec3(0.0, 1.0, 1.0)), pcH(i + vec3(1.0, 1.0, 1.0)), f.x), f.y), f.z);
}
float pcF(vec3 p) { return 0.55 * pcN(p) + 0.3 * pcN(p * 2.07 + 5.1) + 0.15 * pcN(p * 4.31 + 9.7); }
// soft stripe from a 0..1 wave: 1 on the stripe
float pcStripe(float wave, float width) { return smoothstep(1.0 - width - 0.08, 1.0 - width, wave); }
vec3 perchCoat(vec3 c) {
  vec3 p = vRest;
  float belly = uRegion;
  // which part (bakeRest): 0 body, 1 tail, 2 head, 3 leg, 4 ear. The tail is baked straight up from the rump.
  float tail = step(0.5, vPart) * step(vPart, 1.5);
  float head = step(1.5, vPart) * step(vPart, 2.5);
  float legs = step(2.5, vPart) * step(vPart, 3.5);
  float earK = step(3.5, vPart);
  head = max(head, earK);
  float bodyK = 1.0 - step(0.5, vPart);
  float back = smoothstep(0.22, 0.42, p.y) * bodyK;
  vec3 col = c;
  if (uCoat == 2 || uCoat == 3) {
    // tabby: classic = whorls round a bullseye on each flank; mackerel = thin stripes down the sides
    float w;
    float wob = pcF(p * 5.0) * 2.2;
    if (uCoat == 2) w = pcStripe(0.5 + 0.5 * sin(length(vec2(p.y - 0.4, p.z + 0.02) * vec2(1.0, 0.8)) * 40.0 + wob), 0.36);
    else w = pcStripe(0.5 + 0.5 * sin(p.z * 52.0 + wob + abs(p.x) * 6.0), 0.26);
    float spine = (1.0 - smoothstep(0.035, 0.07, abs(p.x))) * smoothstep(0.55, 0.62, p.y) * bodyK;
    float body = max(w * back, spine);
    // rings on the legs and the tail (dark tip), the M on the brow and lines on the cheeks
    float ringsL = pcStripe(0.5 + 0.5 * sin(p.y * 60.0 + wob), uCoat == 2 ? 0.34 : 0.26) * legs;
    float ringsT = max(pcStripe(0.5 + 0.5 * sin(p.y * 46.0), 0.4), smoothstep(0.88, 0.94, p.y)) * tail;
    float brow = pcStripe(0.5 + 0.5 * sin(p.x * 70.0), 0.3) * smoothstep(0.8, 0.86, p.y) * step(0.36, p.z) * head * (1.0 - earK);
    float cheek = pcStripe(0.5 + 0.5 * sin(p.y * 75.0), 0.22) * step(0.2, abs(p.x)) * head * (1.0 - earK) * (1.0 - smoothstep(0.75, 0.8, p.y));
    float k = max(max(body, ringsL), max(ringsT, max(brow, cheek)));
    col = mix(c, uMark, k * (1.0 - belly) * 0.92);
  } else if (uCoat == 4) {
    // tortoiseshell: black and ginger mottled together, a little brindle in it; the belly too (torties have no white)
    float n = pcF(p * 6.5) + 0.22 * (pcN(p * 22.0) - 0.5);
    col = mix(c, uMark, smoothstep(0.5, 0.56, n));
  } else if (uCoat == 5) {
    // tuxedo: black, with a white bib, belly, socks and chin
    float bib = (1.0 - smoothstep(0.16, 0.24, abs(p.x))) * step(0.1, p.z) * (1.0 - smoothstep(0.5, 0.58, p.y));
    float chin = head * (1.0 - earK) * step(0.36, p.z) * (1.0 - smoothstep(0.62, 0.68, p.y));
    float socks = legs * (1.0 - smoothstep(0.08, 0.12, p.y));
    float under = bodyK * (1.0 - smoothstep(0.2, 0.28, p.y));
    float white = max(max(bib * bodyK, chin), max(socks, under));
    col = mix(c, uWhite, max(white, belly));
  } else if (uCoat == 6) {
    // calico: white, with big patches of ginger and black on the back, head and tail
    float top = max(smoothstep(0.26, 0.4, p.y) * (1.0 - legs), tail);
    float g = smoothstep(0.52, 0.56, pcF(p * 3.4 + 2.0)) * top;
    float d = smoothstep(0.54, 0.58, pcF(p * 3.4 + 19.0)) * top;
    col = mix(mix(uWhite, uMark, g), uDark, d * (1.0 - g * 0.6));
    col = mix(col, uWhite, belly);
  } else if (uCoat == 7) {
    // colourpoint: a pale body with darker ears, face, paws and tail
    float face = head * (1.0 - earK) * (1.0 - smoothstep(0.13, 0.25, length((p - vec3(0.0, 0.67, 0.44)) * vec3(0.8, 1.0, 1.0))));
    float paws = legs * (1.0 - smoothstep(0.1, 0.2, p.y));
    float pt = max(max(face, earK), max(paws, tail * smoothstep(0.5, 0.75, p.y)));
    col = mix(c, uMark, pt * 0.9);
  }
  // painted markings: soft-edged discs on the body, newest on top
  for (int i = 0; i < ${MAX_PATCHES}; i++) {
    if (i >= uPatchN) break;
    float r = uPatch[i].w;
    float w = 1.0 - smoothstep(r * 0.7, r, distance(p, uPatch[i].xyz));
    col = mix(col, uPatchC[i], w);
  }
  return col;
}
`;

const NORMAL_CHUNK = /* glsl */ `#include <normal_fragment_maps>
if (uCurl > 0.0 || uFluff > 0.0) {
  // curly (a doodle) or fluffy (long hair) fur: the shading normal is nudged by noise fixed to the body, so the curls
  // stay on the coat as the pet moves
  // curls: small rounded bumps (|sin| of noise gives the ring of each curl), gentle enough not to look muddy
  vec3 q = vRest * 46.0;
  vec3 g = vec3(pcN(q) - 0.5, pcN(q + 11.7) - 0.5, pcN(q + 23.1) - 0.5) * uCurl * 0.85;
  vec3 r2 = vRest * 12.0;
  g += vec3(pcN(r2) - 0.5, pcN(r2 + 3.3) - 0.5, pcN(r2 + 7.9) - 0.5) * uFluff * 1.1;
  normal = normalize(normal + g);
}`;

export interface CoatUniforms {
  uCoat: { value: number };
  uMark: { value: THREE.Color };
  uWhite: { value: THREE.Color };
  uDark: { value: THREE.Color };
  uCurl: { value: number };
  uFluff: { value: number };
  uPatchN: { value: number };
  uPatch: { value: THREE.Vector4[] };
  uPatchC: { value: THREE.Color[] };
}

/**
 * One per rig: the coat state, shared by every fur material of that rig. Colours are the rig's own material colours
 * (passed by reference), so setColor and applyPalette move the pattern colours with them.
 */
export class Coat {
  readonly u: CoatUniforms;
  private readonly materials: THREE.MeshStandardMaterial[] = [];
  /** the colour preset's own pattern (a "Tuxedo" colour is a tuxedo), used while no coat is chosen */
  presetPattern = 0;
  /** the chosen coat's pattern (PetCoat.coat), or null for the preset's */
  chosen: number | null = null;

  constructor(colors: { mark: THREE.Color; white: THREE.Color; dark?: THREE.Color }) {
    this.u = {
      uCoat: { value: 0 },
      uMark: { value: colors.mark },
      uWhite: { value: colors.white },
      uDark: { value: colors.dark ?? new THREE.Color(0x2e2a30) },
      uCurl: { value: 0 },
      uFluff: { value: 0 },
      uPatchN: { value: 0 },
      uPatch: { value: Array.from({ length: MAX_PATCHES }, () => new THREE.Vector4()) },
      uPatchC: { value: Array.from({ length: MAX_PATCHES }, () => new THREE.Color()) },
    };
  }

  /** Draw this material's fur through the coat. Call before the first render. */
  attach(m: THREE.MeshStandardMaterial, region: CoatRegion): THREE.MeshStandardMaterial {
    m.userData.perchCoat = region;
    const u = this.u;
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, u, { uRegion: { value: region === 'belly' ? 1 : 0 } });
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aRest;\nvarying vec3 vRest;\nvarying float vPart;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = aRest.xyz;\nvPart = aRest.w;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${GLSL_HEAD}`)
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = perchCoat(diffuseColor.rgb);')
        .replace('#include <normal_fragment_maps>', NORMAL_CHUNK);
    };
    m.customProgramCacheKey = () => `perch-coat-${region}`;
    this.materials.push(m);
    return m;
  }

  /** The pattern in effect (the chosen coat's, else the colour preset's). */
  get pattern(): number {
    return this.u.uCoat.value;
  }

  private sync(): void {
    this.u.uCoat.value = this.chosen ?? this.presetPattern;
  }

  setPresetPattern(p: CoatPattern | null | undefined): void {
    this.presetPattern = p ? PATTERN_INDEX[p] : 0;
    this.sync();
  }

  setPattern(p: CoatPattern | null | undefined): void {
    this.chosen = p ? PATTERN_INDEX[p] : null;
    this.sync();
  }

  setPatches(list: readonly CoatPatch[] | undefined): void {
    const n = Math.min(MAX_PATCHES, list?.length ?? 0);
    for (let i = 0; i < n; i++) {
      const x = list![i];
      this.u.uPatch.value[i].set(x.p[0], x.p[1], x.p[2], x.r);
      this.u.uPatchC.value[i].set(x.c);
    }
    this.u.uPatchN.value = n;
  }

  setCurl(k: number): void {
    this.u.uCurl.value = k;
  }

  setFluff(k: number): void {
    this.u.uFluff.value = k;
  }
}

/** Part codes for bakeRest: what each group of a rig is, for the patterns (the shader's vPart). */
export const PART = { body: 0, tail: 1, head: 2, leg: 3, ear: 4 } as const;

/**
 * Bake every coat mesh's rest-pose position into `aRest` (xyz in rig root space, w = the part it belongs to: the nearest
 * ancestor found in `parts`), and keep the mesh → rest matrix for the painter's picking. Call once, right after the
 * rig is built and before it is posed.
 */
export function bakeRest(root: THREE.Object3D, parts: ReadonlyMap<THREE.Object3D, number> = new Map()): void {
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert();
  const seen = new Set<THREE.BufferGeometry>();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const m = mesh.material as THREE.MeshStandardMaterial;
    if (!m?.userData?.perchCoat) return;
    if (seen.has(mesh.geometry)) mesh.geometry = mesh.geometry.clone(); // a shared geometry needs its own rest copy
    seen.add(mesh.geometry);
    let part = 0;
    for (let a: THREE.Object3D | null = mesh; a && a !== root; a = a.parent) {
      const code = parts.get(a);
      if (code !== undefined) {
        part = code;
        break;
      }
    }
    const rest = inv.clone().multiply(mesh.matrixWorld);
    mesh.userData.restMatrix = rest;
    const pos = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const out = new Float32Array(pos.count * 4);
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(rest);
      out[i * 4] = v.x;
      out[i * 4 + 1] = v.y;
      out[i * 4 + 2] = v.z;
      out[i * 4 + 3] = part;
    }
    mesh.geometry.setAttribute('aRest', new THREE.BufferAttribute(out, 4));
  });
}

/** A world-space hit on a coat mesh → the same point on the body at rest, or null for a mesh with no coat. */
export function restPointOf(mesh: THREE.Mesh, world: THREE.Vector3): THREE.Vector3 | null {
  const rest = mesh.userData.restMatrix as THREE.Matrix4 | undefined;
  if (!rest) return null;
  return mesh.worldToLocal(world.clone()).applyMatrix4(rest);
}
