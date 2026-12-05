/**
 * The Den's Home pane: a large live 3D pet, soft need bars, today's numbers, recent lines and quick actions.
 * Everything runs only while Home is the visible pane and the window is visible: the 3D loop stops and the data
 * refresh (every 5 s) stops otherwise.
 */
import type { PackInfo, SettingsApi, SettingsSnapshot } from '../../shared/ipc.js';
import type { HomeState, MenuAction } from '../../shared/popover.js';
import { formatWatched, formatWatchedShort } from '../../shared/day-stats.js';
import { Pet3D } from '../overlay/pet3d.js';
import type { PetColorChoice } from '../../shared/pet-palette.js';
import { renderSupportCard } from './support.js';

const FPS = 24;
const REFRESH_MS = 5000;

const NEED_WORDS: Record<'energy' | 'affection' | 'curiosity', [string, string, string]> = {
  energy: ['Ready for a nap', 'Pottering', 'Full of beans'],
  affection: ['Would like a pat', 'Happy', 'Very loved'],
  curiosity: ['Wants something new', 'Interested', 'Seen it all today'],
};

export interface HomeHandle {
  /** the visible pane changed (or the window was shown / hidden) */
  sync(): void;
  /** a fresh settings snapshot (pet or colour may have changed) */
  onSnapshot(snap: SettingsSnapshot): void;
}

export function initHome(api: SettingsApi, isActive: () => boolean): HomeHandle {
  const $ = (id: string) => document.getElementById(id)!;
  const canvas = $('home3d') as HTMLCanvasElement;
  const portrait = $('homePortrait') as HTMLImageElement;
  let pet3d: Pet3D | null = null;
  let pack: PackInfo | null = null;
  let color: PetColorChoice | undefined;
  let loopTimer: number | null = null;
  let refreshTimer: number | null = null;
  let last = 0;
  let blinkAt = 0;
  const pose: Parameters<Pet3D['setPose']>[0] = { anim: 'idle', facing: 1, glance: { x: 0, y: 0 }, squish: 0, squishPoint: null, pet: 0, breath: 0, dizzy: 0, tempo: 1, micro: [] };
  let mode = 'idle';

  const running = () => isActive() && !document.hidden;

  function size(): number {
    return Math.max(200, Math.min(300, Math.floor(window.innerWidth * 0.3)));
  }

  function tick(): void {
    loopTimer = null;
    if (!pet3d || !running()) return;
    const now = performance.now();
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / FPS;
    last = now;
    const t = now / 1000;
    pose.anim = mode === 'sleep' ? 'sleep' : 'idle';
    pose.glance = { x: Math.sin(t * 0.5) * 0.5, y: Math.cos(t * 0.4) * 0.2 };
    pose.micro = [];
    if (now >= blinkAt && mode !== 'sleep') {
      pose.micro = ['blink'];
      blinkAt = now + 2500 + Math.random() * 4000;
    }
    pet3d.setPose(pose);
    pet3d.frame(dt);
    loopTimer = window.setTimeout(tick, 1000 / FPS);
  }

  function ensure3d(): void {
    if (!pack) return;
    if (pack.manifest.type === 'sprite') {
      canvas.hidden = true;
      portrait.hidden = !pack.portraitUrl;
      if (pack.portraitUrl) portrait.src = pack.portraitUrl;
      return;
    }
    canvas.hidden = false;
    portrait.hidden = true;
    if (!pet3d) {
      try {
        pet3d = new Pet3D(canvas, 'high');
      } catch {
        canvas.hidden = true; // no WebGL: the portrait stands in
        portrait.hidden = !pack.portraitUrl;
        if (pack.portraitUrl) portrait.src = pack.portraitUrl;
        return;
      }
      pet3d.setSize(size(), size());
      loaded = '';
    }
    const key = `${pack.manifest.id}/${JSON.stringify(color ?? '')}`;
    if (key === loaded) return;
    const sameRig = loaded.split('/')[0] === pack.manifest.id;
    loaded = key;
    if (sameRig) {
      pet3d.setColor(color ?? pet3d.colors()[0]?.id ?? 'default');
      return;
    }
    const want = pack;
    void pet3d.load(pack, color).then(() => {
      if (want === pack) sync();
    });
  }
  let loaded = '';

  async function refresh(): Promise<void> {
    if (refreshTimer !== null) clearTimeout(refreshTimer);
    refreshTimer = null;
    if (!running()) return;
    const h = await api.home().catch(() => null);
    if (h) render(h);
    if (running()) refreshTimer = window.setTimeout(() => void refresh(), REFRESH_MS);
  }

  function bar(key: 'energy' | 'affection' | 'curiosity', label: string, v: number): HTMLElement {
    const row = document.createElement('div');
    row.className = 'row need';
    const words = NEED_WORDS[key];
    const word = v < 0.34 ? words[0] : v < 0.67 ? words[1] : words[2];
    row.innerHTML = `<div class="text"><span class="label"></span><span class="help"></span></div><div class="bar" role="meter" aria-valuemin="0" aria-valuemax="100"><span></span></div>`;
    row.querySelector('.label')!.textContent = label;
    row.querySelector('.help')!.textContent = word;
    const m = row.querySelector('.bar') as HTMLElement;
    m.setAttribute('aria-valuenow', String(Math.round(v * 100)));
    m.setAttribute('aria-label', `${label}: ${word}`);
    m.dataset.k = key;
    (m.firstElementChild as HTMLElement).style.width = `${Math.round(Math.max(0.04, v) * 100)}%`;
    return row;
  }

  function render(h: HomeState): void {
    const m = h.menu;
    mode = m.status.tone === 'asleep' ? 'sleep' : 'idle';
    $('homeTitle').textContent = m.status.title;
    $('homeCaption').textContent = m.status.caption;
    $('homeChip').textContent = m.status.chip;
    $('needs').replaceChildren(bar('energy', 'Energy', h.needs.energy), bar('affection', 'Affection', h.needs.affection), bar('curiosity', 'Curiosity', h.needs.curiosity));
    const s = h.stats;
    // [emoji, big value, caption, tooltip]: the agents tile's value is the short form, its full wording the tooltip
    const tiles: [string, string, string, string?][] = [
      ['👆', String(s.taps), s.taps === 1 ? 'tap' : 'taps'],
      ['🍖', String(s.treats), s.treats === 1 ? 'treat' : 'treats'],
      ['✨', String(s.tricks), s.tricks === 1 ? 'trick' : 'tricks'],
      ['🫧', String(s.breaths), s.breaths === 1 ? 'breath taken' : 'breaths taken'],
      ['👀', formatWatchedShort(s.agentMs), 'with agents', `${formatWatched(s.agentMs)} with agents`],
    ];
    $('stats').replaceChildren(
      ...tiles.map(([em, v, cap, tip]) => {
        const t = document.createElement('div');
        t.className = 'stat';
        if (tip) t.title = tip;
        t.innerHTML = '<span class="em"></span><span class="v"></span><span class="c"></span>';
        t.querySelector('.em')!.textContent = em;
        t.querySelector('.v')!.textContent = v;
        t.querySelector('.c')!.textContent = cap;
        return t;
      }),
    );
    const recent = $('recent');
    if (!h.recent.length) {
      const r = document.createElement('div');
      r.className = 'row';
      r.innerHTML = '<div class="text"><span class="help"></span></div>';
      r.querySelector('.help')!.textContent = `Nothing said yet today. Tap ${m.name} to say hi.`;
      recent.replaceChildren(r);
    } else
      recent.replaceChildren(
        ...h.recent.map((line) => {
          const r = document.createElement('div');
          r.className = 'row line';
          const q = document.createElement('span');
          q.className = 'quote';
          q.textContent = `“${line}”`;
          r.append(q);
          return r;
        }),
      );
    quickButtons(m.name, m.play.favourite.emoji);
    renderSupportCard($('homeSupport'), m.support, api, () => window.setTimeout(() => void refresh(), 300));
  }

  let quickBuilt = '';
  function quickButtons(name: string, favEmoji: string): void {
    const key = `${name}|${favEmoji}`;
    if (key === quickBuilt) return;
    quickBuilt = key;
    const q: [string, string, MenuAction][] = [
      ['🎤', 'Talk', { type: 'talk' }],
      [favEmoji, 'Feed', { type: 'feed' }],
      ['✨', 'Trick', { type: 'trick' }],
      ['🫧', 'Breathe', { type: 'breathe' }],
      ['🎉', 'Party', { type: 'party' }],
      ['📍', 'Bring here', { type: 'bringHere' }],
    ];
    $('quick').replaceChildren(
      ...q.map(([em, label, a]) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'secondary qa';
        b.innerHTML = '<span class="em"></span><span></span>';
        b.firstElementChild!.textContent = em;
        b.lastElementChild!.textContent = label;
        b.title = a.type === 'talk' ? `Talk to ${name}` : label;
        b.addEventListener('click', () => {
          api.act(a);
          window.setTimeout(() => void refresh(), 600);
        });
        return b;
      }),
    );
  }

  function sync(): void {
    if (running()) {
      ensure3d();
      if (loopTimer === null && pet3d && !canvas.hidden) {
        last = 0;
        tick();
      }
      if (refreshTimer === null) void refresh();
    } else {
      if (loopTimer !== null) clearTimeout(loopTimer);
      loopTimer = null;
      if (refreshTimer !== null) clearTimeout(refreshTimer);
      refreshTimer = null;
    }
  }

  document.addEventListener('visibilitychange', sync);
  window.addEventListener('resize', () => pet3d?.setSize(size(), size()));

  return {
    sync,
    onSnapshot(snap) {
      const s = snap.settings;
      const next = snap.packs.find((p) => p.manifest.id === s.petId) ?? snap.packs[0] ?? null;
      pack = next;
      color = next ? s.petColors[next.manifest.id] : undefined;
      if (running()) {
        ensure3d();
        void refresh();
      }
    },
  };
}
