import type { PackInfo, SettingsSnapshot } from '../../shared/ipc.js';
import { SIZE_LABELS, SIZES, SPEED_LABELS, SPEEDS, type PetSize, type Settings, type Speed } from '../../shared/settings.js';

const api = window.perchSettings;

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
};

let snap: SettingsSnapshot | null = null;

// ---------- pet preview (idle loop) ----------

const previewCanvas = $<HTMLCanvasElement>('preview');
const previewCtx = previewCanvas.getContext('2d')!;
let previewImg: HTMLImageElement | null = null;
let previewPack: PackInfo | null = null;
let previewFrame = 0;
let previewTimer: number | null = null;

function loadPreview(pack: PackInfo): void {
  if (previewPack?.manifest.id === pack.manifest.id) return;
  previewPack = pack;
  previewImg = null;
  if (pack.manifest.type !== 'sprite') {
    if (previewTimer !== null) clearTimeout(previewTimer);
    previewCanvas.width = 64;
    previewCanvas.height = 64;
    previewCtx.clearRect(0, 0, 64, 64);
    previewCtx.font = '28px sans-serif';
    previewCtx.textAlign = 'center';
    previewCtx.fillText('3D', 32, 42);
    return;
  }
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
  const pack = previewPack;
  const img = previewImg;
  if (!pack || !img) return;
  const m = pack.manifest;
  const a = m.animations?.idle;
  if (!a) return;
  const fw = m.frameWidth ?? 64;
  const fh = m.frameHeight ?? 64;
  previewCanvas.width = fw;
  previewCanvas.height = fh;
  previewCtx.imageSmoothingEnabled = false;
  previewCtx.clearRect(0, 0, fw, fh);
  previewCtx.drawImage(img, (previewFrame % a.frames) * fw, a.row * fh, fw, fh, 0, 0, fw, fh);
  previewFrame++;
  previewTimer = window.setTimeout(drawPreview, 1000 / a.fps);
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
      name.textContent = p.manifest.name;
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
  if (current) loadPreview(current);

  // tap does
  const tap = $<HTMLSelectElement>('tapDoes');
  tap.replaceChildren(
    new Option('Random trick', 'random'),
    ...next.tricks.map((t) => new Option(t.name, t.id)),
  );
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
  for (const key of ['walkAround', 'sleepWhenIdle', 'chaseCursor', 'speechBubbles', 'showOverFullscreen', 'paused'] as const) {
    $<HTMLInputElement>(key).checked = s[key];
  }
  $('fullscreen-row').hidden = next.platform !== 'darwin';
  $<HTMLInputElement>('idleToSleepMinutes').value = String(s.idleToSleepMinutes);
  const quips = $<HTMLTextAreaElement>('quips');
  if (document.activeElement !== quips) quips.value = s.quips.join('\n');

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

function renderRadios<T extends string | number>(
  root: HTMLElement,
  name: string,
  values: readonly T[],
  label: (v: T) => string,
  current: T,
  onChange: (v: T) => void,
): void {
  root.replaceChildren(
    ...values.map((v) => {
      const l = document.createElement('label');
      const r = document.createElement('input');
      r.type = 'radio';
      r.name = name;
      r.checked = v === current;
      r.addEventListener('change', () => onChange(v));
      l.append(r, document.createTextNode(label(v)));
      return l;
    }),
  );
}

// ---------- static handlers ----------

$<HTMLSelectElement>('tapDoes').addEventListener('change', (e) => set({ tapDoes: (e.target as HTMLSelectElement).value }));
for (const key of ['walkAround', 'sleepWhenIdle', 'chaseCursor', 'speechBubbles', 'showOverFullscreen', 'paused', 'launchAtLogin'] as const) {
  $<HTMLInputElement>(key).addEventListener('change', (e) => set({ [key]: (e.target as HTMLInputElement).checked } as Partial<Settings>));
}
$<HTMLInputElement>('idleToSleepMinutes').addEventListener('change', (e) => {
  const v = Number((e.target as HTMLInputElement).value);
  if (Number.isFinite(v)) set({ idleToSleepMinutes: v });
});
let quipTimer: number | null = null;
$<HTMLTextAreaElement>('quips').addEventListener('input', (e) => {
  if (quipTimer !== null) clearTimeout(quipTimer);
  quipTimer = window.setTimeout(() => {
    const lines = (e.target as HTMLTextAreaElement).value.split('\n').map((l) => l.trim()).filter(Boolean);
    set({ quips: lines });
  }, 400);
});
$('import').addEventListener('click', () => {
  void api.importPack().then(() => api.get().then(render));
});
$('open-folder').addEventListener('click', () => void api.openPetsFolder());

api.onChanged(render);
void api.get().then(render);
