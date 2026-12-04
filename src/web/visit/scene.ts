/**
 * The visit page's live pet (lazy-loaded by main.ts, so Three.js and the rigs arrive only after the text is up).
 * Perch's own procedural rigs, colour path and wardrobe, unchanged: src/renderer/overlay/pets, accessories.ts.
 *
 * Reduced motion: one still idle frame and no loop; the page follows the setting live. The loop also stops while
 * the tab is hidden (requestAnimationFrame does that for us) and when the pet is off screen.
 */
import * as THREE from 'three';
import { getRig, idlePose, RIGS, type PetPose } from '../../renderer/overlay/pets/index.js';
import { applyColorChoice } from '../../renderer/overlay/pets/color.js';
import { dress } from '../../renderer/overlay/accessories.js';
import { DEFAULT_MICROS, defaultMicroState, dueMicros } from '../../shared/behaviour/micro.js';
import { getSpecies } from '../../shared/species/index.js';
import { cardWear, type PetCard } from '../../shared/friends/card.js';

export interface MountedPet {
  /** a little hop of joy (a tap on the pet, or the page saying hello) */
  cheer(): void;
  dispose(): void;
}

/** A friendly moment now and then, so the pet looks alive without fidgeting. */
const MOMENTS = ['wave', 'happy', 'hop', 'stretch', 'sniff'] as const;

export function mountPet(host: HTMLElement, card: PetCard, reduce: MediaQueryList): MountedPet {
  const def = getRig(card.species) ?? RIGS[0];
  const rig = def.create();
  applyColorChoice(rig, def.id, card.color ?? def.defaultColor);
  dress(rig, def.id, cardWear(card.accessories));

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.setClearColor(0x000000, 0);
  renderer.domElement.setAttribute('aria-hidden', 'true');
  host.appendChild(renderer.domElement);

  // the overlay's own lights (src/renderer/overlay/pet3d.ts)
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x7f8a99, 0.85));
  const key = new THREE.DirectionalLight(0xfff1dc, 1.5);
  key.position.set(1.6, 3.2, 2.6);
  const rim = new THREE.DirectionalLight(0x9ec5ff, 0.9);
  rim.position.set(-2.2, 2, -2.4);
  scene.add(key, rim);
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.42, 32), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.18, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.002;
  shadow.scale.set(1.25, 0.8, 1);
  scene.add(shadow, rig.root);

  const h = Math.max(0.6, rig.height || 1);
  const camera = new THREE.PerspectiveCamera(28, 1, 0.05, 60);
  camera.position.set(0, h * 0.75, h * 3.6);
  camera.lookAt(0, h * 0.42, 0);

  const resize = () => {
    const w = Math.max(1, host.clientWidth);
    const hh = Math.max(1, host.clientHeight);
    renderer.setSize(w, hh, false);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    camera.aspect = w / hh;
    camera.updateProjectionMatrix();
  };
  resize();
  const ro = new ResizeObserver(() => {
    resize();
    if (!running) draw(0);
  });
  ro.observe(host);

  let micro = defaultMicroState();
  const micros = getSpecies(def.id)?.micro ?? DEFAULT_MICROS;
  let clock = 0;
  let anim: PetPose['anim'] = 'wave';
  let animClock = 0;
  let animFor = 2.4;
  let raf = 0;
  let last = 0;
  let running = false;
  let visible = true;

  const pose = (dt: number): PetPose => {
    clock += dt;
    animClock += dt;
    if (animClock > animFor) {
      anim = anim === 'idle' ? MOMENTS[Math.floor(Math.random() * MOMENTS.length)] : 'idle';
      animFor = anim === 'idle' ? 5 + Math.random() * 4 : 2.4;
      animClock = 0;
    }
    let fire: string[] = [];
    if (!reduce.matches) {
      const res = dueMicros(micro, micros, performance.now(), { asleep: false, reducedMotion: false, busyBody: false }, Math.random);
      micro = res.state;
      fire = res.fire;
    }
    return {
      ...idlePose(),
      anim: reduce.matches ? 'idle' : anim,
      facing: 1,
      t: reduce.matches ? 0 : animClock,
      time: reduce.matches ? 0 : clock,
      glance: reduce.matches ? { x: 0, y: 0 } : { x: Math.sin(clock * 0.6) * 0.5, y: Math.cos(clock * 0.45) * 0.25 },
      breath: reduce.matches ? 0 : Math.sin(clock * 0.8),
      micro: fire,
    };
  };

  const draw = (dt: number) => {
    rig.update(pose(dt), dt);
    rig.root.position.x = 0;
    renderer.render(scene, camera);
  };

  const frame = (now: number) => {
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016);
    last = now;
    draw(dt);
    raf = requestAnimationFrame(frame);
  };
  const start = () => {
    if (running || reduce.matches || !visible) return;
    running = true;
    last = 0;
    raf = requestAnimationFrame(frame);
  };
  const stop = () => {
    running = false;
    cancelAnimationFrame(raf);
  };
  const onMotion = () => {
    if (reduce.matches) {
      stop();
      // a few settle frames, then still
      for (let i = 0; i < 30; i++) draw(1 / 30);
    } else start();
  };
  reduce.addEventListener('change', onMotion);
  const io = new IntersectionObserver((entries) => {
    visible = entries.some((e) => e.isIntersecting);
    if (visible) start();
    else stop();
  });
  io.observe(host);

  // settle into the first pose, then go
  for (let i = 0; i < 30; i++) draw(1 / 30);
  start();

  return {
    cheer() {
      if (reduce.matches) return;
      anim = 'happy';
      animClock = 0;
      animFor = 2;
    },
    dispose() {
      stop();
      reduce.removeEventListener('change', onMotion);
      ro.disconnect();
      io.disconnect();
      rig.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
