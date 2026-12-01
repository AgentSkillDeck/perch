import type { PackInfo, SettingsSnapshot } from '../../shared/ipc.js';
import {
  BRAIN_PROVIDERS,
  REDUCED_MOTION,
  SIZE_LABELS,
  SIZES,
  SPEED_LABELS,
  SPEEDS,
  VOICE_MODES,
  WHISPER_MODELS,
  CHAT_OPENS_WITH,
  isHHMM,
  sanitizePetName,
  type BrainProviderChoice,
  type PetSize,
  type ReducedMotion,
  type Settings,
  type Speed,
  type VoiceMode,
  type ChatOpensWith,
} from '../../shared/settings.js';
import { PET_COLORS } from '../../shared/pet-colors.js';
import { defaultPetName } from '../../shared/species/index.js';
import { Pet3D } from '../overlay/pet3d.js';

const api = window.perchSettings;

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
};

let snap: SettingsSnapshot | null = null;

/** species id of a pack: the procedural model, else the pack id */
function speciesOf(pack: PackInfo): string {
  const m = pack.manifest;
  return m.type === 'procedural' ? (m.model ?? m.id) : m.id;
}

// ---------- pet preview: sprite sheet loop, or a live 3D rig ----------

const previewCanvas = $<HTMLCanvasElement>('preview');
const previewCtx = previewCanvas.getContext('2d')!;
const preview3dCanvas = $<HTMLCanvasElement>('preview3d');
let previewImg: HTMLImageElement | null = null;
let previewPack: PackInfo | null = null;
let previewColor: string | undefined;
let previewFrame = 0;
let previewTimer: number | null = null;

// 3D: one Pet3D reused across packs; idle anim at ~20 fps, paused while the window is hidden.
const PREVIEW_FPS = 20;
let pet3d: Pet3D | null = null;
let pet3dTimer: number | null = null;
let pet3dLast = 0;
const pose3d: Parameters<Pet3D['setPose']>[0] = { anim: 'idle', facing: 1, glance: { x: 0, y: 0 }, squish: 0, squishPoint: null, pet: 0, breath: 0, dizzy: 0, tempo: 1, micro: [] };
let blinkAt = 0;

function stop3d(): void {
  if (pet3dTimer !== null) clearTimeout(pet3dTimer);
  pet3dTimer = null;
  pet3dLast = 0;
}

function tick3d(): void {
  pet3dTimer = null;
  if (!pet3d || document.hidden || previewCanvas.hidden === false) return;
  const now = performance.now();
  const dt = pet3dLast ? Math.min(0.1, (now - pet3dLast) / 1000) : 1 / PREVIEW_FPS;
  pet3dLast = now;
  const t = now / 1000;
  // a lazy look around and the occasional blink so the preview reads as alive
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

function load3d(pack: PackInfo, color: string | undefined): void {
  if (!pet3d) {
    pet3d = new Pet3D(preview3dCanvas, 'high');
    pet3d.setSize(128, 128);
  }
  const p = pet3d;
  void p.load(pack, color).then(() => {
    if (previewPack !== pack) return; // superseded while loading
    renderColors();
    start3d();
  });
}

function loadPreview(pack: PackInfo, color: string | undefined): void {
  const samePack = previewPack?.manifest.id === pack.manifest.id;
  if (samePack && color === previewColor) return;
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
    } else {
      load3d(pack, color);
    }
    return;
  }
  // sprite pack
  stop3d();
  preview3dCanvas.hidden = true;
  previewCanvas.hidden = false;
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
  if (!pack || !img || document.hidden) return;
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

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    stop3d();
    if (previewTimer !== null) clearTimeout(previewTimer);
    previewTimer = null;
  } else if (previewPack?.manifest.type === 'sprite') {
    drawPreview();
  } else {
    start3d();
  }
});

/** Colour-preset swatches for the selected pet (from the loaded rig, else the shared table). */
function renderColors(): void {
  const root = $('colors');
  const s = snap?.settings;
  const pack = previewPack;
  if (!s || !pack || pack.manifest.type === 'sprite') {
    root.replaceChildren();
    root.hidden = true;
    return;
  }
  const fromRig = pet3d?.colors() ?? [];
  const presets = fromRig.length > 1 ? fromRig : (PET_COLORS[speciesOf(pack)] ?? []);
  if (presets.length <= 1) {
    root.replaceChildren();
    root.hidden = true;
    return;
  }
  root.hidden = false;
  const current = s.petColors[pack.manifest.id] ?? presets[0].id;
  root.replaceChildren(
    ...presets.map((c) => {
      const l = document.createElement('label');
      l.className = 'swatch';
      l.title = c.name;
      const r = document.createElement('input');
      r.type = 'radio';
      r.name = 'color';
      r.value = c.id;
      r.checked = c.id === current;
      r.addEventListener('change', () => set({ petColors: { ...s.petColors, [pack.manifest.id]: c.id } }));
      const chip = document.createElement('span');
      chip.className = 'chip';
      chip.dataset.color = c.id;
      chip.textContent = c.name;
      l.append(r, chip);
      return l;
    }),
  );
}

// ---------- rendering ----------

function set(partial: Partial<Settings>): void {
  void api.set(partial).then(render);
}

function render(next: SettingsSnapshot): void {
  snap = next;
  const s = next.settings;
  $('version').textContent = `v${next.version}`;

  // pets
  const list = $('pets');
  list.replaceChildren(
    ...next.packs.map((p) => {
      const li = document.createElement('li');
      li.classList.toggle('selected', p.manifest.id === s.petId);
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'pet';
      radio.checked = p.manifest.id === s.petId;
      radio.addEventListener('change', () => set({ petId: p.manifest.id }));
      const name = document.createElement('span');
      name.className = 'name';
      const custom = s.petNames[p.manifest.id];
      name.textContent = custom ? `${custom} (${p.manifest.name})` : p.manifest.name;
      const tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = p.builtIn ? 'built-in' : `imported${p.manifest.author ? ` · ${p.manifest.author}` : ''}`;
      li.append(radio, name, tag);
      if (!p.builtIn) {
        const rm = document.createElement('button');
        rm.className = 'danger';
        rm.textContent = 'Remove';
        rm.addEventListener('click', () => {
          if (confirm(`Remove "${p.manifest.name}"? This deletes its folder from the pets directory.`)) {
            void api.removePack(p.manifest.id).then(render);
          }
        });
        li.append(rm);
      }
      li.addEventListener('click', (e) => {
        if ((e.target as HTMLElement).tagName === 'BUTTON') return;
        if (p.manifest.id !== s.petId) set({ petId: p.manifest.id });
      });
      return li;
    }),
  );
  const current = next.packs.find((p) => p.manifest.id === s.petId) ?? next.packs[0];
  if (current) {
    loadPreview(current, s.petColors[current.manifest.id]);
    renderColors();
    const nameInput = $<HTMLInputElement>('petName');
    if (document.activeElement !== nameInput) nameInput.value = s.petNames[current.manifest.id] ?? '';
    nameInput.placeholder = defaultPetName(speciesOf(current));
  }

  // tap does
  const tap = $<HTMLSelectElement>('tapDoes');
  tap.replaceChildren(new Option('Random trick', 'random'), ...next.tricks.map((t) => new Option(t.name, t.id)));
  tap.value = s.tapDoes;

  // tricks
  const tricks = $('tricks');
  tricks.replaceChildren(
    ...next.tricks.map((t) => {
      const label = document.createElement('label');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = !s.disabledTricks.includes(t.id);
      cb.addEventListener('change', () => {
        const off = new Set(s.disabledTricks);
        if (cb.checked) off.delete(t.id);
        else off.add(t.id);
        set({ disabledTricks: [...off] });
      });
      const text = document.createElement('span');
      text.textContent = t.name;
      const desc = document.createElement('span');
      desc.className = 'desc';
      desc.textContent = `— ${t.description}`;
      label.append(cb, text, desc);
      return label;
    }),
  );

  // size / speed
  renderRadios($('size'), 'size', SIZES, (v) => `${SIZE_LABELS[v]} (${v}x)`, s.size, (v) => set({ size: v as PetSize }));
  renderRadios($('speed'), 'speed', SPEEDS, (v) => SPEED_LABELS[v], s.speed, (v) => set({ speed: v as Speed }));

  // behaviour
  for (const key of BOOL_KEYS) $<HTMLInputElement>(key).checked = s[key];
  $('fullscreen-row').hidden = next.platform !== 'darwin';
  $<HTMLInputElement>('idleToSleepMinutes').value = String(s.idleToSleepMinutes);
  const quips = $<HTMLTextAreaElement>('quips');
  if (document.activeElement !== quips) quips.value = s.quips.join('\n');

  // quiet (DND) + quiet hours + motion
  const now = Date.now();
  const quietOn = s.dndUntil !== null && s.dndUntil > now;
  $('dndStatus').textContent = quietOn
    ? `Quiet until ${new Date(s.dndUntil!).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
    : 'Not quiet';
  $('dndStatus').classList.toggle('on', quietOn);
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
  renderRadios($('reducedMotion'), 'reducedMotion', REDUCED_MOTION, (v) => REDUCED_MOTION_LABELS[v], s.reducedMotion, (v) =>
    set({ reducedMotion: v as ReducedMotion }),
  );

  // smart replies
  const brains = next.brains;
  const available = brains.filter((b) => b.available);
  const providerLabel = (id: string): string => {
    if (id === 'auto') return `Auto${available.length ? ` (${available.map((b) => b.name).join(', ')})` : ''}`;
    const b = brains.find((x) => x.id === id);
    if (!b) return `${id} (not found)`;
    return b.available ? `${b.name}${b.detail ? ` — ${b.detail}` : ''}` : `${b.name} (not found)`;
  };
  renderRadios(
    $('brainProvider'),
    'brainProvider',
    BRAIN_PROVIDERS,
    providerLabel,
    s.brainProvider,
    (v) => set({ brainProvider: v as BrainProviderChoice }),
    (id) => id !== 'auto' && !brains.some((b) => b.id === id && b.available),
  );
  const models = $('brainModels');
  models.replaceChildren(
    ...brains.map((b) => {
      const l = document.createElement('label');
      l.className = 'model';
      const name = document.createElement('span');
      name.textContent = b.name;
      const input = document.createElement('input');
      input.type = 'text';
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.placeholder = b.models?.[0] ? `default (${b.models[0]})` : 'default';
      input.value = s.brainModels[b.id] ?? '';
      input.disabled = !b.available;
      if (b.models?.length) {
        const dl = document.createElement('datalist');
        dl.id = `models-${b.id}`;
        dl.replaceChildren(...b.models.map((m) => new Option(m)));
        input.setAttribute('list', dl.id);
        l.append(dl);
      }
      input.addEventListener('change', () => {
        const v = input.value.trim().slice(0, 80);
        const next = { ...s.brainModels };
        if (v) next[b.id] = v;
        else delete next[b.id];
        set({ brainModels: next });
      });
      l.append(name, input);
      return l;
    }),
  );
  $<HTMLInputElement>('brainMaxPerHour').value = String(s.brainMaxPerHour);
  $('brainStatus').textContent = !s.smartReplies
    ? 'Off: the pet uses its own built-in lines.'
    : available.length
      ? `On: ${s.brainProvider === 'auto' ? available[0].name : (brains.find((b) => b.id === s.brainProvider)?.name ?? s.brainProvider)}${
          s.brainProvider !== 'auto' && !brains.find((b) => b.id === s.brainProvider)?.available ? ' is not available, falling back to built-in lines' : ''
        }. ${s.kidMode ? 'Kid-safe filter on.' : ''}`
      : 'On, but no AI tool was found on this computer (claude, codex, gemini or ollama). Using built-in lines.';

  // voice
  renderRadios($('voiceMode'), 'voiceMode', VOICE_MODES, (v) => VOICE_MODE_LABELS[v], s.voiceMode, (v) => set({ voiceMode: v as VoiceMode }));
  $<HTMLInputElement>('micEnabled').checked = s.micEnabled;
  $('micShortcut').textContent = s.micShortcut;
  const whisper = $<HTMLSelectElement>('whisperModel');
  whisper.replaceChildren(...WHISPER_MODELS.map((m) => new Option(WHISPER_LABELS[m] ?? m, m)));
  if (!WHISPER_MODELS.includes(s.whisperModel as (typeof WHISPER_MODELS)[number])) whisper.append(new Option(s.whisperModel, s.whisperModel));
  whisper.value = s.whisperModel;
  whisper.disabled = !s.micEnabled;
  $<HTMLInputElement>('conversationMode').checked = s.conversationMode;
  $<HTMLInputElement>('conversationMode').disabled = !s.micEnabled;
  const opensWith = $<HTMLSelectElement>('chatOpensWith');
  opensWith.replaceChildren(...CHAT_OPENS_WITH.map((v) => new Option(CHAT_OPENS_WITH_LABELS[v], v)));
  opensWith.value = s.chatOpensWith;
  opensWith.disabled = !s.micEnabled;

  // system
  const login = $<HTMLInputElement>('launchAtLogin');
  login.checked = s.launchAtLogin;
  login.disabled = !next.launchAtLoginSupported;
  $('loginNote').textContent = !next.launchAtLoginSupported
    ? 'Available in the packaged app (macOS/Windows login item, Linux XDG autostart).'
    : next.platform === 'linux'
      ? `Writes ~/.config/autostart/perch.desktop. Pets folder: ${next.userPetsDir}`
      : `Pets folder: ${next.userPetsDir}`;
}

const BOOL_KEYS = ['walkAround', 'sleepWhenIdle', 'chaseCursor', 'speechBubbles', 'sounds', 'showOverFullscreen', 'paused', 'gentleMode', 'mischief', 'kidMode', 'agentsEnabled', 'agentsCelebrate', 'agentsNotify'] as const;
const REDUCED_MOTION_LABELS: Record<ReducedMotion, string> = { system: 'Follow the system', on: 'Reduced motion', off: 'Full motion' };
const VOICE_MODE_LABELS: Record<VoiceMode, string> = { off: 'Silent', gibberish: 'Gibberish blips', speak: 'Speak (system voice)' };
const CHAT_OPENS_WITH_LABELS: Record<ChatOpensWith, string> = { voice: 'Voice (starts listening)', keyboard: 'Keyboard' };
const WHISPER_LABELS: Record<string, string> = {
  'onnx-community/whisper-tiny.en': 'Tiny (fastest, ~40 MB)',
  'onnx-community/whisper-base.en': 'Base (more accurate, ~80 MB)',
};

function renderRadios<T extends string | number>(
  root: HTMLElement,
  name: string,
  values: readonly T[],
  label: (v: T) => string,
  current: T,
  onChange: (v: T) => void,
  disabled?: (v: T) => boolean,
): void {
  root.replaceChildren(
    ...values.map((v) => {
      const l = document.createElement('label');
      const r = document.createElement('input');
      r.type = 'radio';
      r.name = name;
      r.checked = v === current;
      r.disabled = disabled?.(v) ?? false;
      if (r.disabled) l.classList.add('disabled');
      r.addEventListener('change', () => onChange(v));
      l.append(r, document.createTextNode(label(v)));
      return l;
    }),
  );
}

// ---------- static handlers ----------

$<HTMLSelectElement>('tapDoes').addEventListener('change', (e) => set({ tapDoes: (e.target as HTMLSelectElement).value }));
for (const key of [...BOOL_KEYS, 'launchAtLogin', 'smartReplies', 'micEnabled', 'conversationMode'] as const) {
  $<HTMLInputElement>(key).addEventListener('change', (e) => set({ [key]: (e.target as HTMLInputElement).checked } as Partial<Settings>));
}
$<HTMLInputElement>('idleToSleepMinutes').addEventListener('change', (e) => {
  const v = Number((e.target as HTMLInputElement).value);
  if (Number.isFinite(v)) set({ idleToSleepMinutes: v });
});
$<HTMLInputElement>('brainMaxPerHour').addEventListener('change', (e) => {
  const v = Math.round(Number((e.target as HTMLInputElement).value));
  if (Number.isFinite(v) && v >= 1) set({ brainMaxPerHour: v });
});
$('rescanBrains').addEventListener('click', () => {
  const b = $<HTMLButtonElement>('rescanBrains');
  b.disabled = true;
  $('brainStatus').textContent = 'Scanning…';
  void api.rescanBrains().then(render).finally(() => {
    b.disabled = false;
  });
});
$<HTMLSelectElement>('whisperModel').addEventListener('change', (e) => set({ whisperModel: (e.target as HTMLSelectElement).value }));
$<HTMLSelectElement>('chatOpensWith').addEventListener('change', (e) => set({ chatOpensWith: (e.target as HTMLSelectElement).value as ChatOpensWith }));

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

// quiet hours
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
  void api.importPack().then(() => api.get().then(render));
});
$('open-folder').addEventListener('click', () => void api.openPetsFolder());

// refresh the "Quiet until" line once a minute so it expires on screen
window.setInterval(() => {
  if (snap && !document.hidden) render(snap);
}, 60_000);

api.onChanged(render);
void api.get().then(render);
