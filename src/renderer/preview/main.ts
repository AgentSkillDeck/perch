/**
 * Dev-only preview of the procedural rigs: `npx vite --config vite.preview.config.ts`
 * then open http://localhost:5179/?rig=cat&anim=loaf&color=grey&grid=1
 * `grid=1` renders every rig side by side (same anim) for a quick charm check.
 * `tempo=1.2` scales animation time; `micro=0` turns the micro-idle layer off.
 */
import * as THREE from 'three';
import { ANIMS } from '../../shared/behaviour/vocab.js';
import { DEFAULT_MICROS, defaultMicroState, dueMicros } from '../../shared/behaviour/micro.js';
import { getSpecies } from '../../shared/species/index.js';
let previewGait = 0;
import { RIGS, getRig, idlePose, type PetPose, type PetRig } from '../overlay/pets/index.js';
import { dress } from '../overlay/accessories.js';
import { equip, type Wear } from '../../shared/wardrobe.js';
import { CAT_COATS } from '../../shared/coat.js';

const q = new URLSearchParams(location.search);
const rigId = q.get('rig') ?? 'cat';
let anim = q.get('anim') ?? 'idle';
const color = q.get('color');
const grid = q.get('grid') === '1';
const facing = (Number(q.get('facing') ?? 1) < 0 ? -1 : 1) as 1 | -1;
const tempo = Number(q.get('tempo') ?? 1) || 1;
const microOn = q.get('micro') !== '0';
/** `wear=party-hat,scarf,sunglasses`: dress every rig (the wardrobe fit check) */
const wear: Wear = (q.get('wear') ?? '').split(',').filter(Boolean).reduce<Wear>((w, id) => equip(w, id), {});

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x6b7280);
const camera = new THREE.PerspectiveCamera(30, innerWidth / innerHeight, 0.1, 50);
scene.add(new THREE.HemisphereLight(0xffffff, 0x6b7280, 0.9));
const key = new THREE.DirectionalLight(0xfff4e0, 1.6);
key.position.set(1.5, 3, 2.5);
scene.add(key);
const rim = new THREE.DirectionalLight(0x9ec5ff, 0.9);
rim.position.set(-2, 2, -2);
scene.add(rim);
const floor = new THREE.Mesh(new THREE.CircleGeometry(20, 32), new THREE.MeshStandardMaterial({ color: 0x5b6472 }));
floor.rotation.x = -Math.PI / 2;
scene.add(floor);

const rigs: { id: string; rig: PetRig; x: number; micro: ReturnType<typeof defaultMicroState> }[] = [];
if (grid && q.get('rows') === '2') {
  // two rows of five, closer up (the wardrobe fit check): each rig in a holder so its own y bob stays free
  RIGS.forEach((def, i) => {
    const rig = def.create();
    rig.setColor(def.defaultColor);
    dress(rig, def.id, wear);
    const holder = new THREE.Group();
    holder.position.set(((i % 5) - 2) * 1.25, i < 5 ? 1.25 : 0, i < 5 ? -0.6 : 0);
    holder.add(rig.root);
    scene.add(holder);
    rigs.push({ id: def.id, rig, x: 0, micro: defaultMicroState() });
  });
  camera.position.set(0, 1.5, 8.2);
  camera.lookAt(0, 1.0, 0);
} else if (grid) {
  RIGS.forEach((def, i) => {
    const rig = def.create();
    rig.setColor(def.defaultColor);
    rig.root.position.x = (i - (RIGS.length - 1) / 2) * 1.6;
    dress(rig, def.id, wear);
    scene.add(rig.root);
    rigs.push({ id: def.id, rig, x: rig.root.position.x, micro: defaultMicroState() });
  });
  camera.position.set(0, 1.6, 9.5);
  camera.lookAt(0, 0.45, 0);
} else if (q.get('dogs') === '1') {
  // the dog shapes side by side, each in its first colours: `dogs=1&anim=walk`
  ['dog', 'retriever', 'doodle'].forEach((id, i) => {
    const def = getRig(id)!;
    const rig = def.create();
    rig.setColor(color && rig.colors.some((c) => c.id === color) ? color : def.defaultColor);
    rig.root.position.x = (i - 1) * 1.5;
    dress(rig, def.id, wear);
    scene.add(rig.root);
    rigs.push({ id: def.id, rig, x: rig.root.position.x, micro: defaultMicroState() });
  });
  camera.position.set(0, 1.1, 5.2);
  camera.lookAt(0, 0.55, 0);
} else if (q.get('coats') === '1') {
  // every cat coat side by side (Coat & markings): `coats=1&long=1` with long hair
  CAT_COATS.forEach((c, i) => {
    const def = getRig(rigId) ?? RIGS[0];
    const rig = def.create();
    rig.setColor(c.color);
    rig.setCoat?.({ coat: c.id, longHair: q.get('long') === '1' });
    const holder = new THREE.Group();
    holder.position.set(((i % 5) - 2) * 1.25, i < 5 ? 1.3 : 0, i < 5 ? -0.6 : 0);
    holder.add(rig.root);
    scene.add(holder);
    rigs.push({ id: def.id, rig, x: 0, micro: defaultMicroState() });
  });
  camera.position.set(0, 1.6, 8.4);
  camera.lookAt(0, 1.0, 0);
} else {
  const def = getRig(rigId) ?? RIGS[0];
  const rig = def.create();
  rig.setColor(color ?? def.defaultColor);
  // `coat=tuxedo&long=1&patches=x,y,z,r,#hex;...`: a coat, long hair and painted patches
  const patches = (q.get('patches') ?? '').split(';').filter(Boolean).map((t) => {
    const [x, y, z, r, c] = t.split(',');
    return { p: [Number(x), Number(y), Number(z)] as [number, number, number], r: Number(r), c: c.startsWith('#') ? c : `#${c}` };
  });
  if (q.get('coat') || q.get('long') || patches.length) rig.setCoat?.({ coat: q.get('coat') ?? undefined, longHair: q.get('long') === '1', patches });
  dress(rig, def.id, wear);
  scene.add(rig.root);
  rigs.push({ id: def.id, rig, x: 0, micro: defaultMicroState() });
  camera.position.set(0, 0.9, 3.4);
  camera.lookAt(0, 0.45, 0);
}

const bar = document.getElementById('bar')!;
let t0 = performance.now();
for (const a of ANIMS) {
  const b = document.createElement('button');
  b.textContent = a;
  b.classList.toggle('on', a === anim);
  b.onclick = () => {
    anim = a;
    t0 = performance.now();
    for (const x of bar.children) x.classList.toggle('on', x.textContent === a);
    history.replaceState(null, '', `?${new URLSearchParams({ ...Object.fromEntries(q), anim: a })}`);
  };
  bar.appendChild(b);
}

let last = performance.now();
let clock = 0;
let animClock = 0;
let lastAnim = anim;
function frame(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  // same tempo-integrated clock as Pet3D.frame: rigs multiply by tempo, so hand them clock / tempo
  if (anim !== lastAnim || now - t0 < 20) {
    lastAnim = anim;
    animClock = 0;
  }
  clock += dt * tempo;
  animClock += dt * tempo;
  const time = clock / tempo;
  const t = animClock / tempo;
  const base: PetPose = {
    ...idlePose(),
    anim,
    facing,
    t,
    time,
    speed: anim === 'run' ? 200 : anim === 'walk' ? 60 : 0,
    glance: { x: Math.sin(time * 0.7) * 0.6, y: Math.cos(time * 0.5) * 0.3 },
    squish: anim === 'squish' ? 0.5 + 0.5 * Math.sin(time * 3) : 0,
    squishPoint: anim === 'squish' ? { x: 0.3, y: 0.5 } : null,
    breath: Math.sin(time * 0.8),
    dizzy: anim === 'dizzy' ? 1 : 0,
    tempo,
  };
  for (const r of rigs) {
    let fire: string[] = [];
    if (microOn) {
      const defs = getSpecies(r.id)?.micro ?? DEFAULT_MICROS;
      const res = dueMicros(r.micro, defs, now, { asleep: anim === 'sleep', reducedMotion: false, busyBody: anim === 'drag' || anim === 'fall' }, Math.random);
      r.micro = res.state;
      fire = res.fire;
    }
    previewGait += dt * (base.anim === 'run' ? 11 : 6.5);
    r.rig.update({ ...base, micro: fire, gait: previewGait }, dt);
    r.rig.root.position.x = r.x; // rigs only own y/rotation
  }
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
});
