/**
 * The Den (formerly the Settings window): a System Settings style shell. Home comes first. The sidebar lists the panes (src/shared/settings-panes.ts),
 * one pane shows at a time, only the pane scrolls. Every control applies on change (no Save). The search
 * field filters rows across every pane; ↑/↓ move through the sidebar; Cmd/Ctrl+F focuses the search.
 */
import { petDaysLine } from './pet-days.js';
import { coatButtonLabel, initCoatEditor, type CoatEditor } from './coat-editor.js';
import { COAT_SPECIES } from '../../shared/coat.js';
import type { PackInfo, SettingsSnapshot } from '../../shared/ipc.js';
import { petMonogram } from '../../shared/monogram.js';
import { accelLabel } from '../../shared/accel-label.js';
import { OLLAMA_MAX_AUTO_BYTES, formatModelSize, providerUsable, type ProviderStatus } from '../../shared/brain-types.js';
import {
  ATTENTION_LEVELS,
  SOCIAL_FREQUENCIES,
  SOCIAL_FREQUENCY_LABELS,
  BRAIN_PROVIDERS,
  CHAT_OPENS_WITH,
  effectiveBreakReminders,
  petCap,
  type AttentionLevel,
  QUALITIES,
  REDUCED_MOTION,
  SIZE_LABELS,
  SIZES,
  SPEED_LABELS,
  TEMPERS,
  TEMPER_LABELS,
  type Temper,
  SPEEDS,
  VOICE_MODES,
  WHISPER_MODELS,
  isHHMM,
  sanitizePetName,
  type BrainProviderChoice,
  type ChatOpensWith,
  type PetSize,
  type Quality,
  type ReducedMotion,
  type Settings,
  type Speed,
  type VoiceMode,
} from '../../shared/settings.js';
import { DEFAULT_PANE, NAV_GROUPS, SETTINGS_PANES, isSettingsPane, navGroupOf } from '../../shared/settings-panes.js';
import { BTW_FREQUENCY_LABELS, BTW_KIND_LABELS, type WatchSettings } from '../../shared/watch/settings.js';
import type { UpdateState } from '../../shared/updates.js';
import { BTW_FREQUENCIES, BTW_KINDS, type BtwFrequency } from '../../shared/watch/types.js';
import { PET_COLORS } from '../../shared/pet-colors.js';
import { defaultPetName, getSpecies } from '../../shared/species/index.js';
import { initGallery } from './gallery.js';
import { licenceLabel } from '../../shared/codex-pet.js';
import { AT_CAP_TOOLTIP, LAST_PET_TOOLTIP } from '../../shared/household/pets-actions.js';
import { Pet3D } from '../overlay/pet3d.js';
import { MENU_SECTIONS, menuSelection, toggleMenuSection } from '../../shared/menu-sections.js';
import { initHome } from './home.js';
import { initSupport } from './support.js';
import { initReport, type ReportPane } from './report.js';
import { installRowIcons } from './row-icons.js';
import { renderStream, wireStream } from './stream.js';
import { renderSeasons } from './seasons.js';
import { initScrapbook } from './scrapbook.js';
import { initFriends, renderFriends } from './friends.js';
import { addSavedColor, isCustomChoice, removeSavedColor, type CustomColor, type PetColorChoice } from '../../shared/pet-palette.js';
import { createColorPicker, customLabel, type ColorPicker } from '../shared/color-picker.js';
import { initWardrobe, renderWardrobe } from './wardrobe.js';
import { initMyPet } from './my-pet.js';
import { initAgentHooks } from './agent-hooks.js';
import { rowMatches } from '../../shared/den-search.js';
import { screenFromValue, screenSelect } from '../../shared/screens.js';
import { PHRASE_RATES, PHRASE_RATE_LABELS, type PhraseRate } from '../../shared/lyrebird/mimic.js';

const api = window.perchSettings;

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
};

let snap: SettingsSnapshot | null = null;
/** Den › Coding agents › Answer from Perch (re-read when the pane opens: the file can change outside Perch) */
let agentHooksPane: { refresh(): void } | null = null;

/** species id of a pack: the procedural model, else the pack id */
function speciesOf(pack: PackInfo): string {
  const m = pack.manifest;
  return m.type === 'procedural' ? (m.model ?? m.id) : m.id;
}

// ============================================================================
// Sidebar: panes, search, keyboard
// ============================================================================

const ICONS: Record<string, { bg: string; svg: string }> = {
  home: { bg: '#e2672b', svg: '<path d="M2 7L7 2.5 12 7v5H8.5V9h-3v3H2z" fill="currentColor"/>' },
  scrapbook: { bg: '#be3455', svg: '<rect x="1.5" y="3.5" width="11" height="8" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="7" cy="7.5" r="2" fill="currentColor"/><path d="M4.5 3.5l1-1.5h3l1 1.5" fill="currentColor"/>' },
  menubar: { bg: '#4b5563', svg: '<rect x="1.5" y="2" width="11" height="2.2" rx=".6" fill="currentColor"/><rect x="5" y="5.5" width="6.5" height="6.5" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.4"/>' },
  pets: { bg: '#d9772b', svg: '<circle cx="4.6" cy="5" r="2.1" fill="currentColor"/><circle cx="9.6" cy="5.6" r="1.8" fill="currentColor"/><path d="M1 12a3.6 3.6 0 0 1 7.2 0zM6.7 12a2.95 3 0 0 1 5.9 0z" fill="currentColor"/>' },
  gallery: { bg: '#be3455', svg: '<rect x="1.5" y="2" width="11" height="10" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="5" cy="5.6" r="1.2" fill="currentColor"/><path d="M2.5 11l3.2-3.2 2 2 1.6-1.6 2.2 2.3z" fill="currentColor"/>' },
  wardrobe: { bg: '#8e5bd6', svg: '<path d="M7 1.6 L10.6 10.4 H3.4 Z" fill="currentColor"/><rect x="2" y="10" width="10" height="2" rx="1" fill="currentColor"/><circle cx="7" cy="1.8" r="1.3" fill="currentColor"/>' },
  pet: { bg: '#ff9446', svg: '<path d="M3 6l2-3 2 3h2l2-3 2 3v3a5 5 0 0 1-10 0z" fill="currentColor"/>' },
  tricks: { bg: '#ffb224', svg: '<path d="M7 1l1.6 3.6L12.5 5l-2.8 2.6.8 3.9L7 9.6l-3.5 1.9.8-3.9L1.5 5l3.9-.4z" fill="currentColor"/>' },
  relief: { bg: '#ff8296', svg: '<path d="M7 12.5S1.5 9 1.5 5.2A2.8 2.8 0 0 1 7 4a2.8 2.8 0 0 1 5.5 1.2C12.5 9 7 12.5 7 12.5z" fill="currentColor"/>' },
  feeding: { bg: '#e2672b', svg: '<path d="M3 8a4 4 0 0 1 8 0v1H3z M2 10h10v1.5H2z" fill="currentColor"/>' },
  chat: { bg: '#4b3a8f', svg: '<path d="M2 3h10v6H6l-3 2.5V9H2z" fill="currentColor"/>' },
  brain: { bg: '#2a1f61', svg: '<circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="7" cy="7" r="1.5" fill="currentColor"/>' },
  agents: { bg: '#0f766e', svg: '<path d="M2 3h10v8H2z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M4 6l2 1.5L4 9M7 9h3" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round"/>' },
  privacy: { bg: '#be3455', svg: '<path d="M7 1.5l4.5 1.8v3.4c0 2.8-1.9 5-4.5 5.8-2.6-.8-4.5-3-4.5-5.8V3.3z" fill="currentColor"/>' },
  stream: { bg: '#7c3aed', svg: '<rect x="1.5" y="3" width="11" height="7.5" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="7" cy="6.75" r="1.7" fill="currentColor"/><path d="M5 12.5h4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>' },
  sounds: { bg: '#c2410c', svg: '<path d="M2 5.5h2.5L8 2.5v9L4.5 8.5H2z" fill="currentColor"/><path d="M9.5 5a2.5 2.5 0 0 1 0 4" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round"/>' },
  behaviour: { bg: '#2f3f68', svg: '<circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M7 4v3l2 1.5" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linecap="round"/>' },
  report: { bg: '#b45309', svg: '<path d="M7 3.2a2.3 2.3 0 0 1 2.3 2.3v4a2.3 2.3 0 0 1-4.6 0v-4A2.3 2.3 0 0 1 7 3.2z" fill="currentColor"/><path d="M5.3 3.4L4 2M8.7 3.4L10 2M4.7 6.5H2.2M9.3 6.5h2.5M4.7 9H2.4M9.3 9h2.3" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>' },
  support: { bg: '#d63a6a', svg: '<path d="M7 12.2S1.8 8.9 1.8 5.3A2.7 2.7 0 0 1 7 4.1a2.7 2.7 0 0 1 5.2 1.2C12.2 8.9 7 12.2 7 12.2z" fill="currentColor"/>' },
  about: { bg: '#5f6572', svg: '<circle cx="7" cy="7" r="5.2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M7 6.2v3.5M7 4.4v.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>' },
};

const nav = $('nav');
let activePane = DEFAULT_PANE;
/** Den › Report a bug (set once the panes are wired, below) */
let reportPane: ReportPane | null = null;

const NAV_OPEN_KEY = 'perch.nav.open';
function loadNavOpen(): Set<string> {
  try {
    const v = JSON.parse(localStorage.getItem(NAV_OPEN_KEY) ?? 'null') as unknown;
    if (Array.isArray(v)) return new Set(v.filter((x): x is string => typeof x === 'string'));
  } catch {
    /* default below */
  }
  return new Set(NAV_GROUPS.filter((g) => g.open).map((g) => g.id));
}
const navOpen = loadNavOpen();
function setGroupOpen(id: string, open: boolean, remember = true): void {
  const g = nav.querySelector<HTMLElement>(`.nav-group[data-group="${id}"]`);
  if (!g) return;
  g.classList.toggle('open', open);
  g.querySelector('.nav-group-head')?.setAttribute('aria-expanded', String(open));
  if (!remember) return;
  if (open) navOpen.add(id);
  else navOpen.delete(id);
  try {
    localStorage.setItem(NAV_OPEN_KEY, JSON.stringify([...navOpen]));
  } catch {
    /* private mode: fine */
  }
}

function navButton(p: (typeof SETTINGS_PANES)[number]): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = 'nav-item';
  b.type = 'button';
  b.role = 'option';
  b.dataset.pane = p.id;
  b.tabIndex = -1;
  const icon = document.createElement('span');
  icon.className = 'icon';
  icon.style.background = ICONS[p.id]?.bg ?? '#888';
  icon.innerHTML = `<svg viewBox="0 0 14 14" aria-hidden="true">${ICONS[p.id]?.svg ?? ''}</svg>`;
  const label = document.createElement('span');
  label.className = 'nav-label';
  label.textContent = p.label;
  const count = document.createElement('span');
  count.className = 'count';
  count.hidden = true;
  b.append(icon, label, count);
  b.addEventListener('click', () => showPane(p.id, true));
  return b;
}

/** The sidebar: panes in collapsible groups (NAV_GROUPS); the open groups are remembered. */
function buildNav(): void {
  const byId = new Map(SETTINGS_PANES.map((p) => [p.id, p]));
  nav.replaceChildren(
    ...NAV_GROUPS.map((g) => {
      const box = document.createElement('div');
      box.className = 'nav-group';
      box.dataset.group = g.id;
      const head = document.createElement('button');
      head.type = 'button';
      head.className = 'nav-group-head';
      head.tabIndex = -1;
      head.innerHTML = '<span class="chev" aria-hidden="true">›</span>';
      head.append(document.createTextNode(g.label));
      head.addEventListener('click', () => setGroupOpen(g.id, !box.classList.contains('open')));
      const items = document.createElement('div');
      items.className = 'nav-group-items';
      for (const id of g.panes) {
        const p = byId.get(id);
        if (p) items.append(navButton(p));
      }
      box.append(head, items);
      return box;
    }),
  );
  for (const g of NAV_GROUPS) setGroupOpen(g.id, navOpen.has(g.id), false);
  nav.tabIndex = 0;
  for (const p of SETTINGS_PANES) {
    const head = document.querySelector<HTMLElement>(`.pane[data-pane="${p.id}"] .blurb`);
    if (head) head.textContent = p.blurb;
  }
}

/**
 * The AI brain pane needs a provider scan. Main no longer scans at startup while Smart replies is off (detection is
 * on demand), so the pane asks once per window; the Rescan button forces a new one.
 */
let brainScanRequested = false;
function ensureBrainsScanned(): void {
  if (brainScanRequested || !snap || snap.brains.length > 0) return;
  brainScanRequested = true;
  $('brainStatus').textContent = 'Scanning…';
  void api
    .rescanBrains()
    .then((r) => r && render(r))
    .catch(() => undefined);
}

/** The Ollama model row's help line: the auto pick, the "choose a small model" ask, or a warning for a big choice. */
function ollamaModelHelp(b: ProviderStatus, explicit: string | undefined): string {
  const cap = formatModelSize(OLLAMA_MAX_AUTO_BYTES);
  if (explicit) {
    if (!providerUsable(b, explicit)) return `${explicit} is not pulled in Ollama. Choose a small model (under ${cap}).`;
    const size = b.modelSizes?.[explicit] ?? Object.entries(b.modelSizes ?? {}).find(([k]) => k.replace(/:latest$/, '') === explicit.replace(/:latest$/, ''))?.[1];
    if (size !== undefined && size > OLLAMA_MAX_AUTO_BYTES) return `Warning: ${explicit} (${formatModelSize(size)}) may freeze this computer; pick one under ${cap}.`;
    return `Using ${explicit}${size !== undefined ? ` (${formatModelSize(size)})` : ''}.`;
  }
  return b.autoModel ? `Default: ${b.autoModel}` : `Choose a small model (under ${cap}).`;
}

function ollamaModelWarn(b: ProviderStatus, explicit: string | undefined): boolean {
  return ollamaModelHelp(b, explicit).startsWith('Warning') || (!explicit && !b.autoModel) || (!!explicit && !providerUsable(b, explicit));
}

function showPane(id: string, remember = false): void {
  if (!isSettingsPane(id)) id = DEFAULT_PANE;
  activePane = id;
  for (const el of document.querySelectorAll<HTMLElement>('.pane')) el.hidden = el.dataset.pane !== id;
  for (const b of nav.querySelectorAll<HTMLButtonElement>('.nav-item')) b.setAttribute('aria-selected', String(b.dataset.pane === id));
  const grp = navGroupOf(id);
  if (grp && !navOpen.has(grp.id)) setGroupOpen(grp.id, true);
  $('panes').scrollTop = 0;
  if (id === 'agents') agentHooksPane?.refresh();
  if (remember) api.setPane(id);
  home?.sync();
  // the Pet preview only animates on its own pane: start it on the way in (it was blank when the Den opened on
  // Home, the usual case), stop it on the way out
  resumePreview();
  if (id === 'report') reportPane?.shown();
  if (id === 'brain') ensureBrainsScanned();
  if (id === 'privacy') void refreshPrivacyStatus();
  if (id === 'scrapbook') scrapbook?.refresh();
}

/** Privacy pane: whether the watch can see the mic and camera (from the same state the popover shows). */
async function refreshPrivacyStatus(): Promise<void> {
  const h = await api.home().catch(() => null);
  const p = h?.menu.privacy;
  if (!p) return;
  $('privacyStatus').textContent = !p.alerts
    ? 'Off. Turn on mic and camera alerts above.'
    : p.note || `Watching, on this computer only. Mic ${p.mic ? 'live' : 'off'}, camera ${p.camera ? 'live' : 'off'}.`;
  $('privacyKeepwatch').hidden = !p.keepwatch;
}

/** Rows (and card grid / hints) carry data-k keywords; label and help text count too. */
function rowText(el: HTMLElement): string {
  return `${el.dataset.k ?? ''} ${el.textContent ?? ''}`.toLowerCase();
}

function applySearch(q: string): void {
  const query = q.trim().toLowerCase();
  const counts = new Map<string, number>();
  for (const pane of document.querySelectorAll<HTMLElement>('.pane')) {
    const id = pane.dataset.pane!;
    let n = 0;
    const items = pane.querySelectorAll<HTMLElement>('.row, .row-plain, .hint, .kofi-hero, .help-tile');
    for (const el of items) {
      const hit = rowMatches(rowText(el), query);
      el.classList.toggle('hidden-by-search', !hit);
      if (hit && query && el.classList.contains('row')) n++;
      if (hit && query && (el.classList.contains('row-plain') || el.classList.contains('kofi-hero') || el.classList.contains('help-tile'))) n++;
    }
    // groups and headings with nothing left are hidden too
    for (const g of pane.querySelectorAll<HTMLElement>('.group')) {
      const any = [...g.querySelectorAll<HTMLElement>('.row')].some((r) => !r.classList.contains('hidden-by-search'));
      g.classList.toggle('hidden-by-search', !!query && !any);
    }
    for (const h of pane.querySelectorAll<HTMLElement>('h2')) {
      let next = h.nextElementSibling as HTMLElement | null;
      const vis = next && !next.classList.contains('hidden-by-search');
      h.classList.toggle('hidden-by-search', !!query && !vis);
    }
    const petTop = pane.querySelector<HTMLElement>('.pet-top');
    if (petTop) petTop.hidden = !!query && ![...petTop.querySelectorAll('.row')].some((r) => !r.classList.contains('hidden-by-search'));
    counts.set(id, n);
  }
  let total = 0;
  for (const b of nav.querySelectorAll<HTMLButtonElement>('.nav-item')) {
    const n = counts.get(b.dataset.pane!) ?? 0;
    total += n;
    const c = b.querySelector<HTMLElement>('.count')!;
    c.hidden = !query || n === 0;
    c.textContent = String(n);
    b.classList.toggle('dim', !!query && n === 0);
  }
  nav.classList.toggle('searching', !!query); // every group shows while searching
  const none = $('no-results');
  none.hidden = !query || total > 0;
  $('no-results-q').textContent = q.trim();
  if (query && total > 0 && (counts.get(activePane) ?? 0) === 0) {
    const first = SETTINGS_PANES.find((p) => (counts.get(p.id) ?? 0) > 0);
    if (first) showPane(first.id);
  }
  for (const el of document.querySelectorAll<HTMLElement>('.pane')) el.hidden = el.dataset.pane !== activePane || (!!query && total === 0);
}

const search = $<HTMLInputElement>('search');
search.addEventListener('input', () => applySearch(search.value));
search.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    search.value = '';
    applySearch('');
  }
  if (e.key === 'ArrowDown') {
    nav.focus();
    e.preventDefault();
  }
});
nav.addEventListener('keydown', (e) => {
  const ids = NAV_GROUPS.flatMap((g) => g.panes);
  const i = ids.indexOf(activePane);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const j = e.key === 'ArrowDown' ? Math.min(ids.length - 1, i + 1) : Math.max(0, i - 1);
    showPane(ids[j], true);
    e.preventDefault();
  } else if (e.key === 'Home' || e.key === 'End') {
    showPane(e.key === 'Home' ? ids[0] : ids[ids.length - 1], true);
    e.preventDefault();
  } else if (e.key === 'Enter' || e.key === ' ') {
    const first = document.querySelector<HTMLElement>(`.pane[data-pane="${activePane}"] input, .pane[data-pane="${activePane}"] button, .pane[data-pane="${activePane}"] select`);
    first?.focus();
    e.preventDefault();
  }
});
window.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
    search.focus();
    search.select();
    e.preventDefault();
  }
});

// ============================================================================
// Pet preview: sprite sheet loop, or a live 3D rig
// ============================================================================

const previewCanvas = $<HTMLCanvasElement>('preview');
const previewCtx = previewCanvas.getContext('2d')!;
const preview3dCanvas = $<HTMLCanvasElement>('preview3d');
let previewImg: HTMLImageElement | null = null;
let previewPack: PackInfo | null = null;
let previewColor: PetColorChoice | undefined;
let previewFrame = 0;
let previewTimer: number | null = null;

const PREVIEW_FPS = 20;
let pet3d: Pet3D | null = null;
let pet3dTimer: number | null = null;
let pet3dLast = 0;
const pose3d: Parameters<Pet3D['setPose']>[0] = { anim: 'idle', facing: 1, glance: { x: 0, y: 0 }, squish: 0, squishPoint: null, pet: 0, breath: 0, dizzy: 0, tempo: 1, micro: [] };
let blinkAt = 0;

function previewSize(): number {
  return window.innerWidth <= 760 ? 160 : 200;
}

function stop3d(): void {
  if (pet3dTimer !== null) clearTimeout(pet3dTimer);
  pet3dTimer = null;
  pet3dLast = 0;
}

function tick3d(): void {
  pet3dTimer = null;
  if (!pet3d || document.hidden || previewCanvas.hidden === false || activePane !== 'pet') return;
  const now = performance.now();
  const dt = pet3dLast ? Math.min(0.1, (now - pet3dLast) / 1000) : 1 / PREVIEW_FPS;
  pet3dLast = now;
  const t = now / 1000;
  pose3d.glance = { x: Math.sin(t * 0.6) * 0.5, y: Math.cos(t * 0.45) * 0.25 };
  pose3d.micro = [];
  if (now >= blinkAt) {
    pose3d.micro = ['blink'];
    blinkAt = now + 2500 + Math.random() * 4000;
  }
  pet3d.setPose(pose3d);
  pet3d.frame(dt);
  pet3dTimer = window.setTimeout(tick3d, 1000 / PREVIEW_FPS);
}

function start3d(): void {
  if (pet3dTimer === null) tick3d();
}

function load3d(pack: PackInfo, color: PetColorChoice | undefined): void {
  if (!pet3d) {
    try {
      pet3d = new Pet3D(preview3dCanvas, 'high');
    } catch {
      preview3dCanvas.hidden = true; // no WebGL: the card thumbnails still show the pet
      return;
    }
    pet3d.setSize(previewSize(), previewSize());
  }
  const p = pet3d;
  void p.load(pack, color).then(() => {
    if (previewPack !== pack) return;
    renderColors();
    start3d();
  });
}

function loadPreview(pack: PackInfo, color: PetColorChoice | undefined): void {
  const samePack = previewPack?.manifest.id === pack.manifest.id;
  if (samePack && JSON.stringify(color) === JSON.stringify(previewColor)) return;
  const prevPack = previewPack;
  previewPack = pack;
  previewColor = color;
  if (pack.manifest.type !== 'sprite') {
    if (previewTimer !== null) clearTimeout(previewTimer);
    previewTimer = null;
    previewImg = null;
    previewCanvas.hidden = true;
    preview3dCanvas.hidden = false;
    if (samePack && pet3d) {
      pet3d.setColor(color ?? pet3d.colors()[0]?.id ?? 'default');
      renderColors();
    } else load3d(pack, color);
    return;
  }
  stop3d();
  preview3dCanvas.hidden = true;
  previewCanvas.hidden = false;
  // painted art (a Codex pet) is drawn smoothly and keeps its shape; pixel art stays crisp
  previewCanvas.style.imageRendering = pack.manifest.smooth ? 'auto' : '';
  previewCanvas.style.objectFit = pack.manifest.smooth ? 'contain' : '';
  renderColors();
  if (samePack && prevPack) return;
  previewImg = null;
  const img = new Image();
  img.onload = () => {
    if (previewPack !== pack) return;
    previewImg = img;
    previewFrame = 0;
    drawPreview();
  };
  img.src = pack.sheetUrl;
}

function drawPreview(): void {
  if (previewTimer !== null) clearTimeout(previewTimer);
  previewTimer = null;
  const pack = previewPack;
  const img = previewImg;
  if (!pack || !img || document.hidden || activePane !== 'pet') return;
  const m = pack.manifest;
  const a = m.animations?.idle;
  if (!a) return;
  const fw = m.frameWidth ?? 64;
  const fh = m.frameHeight ?? 64;
  if (previewCanvas.width !== fw) previewCanvas.width = fw;
  if (previewCanvas.height !== fh) previewCanvas.height = fh;
  previewCtx.imageSmoothingEnabled = false;
  previewCtx.clearRect(0, 0, fw, fh);
  previewCtx.drawImage(img, (previewFrame % a.frames) * fw, a.row * fh, fw, fh, 0, 0, fw, fh);
  previewFrame++;
  previewTimer = window.setTimeout(drawPreview, 1000 / a.fps);
}

function resumePreview(): void {
  if (document.hidden || activePane !== 'pet') {
    stop3d();
    if (previewTimer !== null) clearTimeout(previewTimer);
    previewTimer = null;
  } else if (previewPack?.manifest.type === 'sprite') drawPreview();
  else start3d();
}
document.addEventListener('visibilitychange', resumePreview);
window.addEventListener('resize', () => pet3d?.setSize(previewSize(), previewSize()));

/** Round colour chips under the preview (from the loaded rig, else the shared table), saved custom swatches, "+". */
function renderColors(): void {
  const root = $('colors');
  const s = snap?.settings;
  const pack = previewPack;
  const colorRow = $('colorName').closest('.row') as HTMLElement;
  const customBox = $('customColor');
  if (!s || !pack || pack.manifest.type === 'sprite') {
    root.replaceChildren();
    root.hidden = true;
    colorRow.hidden = true;
    customBox.hidden = true;
    return;
  }
  const fromRig = pet3d?.colors() ?? [];
  const presets = fromRig.length > 1 ? fromRig : (PET_COLORS[speciesOf(pack)] ?? []);
  root.hidden = false;
  colorRow.hidden = false;
  const id = pack.manifest.id;
  const choice = s.petColors[id];
  const custom = isCustomChoice(choice) ? choice.custom : null;
  const current = typeof choice === 'string' ? choice : choice === undefined ? presets[0]?.id : undefined;
  $('colorName').textContent = custom ? customLabel(custom) : (presets.find((c) => c.id === current)?.name ?? current ?? '');
  const chip = (bg: string, name: string, checked: boolean, onClick: () => void) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.role = 'radio';
    b.title = name;
    b.setAttribute('aria-label', name);
    b.setAttribute('aria-checked', String(checked));
    b.style.background = bg;
    b.addEventListener('click', onClick);
    return b;
  };
  const same = (a: CustomColor, b: CustomColor | null) => !!b && a.body === b.body && a.belly === b.belly && a.markings === b.markings && a.eyes === b.eyes;
  const saved = s.savedColors[id] ?? [];
  const chips: HTMLElement[] = presets.map((c) => chip(chipColor(speciesOf(pack), c.id, c.name), c.name, c.id === current, () => set({ petColors: { ...s.petColors, [id]: c.id } })));
  saved.forEach((c, i) => {
    const b = chip(c.body, `Saved · ${c.body}`, same(c, custom), () => set({ petColors: { ...s.petColors, [id]: { custom: c } } }));
    b.classList.add('saved-dot');
    const x = document.createElement('span');
    x.className = 'x';
    x.textContent = '✕';
    x.setAttribute('role', 'button');
    x.setAttribute('aria-label', 'Remove this swatch');
    x.addEventListener('click', (e) => {
      e.stopPropagation();
      set({ savedColors: { ...s.savedColors, [id]: removeSavedColor(saved, i) } });
    });
    b.append(x);
    chips.push(b);
  });
  if (custom && !saved.some((c) => same(c, custom))) chips.push(chip(custom.body, customLabel(custom), true, () => undefined));
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'chip add-dot';
  add.textContent = '+';
  add.title = 'Custom colour';
  add.setAttribute('aria-label', 'Custom colour');
  add.setAttribute('aria-expanded', String(!customBox.hidden));
  add.addEventListener('click', () => {
    customBox.hidden = !customBox.hidden;
    renderColors();
  });
  chips.push(add);
  root.replaceChildren(...chips);
  // the picker itself lives beside the preview and survives re-renders
  if (!customBox.hidden) {
    const initial = custom ?? { body: chipColor(speciesOf(pack), current ?? '', presets.find((c) => c.id === current)?.name ?? '') };
    const safe = initial.body.startsWith('#') ? initial : { body: '#f0953c' };
    if (!denPicker || denPickerFor !== id) {
      denPickerFor = id;
      denPicker = createColorPicker({
        species: speciesOf(pack),
        initial: safe,
        onChange: (c, live) => {
          // the live preview follows the drag at once; the setting (and the desktop pet) at most ~8 times a second
          pet3d?.setColor({ custom: c });
          persistCustom(id, c, live);
        },
        onSave: (c) => {
          const cur = snap?.settings;
          if (cur) set({ petColors: { ...cur.petColors, [id]: { custom: c } }, savedColors: { ...cur.savedColors, [id]: addSavedColor(cur.savedColors[id] ?? [], c) } });
        },
      });
      customBox.replaceChildren(denPicker.el);
    } else denPicker.set(safe, speciesOf(pack));
  }
}

let denPicker: ColorPicker | null = null;
let denPickerFor = '';
let persistTimer: number | null = null;
let persistColor: CustomColor | null = null;
function persistCustom(id: string, c: CustomColor, live: boolean): void {
  persistColor = c;
  const write = () => {
    persistTimer = null;
    const cur = snap?.settings;
    if (cur && persistColor) set({ petColors: { ...cur.petColors, [id]: { custom: persistColor } } });
  };
  if (!live) {
    if (persistTimer !== null) clearTimeout(persistTimer);
    write();
  } else if (persistTimer === null) persistTimer = window.setTimeout(write, 120);
}

/** A representative swatch colour for a preset: the table's hex when it has one, else a hue from the name. */
function chipColor(species: string, id: string, name: string): string {
  const entry = (PET_COLORS[species] ?? []).find((c) => c.id === id) as { hex?: string; swatch?: string } | undefined;
  if (entry?.swatch) return entry.swatch;
  if (entry?.hex) return entry.hex;
  const known: Record<string, string> = {
    orange: '#ff9446', ginger: '#ff9446', apricot: '#ff9446', black: '#2a2a2e', white: '#f3f4f6', cream: '#fff1de', grey: '#8d939e', gray: '#8d939e',
    brown: '#8a5a3a', tan: '#c9a06a', green: '#5faa5a', blue: '#4a79d9', pink: '#ff8296', purple: '#8a62d9', yellow: '#ffb224', red: '#d8433a',
    teal: '#0f766e', lilac: '#b79be0', mint: '#7fd3b5', sand: '#e9be8e', silver: '#c4c8d2', gold: '#e0a925', calico: '#e9b06a', tabby: '#b9834a',
  };
  const low = `${id} ${name}`.toLowerCase();
  for (const [k, v] of Object.entries(known)) if (low.includes(k)) return v;
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `hsl(${h} 55% 55%)`;
}

// ============================================================================
// Rendering
// ============================================================================

function set(partial: Partial<Settings>): void {
  void api.set(partial).then((next) => next && render(next));
}
function setWatch(patch: Partial<WatchSettings>): void {
  const s = snap?.settings;
  if (s) set({ watch: { ...s.watch, ...patch } });
}

function renderPets(next: SettingsSnapshot): void {
  const s = next.settings;
  const grid = $('pets');
  grid.replaceChildren(
    ...next.packs.map((p) => {
      const card = document.createElement('div');
      card.className = 'card';
      card.role = 'radio';
      card.tabIndex = 0;
      card.setAttribute('aria-checked', String(p.manifest.id === s.petId));
      const thumb = document.createElement('div');
      thumb.className = 'thumb';
      if (p.portraitUrl) {
        const img = document.createElement('img');
        img.src = p.portraitUrl;
        img.alt = '';
        img.decoding = 'async';
        thumb.append(img);
      } else if (p.manifest.type === 'sprite' && p.sheetUrl) {
        thumb.append(spriteThumb(p));
      } else {
        thumb.innerHTML = '<svg class="placeholder" viewBox="0 0 14 14" aria-hidden="true"><path d="M3 6l2-3 2 3h2l2-3 2 3v3a5 5 0 0 1-10 0z" fill="currentColor"/></svg>';
      }
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = s.petNames[p.manifest.id] ?? defaultPetName(speciesOf(p), p.manifest.name);
      const species = document.createElement('span');
      species.className = 'species';
      const kind = p.manifest.type === 'sprite' ? '2D' : '3D';
      species.textContent = p.builtIn ? `${speciesOf(p)} · ${kind}` : `imported · ${kind}`;
      card.title = p.manifest.name;
      const credit = !p.builtIn ? creditLine(p) : null;
      if (credit) {
        // an imported pet with a licence (a Codex pet, a gallery pack): who made it and on what terms
        species.textContent = credit.line;
        card.title = credit.title;
      }
      card.append(thumb, name, species);
      if (!p.builtIn) {
        const rm = document.createElement('button');
        rm.className = 'danger remove';
        rm.type = 'button';
        rm.textContent = 'Remove';
        rm.addEventListener('click', (e) => {
          e.stopPropagation();
          if (confirm(`Remove "${p.manifest.name}"? This deletes its folder from the pets directory.`)) void api.removePack(p.manifest.id).then((r) => r && render(r));
        });
        card.append(rm);
      }
      const pick = () => {
        if (p.manifest.id !== s.petId) set({ petId: p.manifest.id });
      };
      card.addEventListener('click', pick);
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          pick();
          e.preventDefault();
        }
      });
      return card;
    }),
  );
  const current = next.packs.find((p) => p.manifest.id === s.petId) ?? next.packs[0];
  if (current) {
    loadPreview(current, s.petColors[current.manifest.id]);
    renderColors();
    const nameInput = $<HTMLInputElement>('petName');
    if (document.activeElement !== nameInput) nameInput.value = s.petNames[current.manifest.id] ?? '';
    nameInput.placeholder = defaultPetName(speciesOf(current), current.manifest.name);
    const cm = current.manifest;
    $('petHint').textContent =
      !current.builtIn && cm.origin?.kind === 'codex'
        ? `${s.petNames[cm.id] ?? cm.name} is a Codex pet${cm.author ? ` by ${cm.author}` : ''}${cm.licence ? ` (${licenceLabel(cm.licence)})` : ''}.`
        : `${s.petNames[cm.id] ?? defaultPetName(speciesOf(current), cm.name)} is ${cm.type === 'sprite' ? 'a 2D sprite pet' : `a 3D ${speciesOf(current)}`}${current.builtIn ? '' : ' you imported'}.`;
  }
}

/** "by Flamur Maliqi · CC BY 4.0" and a tooltip with the full licence, for an imported pet that carries one. */
function creditLine(p: PackInfo): { line: string; title: string } | null {
  const m = p.manifest;
  if (!m.licence) return null;
  const by = m.author ? `by ${m.author}` : 'imported';
  const from = m.origin?.kind === 'codex' ? 'Codex pet' : 'Imported pet';
  return { line: `${by} · ${licenceLabel(m.licence)}`, title: `${m.name}\n${from}${m.author ? ` by ${m.author}` : ''}\nLicence: ${m.licence}${m.source ? `\n${m.source}` : ''}` };
}

/** The idle frame of a sprite sheet, as a small canvas (for 2D pets without a rendered portrait). */
function spriteThumb(p: PackInfo): HTMLCanvasElement {
  const c = document.createElement('canvas');
  const m = p.manifest;
  const fw = m.frameWidth ?? 64;
  const fh = m.frameHeight ?? 64;
  c.width = fw;
  c.height = fh;
  if (m.smooth) c.classList.add('smooth');
  const img = new Image();
  img.onload = () => {
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = !!m.smooth;
    const a = m.animations?.idle;
    ctx.drawImage(img, 0, (a?.row ?? 0) * fh, fw, fh, 0, 0, fw, fh);
  };
  img.src = p.sheetUrl;
  return c;
}

function render(next: SettingsSnapshot): void {
  const first = snap === null;
  snap = next;
  const s = next.settings;
  document.body.dataset.platform = next.platform;
  // fixed shortcuts in the Den's text, as this OS writes them (⌃⌥T on macOS)
  if (first) for (const k of document.querySelectorAll<HTMLElement>('kbd[data-accel]')) k.textContent = accelLabel(k.dataset.accel!, next.platform);
  // words that differ on a Mac (Option-click, not Alt-click)
  if (first && next.platform === 'darwin') for (const el of document.querySelectorAll<HTMLElement>('[data-mac]')) el.textContent = el.dataset.mac!;
  $('version').textContent = `v${next.version}`;
  $('aboutVersion').textContent = `Version ${next.version}`;
  $('updates-version').textContent = next.version;
  $<HTMLInputElement>('updateChannel').checked = s.updateChannel === 'beta';
  if (first) showPane(next.pane);

  renderPets(next);
  renderStream(next);
  home.onSnapshot(next);
  support.onSnapshot(next);
  renderMenuSections(s);

  // tricks & tap
  const tap = $<HTMLSelectElement>('tapDoes');
  tap.replaceChildren(new Option('Random trick', 'random'), ...next.tricks.map((t) => new Option(t.name, t.id)));
  tap.value = s.tapDoes;
  const tricks = $('tricks');
  tricks.replaceChildren(
    ...next.tricks.filter((t) => !t.menuOnly).map((t) => {
      const l = document.createElement('label');
      l.className = 'row';
      l.dataset.k = `trick ${t.id}`;
      const text = document.createElement('div');
      text.className = 'text';
      const label = document.createElement('span');
      label.className = 'label';
      label.textContent = t.name;
      const help = document.createElement('span');
      help.className = 'help';
      help.textContent = t.description;
      text.append(label, help);
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'switch';
      cb.role = 'switch';
      cb.checked = !s.disabledTricks.includes(t.id);
      cb.addEventListener('change', () => {
        const off = new Set(s.disabledTricks);
        if (cb.checked) off.delete(t.id);
        else off.add(t.id);
        set({ disabledTricks: [...off] });
      });
      l.append(text, cb);
      return l;
    }),
  );

  // switches
  for (const key of BOOL_KEYS) $<HTMLInputElement>(key).checked = s[key];
  renderWindowPerch(next);
  renderScreen(next);
  $('fullscreen-row').hidden = next.platform !== 'darwin';
  $<HTMLInputElement>('idleToSleepMinutes').value = String(s.idleToSleepMinutes);
  // "Fall asleep after" only matters while Sleep when idle is on; with it off the pet stays awake (except in quiet hours)
  $<HTMLInputElement>('idleToSleepMinutes').disabled = !s.sleepWhenIdle;
  $('idleToSleepRow').hidden = !s.sleepWhenIdle;
  renderSeasons(s, set);
  const vol = $<HTMLInputElement>('soundVolume');
  if (document.activeElement !== vol) vol.value = String(Math.round(s.soundVolume * 100));
  vol.disabled = !s.sounds;
  $('soundVolumeOut').textContent = `${Math.round(s.soundVolume * 100)}%`;
  $<HTMLInputElement>('stretchIntervalMinutes').value = String(s.stretchIntervalMinutes);
  $<HTMLInputElement>('breakReminders').checked = effectiveBreakReminders(s);
  $<HTMLInputElement>('stretchIntervalMinutes').disabled = !effectiveBreakReminders(s);
  renderSeg($('attention'), ATTENTION_LEVELS, (v) => ATTENTION_LABELS[v], s.attention, (v) => set({ attention: v as AttentionLevel }));
  $<HTMLInputElement>('socialEnabled').checked = s.social.enabled;
  $<HTMLInputElement>('socialBanter').checked = s.social.banter;
  $<HTMLInputElement>('socialBanter').disabled = !s.social.enabled;
  renderSeg($('socialFrequency'), SOCIAL_FREQUENCIES, (v) => SOCIAL_FREQUENCY_LABELS[v], s.social.frequency, (v) => set({ social: { ...s.social, frequency: v } }), () => !s.social.enabled);
  renderHousehold(next);
  renderWardrobe(next);
  renderFriends(next);
  myPet.onSnapshot(next);
  const quips = $<HTMLTextAreaElement>('quips');
  if (document.activeElement !== quips) quips.value = s.quips.join('\n');

  // segmented controls
  renderSeg($('size'), SIZES, (v) => SIZE_LABELS[v], s.size, (v) => set({ size: v as PetSize }));
  renderSeg($('speed'), SPEEDS, (v) => SPEED_LABELS[v], s.speed, (v) => set({ speed: v as Speed }));
  renderSeg($('temperament'), TEMPERS, (v) => TEMPER_LABELS[v], s.temperament, (v) => set({ temperament: v as Temper }));
  renderSeg($('quality'), QUALITIES, (v) => QUALITY_LABELS[v], s.quality, (v) => set({ quality: v as Quality }));
  renderSeg($('reducedMotion'), REDUCED_MOTION, (v) => REDUCED_MOTION_LABELS[v], s.reducedMotion, (v) => set({ reducedMotion: v as ReducedMotion }));
  renderSeg($('voiceMode'), VOICE_MODES, (v) => VOICE_MODE_LABELS[v], s.voiceMode, (v) => set({ voiceMode: v as VoiceMode }));
  renderSeg($('chatOpensWith'), CHAT_OPENS_WITH, (v) => CHAT_OPENS_WITH_LABELS[v], s.chatOpensWith, (v) => set({ chatOpensWith: v as ChatOpensWith }), () => !s.micEnabled);
  renderSeg($('lyrePhraseRate'), PHRASE_RATES, (v) => PHRASE_RATE_LABELS[v], s.lyrePhraseRate, (v) => set({ lyrePhraseRate: v as PhraseRate }));
  renderSeg($('cockatooPhraseRate'), PHRASE_RATES, (v) => PHRASE_RATE_LABELS[v], s.cockatooPhraseRate, (v) => set({ cockatooPhraseRate: v as PhraseRate }));
  renderSeg($('w-btwFrequency'), BTW_FREQUENCIES, (v) => BTW_FREQUENCY_LABELS[v], s.watch.btwFrequency, (v) => setWatch({ btwFrequency: v as BtwFrequency }));

  // quiet (DND) + quiet hours
  const now = Date.now();
  const quietOn = s.dndUntil !== null && s.dndUntil > now;
  $('dndStatus').textContent = quietOn
    ? `Quiet until ${new Date(s.dndUntil!).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`
    : 'Not quiet right now.';
  $<HTMLButtonElement>('dndOff').disabled = !quietOn;
  $<HTMLInputElement>('quietEnabled').checked = s.quietHours.enabled;
  for (const [id, v] of [
    ['quietStart', s.quietHours.start],
    ['quietEnd', s.quietHours.end],
  ] as const) {
    const el = $<HTMLInputElement>(id);
    if (document.activeElement !== el) el.value = v;
    el.disabled = !s.quietHours.enabled;
  }

  // AI brain
  const brains = next.brains;
  // usable = available and, for Ollama, a small (or explicitly chosen) model exists
  const available = brains.filter((b) => providerUsable(b, s.brainModels[b.id]));
  const providerLabel = (id: string): string => {
    if (id === 'auto') return `Auto${available.length ? ` (${available.map((b) => b.name).join(', ')})` : ''}`;
    const b = brains.find((x) => x.id === id);
    if (!b) return `${id} (not found)`;
    if (b.available && !providerUsable(b, s.brainModels[b.id])) return `${b.name} (choose a small model below)`;
    return b.available ? `${b.name}${b.detail ? ` — ${b.detail}` : ''}` : `${b.name} (not found)`;
  };
  const prov = $<HTMLSelectElement>('brainProvider');
  prov.replaceChildren(
    ...BRAIN_PROVIDERS.map((id) => {
      const o = new Option(providerLabel(id), id);
      o.disabled = id !== 'auto' && !brains.some((b) => b.id === id && b.available);
      return o;
    }),
  );
  prov.value = s.brainProvider;
  const models = $('brainModels');
  models.replaceChildren(
    ...brains.map((b) => {
      const row = document.createElement('div');
      row.className = 'row model-row';
      row.dataset.k = `model ${b.id} ${b.name}`;
      const text = document.createElement('div');
      text.className = 'text';
      const label = document.createElement('span');
      label.className = 'label';
      label.textContent = b.name;
      const help = document.createElement('span');
      help.className = 'help';
      help.textContent = !b.available ? 'Not found on this computer' : b.id === 'ollama' ? ollamaModelHelp(b, s.brainModels.ollama) : b.models?.[0] ? `Default: ${b.models[0]}` : 'Default model';
      if (b.id === 'ollama' && b.available && ollamaModelWarn(b, s.brainModels.ollama)) help.classList.add('warn');
      text.append(label, help);
      const input = document.createElement('input');
      input.type = 'text';
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.placeholder = 'default';
      input.value = s.brainModels[b.id] ?? '';
      input.disabled = !b.available;
      if (b.models?.length) {
        const dl = document.createElement('datalist');
        dl.id = `models-${b.id}`;
        dl.replaceChildren(...b.models.map((m) => new Option(m, m, false, false)));
        if (b.modelSizes) for (const o of Array.from(dl.options)) if (b.modelSizes[o.value] !== undefined) o.label = formatModelSize(b.modelSizes[o.value]);
        input.setAttribute('list', dl.id);
        row.append(dl);
      }
      input.addEventListener('change', () => {
        const v = input.value.trim().slice(0, 80);
        const nextModels = { ...s.brainModels };
        if (v) nextModels[b.id] = v;
        else delete nextModels[b.id];
        set({ brainModels: nextModels });
      });
      row.append(text, input);
      return row;
    }),
  );
  $<HTMLInputElement>('brainMaxPerHour').value = String(s.brainMaxPerHour);
  $('brainStatus').textContent = !s.smartReplies
    ? 'Off. The pet uses its own built-in lines.'
    : available.length
      ? `On, through ${s.brainProvider === 'auto' ? available[0].name : (brains.find((b) => b.id === s.brainProvider)?.name ?? s.brainProvider)}${
          s.brainProvider !== 'auto' && !providerUsable(brains.find((b) => b.id === s.brainProvider), s.brainModels[s.brainProvider])
            ? s.brainProvider === 'ollama' && brains.find((b) => b.id === 'ollama')?.available
              ? ' (choose a small model below, so built-in lines for now)'
              : ' (not available, so built-in lines for now)'
            : ''
        }.${s.kidMode ? ' Kid-safe filter on.' : ''}`
      : 'On, but no AI tool was found (claude, codex, gemini or ollama). Built-in lines for now.';

  // chat & voice
  $<HTMLInputElement>('micEnabled').checked = s.micEnabled;
  $<HTMLInputElement>('lyreCopyVoice').checked = s.lyreCopyVoice;
  $<HTMLInputElement>('cockatooCopyVoice').checked = s.cockatooCopyVoice;
  $('micShortcut').textContent = accelLabel(s.micShortcut, next.platform);
  const whisper = $<HTMLSelectElement>('whisperModel');
  whisper.replaceChildren(...WHISPER_MODELS.map((m) => new Option(WHISPER_LABELS[m] ?? m, m)));
  if (!WHISPER_MODELS.includes(s.whisperModel as (typeof WHISPER_MODELS)[number])) whisper.append(new Option(s.whisperModel, s.whisperModel));
  whisper.value = s.whisperModel;
  whisper.disabled = !s.micEnabled;
  $<HTMLInputElement>('conversationMode').checked = s.conversationMode;
  $<HTMLInputElement>('conversationMode').disabled = !s.micEnabled;

  // privacy & btw
  for (const k of WATCH_BOOL_KEYS) $<HTMLInputElement>(`w-${k}`).checked = s.watch[k];
  const btw = $('w-btw');
  btw.replaceChildren(
    ...BTW_KINDS.map((k) => {
      const l = document.createElement('label');
      l.className = 'row';
      l.dataset.k = `btw ${k} ${BTW_KIND_LABELS[k]}`;
      const text = document.createElement('div');
      text.className = 'text';
      const label = document.createElement('span');
      label.className = 'label';
      label.textContent = BTW_KIND_LABELS[k];
      text.append(label);
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'switch';
      cb.role = 'switch';
      cb.checked = s.watch.btw[k];
      cb.disabled = s.watch.btwFrequency === 'off';
      cb.addEventListener('change', () => setWatch({ btw: { ...s.watch.btw, [k]: cb.checked } }));
      l.append(text, cb);
      return l;
    }),
  );
  for (const [id, v] of [
    ['w-workdayStart', s.watch.workdayStart],
    ['w-workdayEnd', s.watch.workdayEnd],
  ] as const) {
    const el = $<HTMLInputElement>(id);
    if (document.activeElement !== el) el.value = v;
  }

  // about
  const login = $<HTMLInputElement>('launchAtLogin');
  login.checked = s.launchAtLogin;
  login.disabled = !next.launchAtLoginSupported;
  $('loginNote').textContent = !next.launchAtLoginSupported
    ? 'Available in the packaged app.'
    : next.platform === 'linux'
      ? 'Writes ~/.config/autostart/perch.desktop.'
      : 'Starts Perch when you sign in.';
  $('petsDir').textContent = next.userPetsDir;

  applySearch(search.value);
  resumePreview();
}

/** Menu bar pane: one switch per popover section, Keepwatch-style (fixed order, empty allowed). */
function renderMenuSections(s: Settings): void {
  const chosen = menuSelection(s.menuSections);
  $('menuSections').replaceChildren(
    ...MENU_SECTIONS.map((d) => {
      const l = document.createElement('label');
      l.className = 'row';
      l.dataset.k = `menu bar popover ${d.id} ${d.label}`;
      const text = document.createElement('div');
      text.className = 'text';
      const label = document.createElement('span');
      label.className = 'label';
      label.textContent = d.label;
      const help = document.createElement('span');
      help.className = 'help';
      help.textContent = d.info;
      text.append(label, help);
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'switch';
      cb.role = 'switch';
      cb.id = `menu-${d.id}`;
      cb.checked = chosen.includes(d.id);
      cb.addEventListener('change', () => set({ menuSections: toggleMenuSection(d.id, menuSelection(snap?.settings.menuSections)) }));
      l.append(text, cb);
      return l;
    }),
  );
  $('menuHint').textContent = chosen.length
    ? snap?.platform === 'linux'
      ? 'On Linux, the tray menu has the same actions.'
      : 'Click the menu-bar pet; right-click for the full menu.'
    : 'Nothing chosen: the popover shows only status and footer.';
}

const BOOL_KEYS = ['autoCheckUpdates', 'autoDownloadUpdates', 'autoRestartUpdates', 'updateNotify', 'walkAround', 'sleepWhenIdle', 'chaseCursor', 'perchOnWindows', 'speechBubbles', 'sounds', 'showOverFullscreen', 'paused', 'gentleMode', 'mischief', 'kidMode', 'agentsEnabled', 'agentsCelebrate', 'agentsNotify', 'keepDiary'] as const;
const PERCH_HELP = 'Rides on top of windows; never reads their titles or contents.';

/** "Perch on windows": off and greyed out where window positions cannot be read (Linux, or the helper failed). */
function renderWindowPerch(next: SettingsSnapshot): void {
  const ok = next.windowPerchAvailable !== false;
  const cb = $<HTMLInputElement>('perchOnWindows');
  cb.disabled = !ok;
  if (!ok) cb.checked = false;
  $('perchOnWindowsHelp').textContent = ok ? PERCH_HELP : 'Not available on this system.';
}

/** Den › On screen › Screen (src/shared/screens.ts): all, main, or one display; hidden with a single screen. */
function renderScreen(next: SettingsSnapshot): void {
  const v = screenSelect(next.settings.screen, next.screens ?? []);
  const sel = $<HTMLSelectElement>('screen');
  sel.replaceChildren(...v.options.map((o) => new Option(o.label, o.value)));
  sel.value = v.value;
  $('screenHelp').textContent = v.help;
  $('screen-row').hidden = v.hidden;
}

const ATTENTION_LABELS: Record<AttentionLevel, string> = { chill: 'Chill', normal: 'Normal', clingy: 'Clingy' };
const WATCH_BOOL_KEYS = ['privacy', 'shyInMeetings', 'recordingLight', 'systemNotifications'] as const;
const REDUCED_MOTION_LABELS: Record<ReducedMotion, string> = { system: 'System', on: 'Reduced', off: 'Full' };
const VOICE_MODE_LABELS: Record<VoiceMode, string> = { off: 'Silent', gibberish: 'Pet sounds', speak: 'Speak' };
const CHAT_OPENS_WITH_LABELS: Record<ChatOpensWith, string> = { voice: 'Voice', keyboard: 'Keyboard' };
const QUALITY_LABELS: Record<Quality, string> = { low: 'Low', high: 'High' };
const WHISPER_LABELS: Record<string, string> = {
  'onnx-community/whisper-tiny.en': 'Tiny (fastest, ~40 MB)',
  'onnx-community/whisper-base.en': 'Base (more accurate, ~80 MB)',
};

function renderSeg<T extends string | number>(root: HTMLElement, values: readonly T[], label: (v: T) => string, current: T, onChange: (v: T) => void, disabled?: (v: T) => boolean): void {
  root.replaceChildren(
    ...values.map((v) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.role = 'radio';
      b.setAttribute('aria-checked', String(v === current));
      b.textContent = label(v);
      b.disabled = disabled?.(v) ?? false;
      b.addEventListener('click', () => {
        if (v !== current) onChange(v);
      });
      return b;
    }),
  );
}

// ============================================================================
// Static handlers
// ============================================================================

$<HTMLInputElement>('updateChannel').addEventListener('change', (e) => set({ updateChannel: (e.target as HTMLInputElement).checked ? 'beta' : 'stable' }));
$<HTMLSelectElement>('screen').addEventListener('change', (e) => {
  const choice = screenFromValue((e.target as HTMLSelectElement).value, snap?.screens ?? []);
  if (choice) set({ screen: choice });
});
$<HTMLSelectElement>('tapDoes').addEventListener('change', (e) => set({ tapDoes: (e.target as HTMLSelectElement).value }));
$<HTMLSelectElement>('brainProvider').addEventListener('change', (e) => set({ brainProvider: (e.target as HTMLSelectElement).value as BrainProviderChoice }));
for (const key of [...BOOL_KEYS, 'launchAtLogin', 'smartReplies', 'micEnabled', 'conversationMode', 'lyreCopyVoice', 'cockatooCopyVoice'] as const) {
  $<HTMLInputElement>(key).addEventListener('change', (e) => set({ [key]: (e.target as HTMLInputElement).checked } as Partial<Settings>));
}
for (const k of WATCH_BOOL_KEYS) $<HTMLInputElement>(`w-${k}`).addEventListener('change', (e) => setWatch({ [k]: (e.target as HTMLInputElement).checked }));
for (const [id, key] of [
  ['w-workdayStart', 'workdayStart'],
  ['w-workdayEnd', 'workdayEnd'],
] as const) {
  $<HTMLInputElement>(id).addEventListener('change', (e) => {
    const v = (e.target as HTMLInputElement).value;
    if (isHHMM(v)) setWatch({ [key]: v });
  });
}
for (const [id, key, min] of [
  ['idleToSleepMinutes', 'idleToSleepMinutes', 1],
  ['stretchIntervalMinutes', 'stretchIntervalMinutes', 10],
  ['brainMaxPerHour', 'brainMaxPerHour', 1],
] as const) {
  $<HTMLInputElement>(id).addEventListener('change', (e) => {
    const v = Math.round(Number((e.target as HTMLInputElement).value));
    if (Number.isFinite(v) && v >= min) set({ [key]: v } as Partial<Settings>);
  });
}
$<HTMLInputElement>('soundVolume').addEventListener('input', (e) => {
  const v = Number((e.target as HTMLInputElement).value);
  if (!Number.isFinite(v)) return;
  $('soundVolumeOut').textContent = `${Math.round(v)}%`;
  set({ soundVolume: v / 100 });
});
$('rescanBrains').addEventListener('click', () => {
  const b = $<HTMLButtonElement>('rescanBrains');
  b.disabled = true;
  $('brainStatus').textContent = 'Scanning…';
  void api
    .rescanBrains()
    .then((r) => r && render(r))
    .finally(() => {
      b.disabled = false;
    });
});
$<HTMLInputElement>('breakReminders').addEventListener('change', (e) => set({ breakReminders: (e.target as HTMLInputElement).checked }));
$<HTMLInputElement>('socialEnabled').addEventListener('change', (e) => snap && set({ social: { ...snap.settings.social, enabled: (e.target as HTMLInputElement).checked } }));
$<HTMLInputElement>('socialBanter').addEventListener('change', (e) => snap && set({ social: { ...snap.settings.social, banter: (e.target as HTMLInputElement).checked } }));
$('hh-add').addEventListener('click', () => {
  const species = $<HTMLSelectElement>('hh-add-species').value;
  if (species) void petsAct('pets:add', { species });
});

/** A pets:* action, then the fresh snapshot (main pushes settings:changed too). */
let coatEditor: CoatEditor | null = null;

async function petsAct(type: string, payload: Record<string, unknown>): Promise<void> {
  const r = await api.petsAction(type, payload);
  if (r && !r.ok) $('hh-add-help').textContent = r.reason === 'cap' ? AT_CAP_TOOLTIP : r.reason === 'last' ? LAST_PET_TOOLTIP : 'That did not work.';
  const fresh = await api.get();
  if (fresh) render(fresh);
}

/** The Pets pane: one row per pet (portrait, name, size, species, send home), "Bring back", and Add. */
function renderHousehold(next: SettingsSnapshot): void {
  const s = next.settings;
  const list = $('hh-list');
  const byId = new Map(next.packs.map((p) => [p.manifest.id, p]));
  const focusEl = document.activeElement as HTMLElement | null;
  if (focusEl && list.contains(focusEl) && focusEl.tagName === 'INPUT') return; // typing a name: keep the field
  const sizeLabel = (v: number | null) => (v === null ? 'Same as others' : SIZE_LABELS[v as PetSize]);
  list.replaceChildren(
    ...s.pets.map((p, i) => {
      const row = document.createElement('div');
      row.className = 'row hh-row';
      const pack = byId.get(p.species);
      // gallery and imported pets have no portrait: a letter in the circle instead of an empty one
      let img: HTMLElement;
      if (pack?.portraitUrl) {
        const pic = document.createElement('img');
        pic.alt = '';
        pic.src = pack.portraitUrl;
        img = pic;
      } else {
        img = document.createElement('span');
        img.setAttribute('aria-hidden', 'true');
        img.textContent = petMonogram(p.name || pack?.manifest.name || p.species);
        img.classList.add('hh-mono');
      }
      img.classList.add('hh-portrait');
      const text = document.createElement('div');
      text.className = 'text';
      const name = document.createElement('input');
      name.type = 'text';
      name.className = 'hh-name';
      name.maxLength = 24;
      name.value = p.name;
      name.placeholder = getSpecies(p.species)?.defaultName ?? pack?.manifest.name ?? p.species;
      name.setAttribute('aria-label', 'Name');
      name.title = 'Click to rename';
      name.addEventListener('change', () => void petsAct('pets:update', { id: p.id, name: name.value }));
      const help = document.createElement('span');
      help.className = 'help';
      help.textContent = `${pack?.manifest.name ?? p.species}${i === 0 ? ' · first pet' : ''}${p.addedAt ? ` · since ${new Date(p.addedAt).toLocaleDateString()}` : ''}`;
      text.append(name, help);
      const species = document.createElement('select');
      species.setAttribute('aria-label', 'Species');
      for (const pk of next.packs.filter((x) => x.manifest.type === 'procedural')) species.append(new Option(pk.manifest.name, pk.manifest.id));
      // a gallery or imported pet isn't in the built-in list: show it as the current choice, not a blank box
      if (![...species.options].some((o) => o.value === p.species)) species.prepend(new Option(pack?.manifest.name ?? p.species, p.species));
      species.value = p.species;
      species.addEventListener('change', () => void petsAct('pets:swap', { id: p.id, species: species.value }));
      const size = document.createElement('select');
      size.setAttribute('aria-label', 'Size');
      for (const v of [null, ...SIZES]) size.append(new Option(sizeLabel(v), v === null ? '' : String(v)));
      size.value = p.size === null ? '' : String(p.size);
      size.addEventListener('change', () => void petsAct('pets:update', { id: p.id, size: size.value === '' ? null : Number(size.value) }));
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = 'Send home';
      remove.className = 'secondary';
      remove.disabled = s.pets.length <= 1;
      remove.title = s.pets.length <= 1 ? LAST_PET_TOOLTIP : 'Bring back is below';
      remove.addEventListener('click', () => void petsAct('pets:remove', { id: p.id }));
      const ctl = document.createElement('span');
      ctl.className = 'hh-ctl';
      ctl.append(species, size, remove);
      row.append(img, text, ctl);
      // "Make one like my pet": its own quiet line under the row, never a 4th control
      const story = myPet.rowButton(p);
      const line = document.createElement('div');
      line.className = 'hh-story';
      if (story) line.append(story);
      // their real days: birthday, came home day (and a remembrance day for a pet that has died)
      const petName = p.name || getSpecies(p.species)?.defaultName || pack?.manifest.name || 'them';
      line.append(petDaysLine(p, petName, (dates) => void petsAct('pets:update', { id: p.id, dates })));
      // a cat's coat (tabby, tortie…) and painted markings for cats and dogs
      if (COAT_SPECIES.has(p.species) && pack) {
        const coatBtn = document.createElement('button');
        coatBtn.type = 'button';
        coatBtn.className = 'hh-days-toggle hh-coat';
        coatBtn.textContent = coatButtonLabel(p);
        coatBtn.title = `${petName}'s coat and markings`;
        coatBtn.addEventListener('click', () => {
          coatEditor ??= initCoatEditor();
          coatEditor.open(p, petName, pack, (r) => void petsAct('pets:update', { id: p.id, coat: r.coat, ...(r.color ? { color: r.color } : {}) }));
        });
        line.append(coatBtn);
      }
      row.append(line);
      return row;
    }),
  );
  const sel = $<HTMLSelectElement>('hh-add-species');
  if (!sel.options.length) for (const pk of next.packs.filter((x) => x.manifest.type === 'procedural')) sel.append(new Option(pk.manifest.name, pk.manifest.id));
  const atCap = s.pets.length >= petCap(s.maxPets);
  $<HTMLButtonElement>('hh-add').disabled = atCap;
  sel.disabled = atCap;
  $('hh-add-help').textContent = atCap ? AT_CAP_TOOLTIP : 'Up to three pets at once. More pets use a bit more battery.';
  const away = $('hh-away');
  $('hh-away-group').hidden = s.petsAway.length === 0;
  away.replaceChildren(
    ...s.petsAway.map((p) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'hh-back';
      b.textContent = `${p.name || getSpecies(p.species)?.defaultName || p.species} (${byId.get(p.species)?.manifest.name ?? p.species})`;
      b.disabled = atCap;
      b.title = atCap ? AT_CAP_TOOLTIP : 'Bring back';
      b.addEventListener('click', () => void petsAct('pets:restore', { id: p.id }));
      return b;
    }),
  );
}

$<HTMLSelectElement>('whisperModel').addEventListener('change', (e) => set({ whisperModel: (e.target as HTMLSelectElement).value }));

// pet name (sanitised; empty removes the override)
let nameTimer: number | null = null;
$<HTMLInputElement>('petName').addEventListener('input', (e) => {
  if (nameTimer !== null) clearTimeout(nameTimer);
  nameTimer = window.setTimeout(() => {
    const s = snap?.settings;
    if (!s) return;
    const clean = sanitizePetName((e.target as HTMLInputElement).value);
    const names = { ...s.petNames };
    if (clean) names[s.petId] = clean;
    else delete names[s.petId];
    set({ petNames: names });
  }, 400);
});
$<HTMLInputElement>('petName').addEventListener('blur', (e) => {
  const el = e.target as HTMLInputElement;
  el.value = sanitizePetName(el.value);
});

// quiet (DND)
const tomorrow8 = (): number => {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(8, 0, 0, 0);
  return d.getTime();
};
$('dnd30').addEventListener('click', () => set({ dndUntil: Date.now() + 30 * 60_000 }));
$('dnd60').addEventListener('click', () => set({ dndUntil: Date.now() + 60 * 60_000 }));
$('dndTomorrow').addEventListener('click', () => set({ dndUntil: tomorrow8() }));
$('dndOff').addEventListener('click', () => set({ dndUntil: null }));
$<HTMLInputElement>('quietEnabled').addEventListener('change', (e) => {
  const s = snap?.settings;
  if (s) set({ quietHours: { ...s.quietHours, enabled: (e.target as HTMLInputElement).checked } });
});
for (const [id, key] of [
  ['quietStart', 'start'],
  ['quietEnd', 'end'],
] as const) {
  $<HTMLInputElement>(id).addEventListener('change', (e) => {
    const s = snap?.settings;
    const v = (e.target as HTMLInputElement).value;
    if (s && isHHMM(v)) set({ quietHours: { ...s.quietHours, [key]: v } });
  });
}

let quipTimer: number | null = null;
$<HTMLTextAreaElement>('quips').addEventListener('input', (e) => {
  if (quipTimer !== null) clearTimeout(quipTimer);
  quipTimer = window.setTimeout(() => {
    const lines = (e.target as HTMLTextAreaElement).value
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    set({ quips: lines });
  }, 400);
});
$('import').addEventListener('click', () => {
  void api.importPack().then(() => api.get().then((r) => r && render(r)));
});
$('open-folder').addEventListener('click', () => void api.openPetsFolder());
$('privacyKeepwatch').addEventListener('click', () => {
  api.act({ type: 'openPrivacy', target: 'keepwatch' });
  window.setTimeout(() => void refreshPrivacyStatus(), 3000);
});
$('privacyMic').addEventListener('click', () => api.act({ type: 'openPrivacy', target: 'microphone' }));
$('privacyCamera').addEventListener('click', () => api.act({ type: 'openPrivacy', target: 'camera' }));
$('open-folder-2').addEventListener('click', () => void api.openPetsFolder());
$('docs-link').addEventListener('click', (e) => {
  e.preventDefault();
  api.openDocs('pet-format');
});
wireStream(api, set, (id) => showPane(id, true));

// refresh the "Quiet until" line once a minute so it expires on screen
window.setInterval(() => {
  if (snap && !document.hidden) render(snap);
}, 60_000);

const scrapbook = initScrapbook();
initGallery(api, window.perchGallery);
initFriends(api);
const home = initHome(api, () => activePane === 'home' && !$('panes').querySelector<HTMLElement>('.pane[data-pane="home"]')!.hidden);
const support = initSupport(api);
reportPane = initReport();
installRowIcons();
initWardrobe({ petsAct });
const myPet = initMyPet(api, window.perchMyPet);
agentHooksPane = initAgentHooks(window.perchAgentHooks, $);
buildNav();
api.onChanged(render);
api.onShowPane((pane) => showPane(pane));
void api.get().then((r) => r && render(r));

// capture harness hook (scripts/capture): switch panes from outside
(window as unknown as { __perchShowPane?: (id: string) => void }).__perchShowPane = (id) => showPane(id);

// Unsaved input, pulled by main before an automatic update restart (src/main/index.ts restartBlockers). Settings apply
// as they change, so "unsaved" means: a text field changed since it was focused, a bug report or Codex link typed and
// not sent, or a sheet open (Make one like my pet, the coat editor).
const TEXTY = 'textarea, input[type="text"], input:not([type])';
let focusValue: { el: Element; value: string } | null = null;
document.addEventListener('focusin', (e) => {
  const t = e.target as HTMLInputElement | null;
  focusValue = t && t.matches?.(TEXTY) ? { el: t, value: t.value } : null;
});
(window as unknown as { __perchDenBusy: () => boolean }).__perchDenBusy = () => {
  const a = document.activeElement as HTMLInputElement | null;
  if (a && focusValue && focusValue.el === a && a.matches(TEXTY) && a.value !== focusValue.value) return true;
  for (const id of ['report-desc', 'codexLink']) if ((document.getElementById(id) as HTMLInputElement | null)?.value.trim()) return true;
  return [...document.querySelectorAll<HTMLElement>('.mp-sheet')].some((el) => !el.hidden && el.isConnected && el.getClientRects().length > 0);
};

// ============================================================================
// Updates (About pane): window.perchUpdates, pushed by src/main/updater.ts
// ============================================================================

function renderUpdates(u: UpdateState): void {
  $('updates-status').textContent = u.message;
  const check = $<HTMLButtonElement>('updates-check');
  check.disabled = u.status === 'checking' || u.status === 'downloading' || u.mode === 'disabled';
  $('updates-restart').hidden = u.status !== 'ready' || u.mode !== 'auto';
  $('updates-download').hidden = !(u.mode === 'notify' && u.status === 'available');
  $('updates-notes').hidden = !u.releaseUrl || !u.availableVersion;
  const off = u.mode === 'disabled';
  for (const id of ['autoCheckUpdates', 'autoDownloadUpdates', 'autoRestartUpdates', 'updateNotify', 'updateChannel']) $<HTMLInputElement>(id).disabled = off;
  if (u.mode === 'notify') for (const id of ['autoDownloadUpdates', 'autoRestartUpdates']) $<HTMLInputElement>(id).disabled = true;
}
if (window.perchUpdates) {
  void window.perchUpdates.state().then((u) => u && renderUpdates(u));
  window.perchUpdates.onChanged(renderUpdates);
  $('updates-check').addEventListener('click', () => void window.perchUpdates.check().then((u) => u && renderUpdates(u)));
  $('updates-restart').addEventListener('click', () => window.perchUpdates.restart());
  for (const id of ['updates-download', 'updates-notes']) $(id).addEventListener('click', () => window.perchUpdates.openRelease());
}
