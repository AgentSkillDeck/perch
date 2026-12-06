/// <reference path="../../src/renderer/global.d.ts" />
/**
 * Rig studio (dev only, never shipped): renders the built-in procedural pets with the overlay's own Pet3D (same
 * lights, camera fit and wardrobe), in exact poses on a fake clock, so a contact sheet is repeatable.
 *
 *   npx vite --config scripts/rig-studio/vite.config.ts
 *   node scripts/rig-studio/shoot.mjs <job.json> <out.png> [dpr]     (headless Chrome, Page.captureScreenshot)
 */
import { Pet3D } from '../../src/renderer/overlay/pet3d.js';
import { RIGS } from '../../src/renderer/overlay/pets/index.js';
import type { PackInfo } from '../../src/shared/ipc.js';

/** a fake clock: Pet3D reads performance.now() to seed its clocks */
let fakeNow = 1000;
performance.now = () => fakeNow;

export interface StudioPose {
  /** label in the cell */
  label: string;
  anim: string;
  /** seconds to run the anim before the still (stepped at 60 Hz) */
  at: number;
  /** walking: gait cycles per second */
  gaitHz?: number;
  facing?: 1 | -1;
  pet?: number;
  /** a micro fired 0.2 s before the still (e.g. tailTwitch) */
  micro?: string;
  /** turntable, degrees (Pet3D's spin transform): show a side the default three-quarter view hides */
  spin?: number;
}

export interface StudioJob {
  pets: string[];
  poses: StudioPose[];
  cell?: number;
  hat?: string | null;
  title?: string;
  /** rows = poses (one pet per column) instead of rows = pets */
  byPose?: boolean;
}

function pack(id: string): PackInfo {
  return { manifest: { id, type: 'procedural', model: id } as never, sheetUrl: '', modelUrl: '', builtIn: true, portraitUrl: '' };
}

async function makePet(id: string, size: number, hat: string | null | undefined): Promise<{ pet: Pet3D; canvas: HTMLCanvasElement }> {
  const canvas = document.createElement('canvas');
  const pet = new Pet3D(canvas, 'high');
  pet.renderer.setPixelRatio(window.devicePixelRatio || 1);
  pet.setSize(size, size);
  await pet.load(pack(id), undefined);
  if (hat) pet.setWear({ head: hat });
  return { pet, canvas };
}

function poseAndStep(pet: Pet3D, po: StudioPose): void {
  const steps = Math.max(1, Math.round(po.at * 60));
  let gait = 0;
  pet.setPose({ anim: po.anim, facing: po.facing ?? 1, pet: po.pet ?? 0, speed: po.gaitHz ? 60 : 0, gait: 0 });
  if (po.spin) pet.setTransform({ spin: po.spin });
  for (let i = 0; i < steps; i++) {
    fakeNow += 1000 / 60;
    if (po.gaitHz) {
      gait += (Math.PI * 2 * po.gaitHz) / 60;
      pet.setPose({ gait });
    }
    if (po.micro && i === steps - 12) pet.setPose({ micro: [po.micro] });
    pet.frame(1 / 60, i === steps - 1);
  }
}

async function snapshot(div: HTMLElement, pet: Pet3D, canvas: HTMLCanvasElement, cell: number, ox = 0.19, oy = 0.24): Promise<void> {
  const img = new Image();
  img.src = canvas.toDataURL('image/png'); // same task as the last render: the buffer is still there
  const r = pet.canvasRect();
  img.style.cssText = `position:absolute;left:${Math.round(cell * ox + r.x)}px;top:${Math.round(cell * oy + r.y)}px;width:${r.width}px;height:${r.height}px`;
  div.append(img);
  await img.decode();
}

/** Build the sheet. One WebGL context at a time (Chrome keeps about 16): pose, render, snapshot to an <img>, free it. */
async function render(job: StudioJob): Promise<{ w: number; h: number }> {
  const grid = document.getElementById('grid')!;
  grid.innerHTML = '';
  document.getElementById('title')!.textContent = job.title ?? '';
  const cell = job.cell ?? 180;
  const cols = job.byPose ? job.pets.length : job.poses.length;
  grid.style.gridTemplateColumns = `repeat(${cols}, ${cell}px)`;
  const order: [string, StudioPose][] = [];
  if (job.byPose) for (const po of job.poses) for (const id of job.pets) order.push([id, po]);
  else for (const id of job.pets) for (const po of job.poses) order.push([id, po]);
  for (const [id, po] of order) {
    const div = document.createElement('div');
    div.className = 'cell';
    div.style.width = div.style.height = cell + 'px';
    const lbl = document.createElement('div');
    lbl.className = 'lbl';
    lbl.textContent = `${RIGS.find((r) => r.id === id)?.name ?? id} · ${po.label}`;
    div.append(lbl);
    grid.append(div);
    const { pet, canvas } = await makePet(id, Math.round(cell * 0.62), job.hat);
    poseAndStep(pet, po);
    await snapshot(div, pet, canvas, cell);
    pet.dispose();
    pet.renderer.forceContextLoss();
  }
  const r = grid.getBoundingClientRect();
  return { w: Math.ceil(r.right + 8), h: Math.ceil(r.bottom + 8) };
}

/** A clip: one pet per column on a shared clock, each column following its own anim timeline; returns PNG frames. */
interface ClipCol {
  pet: string;
  /** [startS, anim, gaitHz?] */
  timeline: [number, string, number?][];
  /** turntable, degrees */
  spin?: number;
}
let clipState: { cols: { pet: Pet3D; canvas: HTMLCanvasElement; col: ClipCol; gait: number; cur: string }[]; t: number; cell: number } | null = null;

async function clipStart(cols: ClipCol[], cell: number, hat: string | null, title: string): Promise<{ w: number; h: number }> {
  const grid = document.getElementById('grid')!;
  grid.innerHTML = '';
  document.getElementById('title')!.textContent = title;
  grid.style.gridTemplateColumns = `repeat(${cols.length}, ${cell}px)`;
  const out: NonNullable<typeof clipState>['cols'] = [];
  for (const col of cols) {
    const div = document.createElement('div');
    div.className = 'cell';
    div.style.width = div.style.height = cell + 'px';
    const lbl = document.createElement('div');
    lbl.className = 'lbl';
    lbl.id = `lbl-${out.length}`;
    div.append(lbl);
    const { pet, canvas } = await makePet(col.pet, Math.round(cell * 0.62), hat);
    if (col.spin) pet.setTransform({ spin: col.spin });
    pet.frame(1 / 60, true);
    const r = pet.canvasRect();
    // Pet3D sizes the canvas and moves it by its overhang (style.transform); only anchor the pet box in the cell
    canvas.style.position = 'absolute';
    canvas.style.left = `${Math.round(cell * 0.19)}px`;
    canvas.style.top = `${Math.round(cell * 0.24)}px`;
    void r;
    div.append(canvas);
    grid.append(div);
    out.push({ pet, canvas, col, gait: 0, cur: '' });
  }
  clipState = { cols: out, t: 0, cell };
  const r = grid.getBoundingClientRect();
  return { w: Math.ceil(r.right + 8), h: Math.ceil(r.bottom + 8) };
}

/** Advance the clip by dt seconds (60 Hz substeps) and draw. */
function clipStep(dt: number): void {
  const s = clipState;
  if (!s) return;
  const n = Math.max(1, Math.round(dt * 60));
  for (let k = 0; k < n; k++) {
    s.t += dt / n;
    fakeNow += (dt / n) * 1000;
    s.cols.forEach((c, i) => {
      let seg = c.col.timeline[0];
      for (const x of c.col.timeline) if (x[0] <= s.t) seg = x;
      const [, anim, hz] = seg;
      if (anim !== c.cur) {
        c.cur = anim;
        c.pet.setPose({ anim, speed: hz ? 60 : 0 });
        const name = RIGS.find((r) => r.id === c.col.pet)?.name ?? c.col.pet;
        document.getElementById(`lbl-${i}`)!.textContent = `${name} · ${anim}`;
      }
      if (hz) {
        c.gait += (Math.PI * 2 * hz * dt) / n;
        c.pet.setPose({ gait: c.gait });
      }
      c.pet.frame(dt / n, k === n - 1);
    });
  }
}

/**
 * The hats audit: one block per pet (rows = hats, columns = poses), the blocks `across` to a row, all on one page so
 * a single Page.captureScreenshot holds every pet in every hat. `anims` swaps a pose's anim per pet (the frog's hop).
 */
interface HatSheet {
  pets: string[];
  hats: (string | null)[];
  poses: (StudioPose & { anims?: Record<string, string> })[];
  cell?: number;
  across?: number;
  title?: string;
}

async function hatSheet(job: HatSheet): Promise<{ w: number; h: number }> {
  const grid = document.getElementById('grid')!;
  grid.innerHTML = '';
  document.getElementById('title')!.textContent = job.title ?? '';
  const cell = job.cell ?? 88;
  const lblW = 64;
  grid.style.gridTemplateColumns = `repeat(${job.across ?? 5}, auto)`;
  grid.style.gap = '10px';
  for (const id of job.pets) {
    const block = document.createElement('div');
    block.style.cssText = `display:grid;grid-template-columns:${lblW}px repeat(${job.poses.length}, ${cell}px)`;
    const name = document.createElement('div');
    name.className = 'head';
    name.style.gridColumn = `1 / span ${job.poses.length + 1}`;
    name.textContent = RIGS.find((r) => r.id === id)?.name ?? id;
    block.append(name);
    block.append(document.createElement('div'));
    for (const po of job.poses) {
      const h = document.createElement('div');
      h.style.cssText = 'font-size:10px;text-align:center';
      h.textContent = po.anims?.[id] ?? po.label;
      block.append(h);
    }
    grid.append(block);
    for (const hat of job.hats) {
      const rl = document.createElement('div');
      rl.style.cssText = `font-size:10px;align-self:center;overflow:hidden;white-space:nowrap`;
      rl.textContent = hat ?? 'no hat';
      block.append(rl);
      for (const po of job.poses) {
        const div = document.createElement('div');
        div.className = 'cell';
        div.style.width = div.style.height = cell + 'px';
        block.append(div);
        // a bigger pet than the other sheets: the hats are the point
        const { pet, canvas } = await makePet(id, Math.round(cell * 0.8), hat);
        poseAndStep(pet, { ...po, anim: po.anims?.[id] ?? po.anim });
        await snapshot(div, pet, canvas, cell, 0.1, 0.17);
        pet.dispose();
        pet.renderer.forceContextLoss();
      }
    }
  }
  const r = grid.getBoundingClientRect();
  return { w: Math.ceil(r.right + 8), h: Math.ceil(r.bottom + 8) };
}

(window as unknown as { studio: unknown }).studio = { render, hatSheet, clipStart, clipStep, rigs: RIGS.map((r) => r.id) };
document.title = 'studio-ready';
