/**
 * Dev-only preview of the procedural rigs: `npx vite --config vite.preview.config.ts`
 * then open http://localhost:5179/?rig=cat&anim=walk&color=grey&grid=1
 * `grid=1` renders every rig side by side (idle) for a quick charm check.
 */
import * as THREE from 'three';
import { RIGS, getRig, type PetPose, type PetRig } from '../overlay/pets/index.js';

const q = new URLSearchParams(location.search);
const rigId = q.get('rig') ?? 'cat';
let anim = q.get('anim') ?? 'idle';
const color = q.get('color');
const grid = q.get('grid') === '1';
const facing = (Number(q.get('facing') ?? 1) < 0 ? -1 : 1) as 1 | -1;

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

const rigs: { rig: PetRig; x: number }[] = [];
if (grid) {
  RIGS.forEach((def, i) => {
    const rig = def.create();
    rig.setColor(def.defaultColor);
    rig.root.position.x = (i - (RIGS.length - 1) / 2) * 1.6;
    scene.add(rig.root);
    rigs.push({ rig, x: rig.root.position.x });
  });
  camera.position.set(0, 1.6, 9.5);
  camera.lookAt(0, 0.45, 0);
} else {
  const def = getRig(rigId) ?? RIGS[0];
  const rig = def.create();
  rig.setColor(color ?? def.defaultColor);
  scene.add(rig.root);
  rigs.push({ rig, x: 0 });
  camera.position.set(0, 0.9, 3.4);
  camera.lookAt(0, 0.45, 0);
}

const bar = document.getElementById('bar')!;
const anims = ['idle', 'walk', 'run', 'sit', 'sleep', 'drag', 'fall', 'happy', 'dizzy', 'faint', 'squish', 'breathe', 'listen', 'think', 'dance', 'wave', 'spin', 'tailchase'];
let t0 = performance.now();
for (const a of anims) {
  const b = document.createElement('button');
  b.textContent = a;
  b.classList.toggle('on', a === anim);
  b.onclick = () => {
    anim = a;
    t0 = performance.now();
    for (const x of bar.children) x.classList.toggle('on', x.textContent === a);
  };
  bar.appendChild(b);
}

let last = performance.now();
function frame(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  const time = now / 1000;
  const t = (now - t0) / 1000;
  const pose: PetPose = {
    anim,
    facing,
    t,
    time,
    speed: anim === 'run' ? 200 : anim === 'walk' ? 60 : 0,
    glance: { x: Math.sin(time * 0.7) * 0.6, y: Math.cos(time * 0.5) * 0.3 },
    squish: anim === 'squish' ? 0.5 + 0.5 * Math.sin(time * 3) : 0,
    squishPoint: anim === 'squish' ? { x: 0.3, y: 0.5 } : null,
    pet: 0,
    breath: Math.sin(time * 0.8),
    dizzy: anim === 'dizzy' ? 1 : 0,
  };
  for (const r of rigs) {
    r.rig.update(pose, dt);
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
