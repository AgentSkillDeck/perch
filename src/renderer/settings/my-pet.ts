/**
 * Den › Pets › "Make one like my pet": a short guided sheet (Who, Look, Personality, Memories; every step skippable)
 * that makes a Perch pet modelled on a real one, plus the "Remember them" cards (Scrapbook and Home) for a pet that
 * is no longer with us.
 *
 * Private by design: the photo is decoded here (EXIF orientation applied), colours are sampled on this computer
 * (src/shared/my-pet/colour.ts), and only a ≤512 px JPEG goes to main, which keeps it for this pet only
 * (src/main/my-pet.ts). Nothing is uploaded and no AI touches the photo.
 */
import type { PackInfo, SettingsApi, SettingsSnapshot } from '../../shared/ipc.js';
import type { PetInstance } from '../../shared/settings.js';
import { petCap, sanitizePetName } from '../../shared/settings.js';
import { autoPalette, samplePatch, type Pixels } from '../../shared/my-pet/colour.js';
import { memoryLineCandidates, type MemoryTrigger } from '../../shared/my-pet/memory-lines.js';
import { MEMORY_TEXT_MAX, THING_MAX, THINGS_MAX, emptyMemories, neutralDials, sanitizeDials, sanitizePetProfile, type PetDials, type PetMemories, type PetProfile } from '../../shared/my-pet/profile.js';
import { PHOTO_SIDE, type MyPetApi, type PhotoMode } from '../../shared/my-pet/api.js';
import { PHOTO_MAX_BYTES } from '../../shared/friends/card.js';
import { getSpecies, SPECIES_IDS } from '../../shared/species/index.js';
import { isCustomChoice, type CustomColor, type PetColorChoice } from '../../shared/pet-palette.js';
import { Pet3D } from '../overlay/pet3d.js';
import { coatFromColours, PATTERN_SPECIES } from '../../shared/coat.js';
import { decorateRowLabels } from './row-icons.js';

const SLOTS = ['body', 'belly', 'markings', 'eyes'] as const;
type Slot = (typeof SLOTS)[number];
const SLOT_LABEL: Record<Slot, string> = { body: 'Coat', belly: 'Belly', markings: 'Markings', eyes: 'Eyes' };
const STEPS = 4;
/** A photo smaller than this (px tall) is shown scaled up so it can be tapped. */
const MIN_PHOTO_SHOW = 200;

interface Draft {
  /** 'new', or the pet being edited / turned into them */
  target: string;
  species: string;
  name: string;
  memorial: boolean;
  halo: boolean;
  colour: Partial<CustomColor>;
  dials: PetDials;
  memories: PetMemories;
  /** 'keep' = whatever is kept now; 'replace' = the new photo below; 'forget' = none */
  photoMode: PhotoMode;
  photoJpeg: Uint8Array | null;
  keepPhoto: boolean;
}

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** The pet's display name: its own, else the species default. */
function nameOf(p: Pick<PetInstance, 'name' | 'species'>): string {
  return p.name || getSpecies(p.species)?.defaultName || p.species;
}

function kindOf(species: string): string {
  const n = getSpecies(species)?.name ?? species;
  return n.replace(/\s*\(.*\)$/, '').toLowerCase();
}

export interface MyPetHandle {
  onSnapshot(next: SettingsSnapshot): void;
  /** a household row's quiet "Make it like my pet…" / "Edit memories…" line (main.ts puts it under the row) */
  rowButton(p: PetInstance): HTMLButtonElement | null;
  /** the photo for "Include the photo" (true when this pet has one) */
  hasPhoto(petId: string): Promise<boolean>;
}

export function initMyPet(api: SettingsApi, bridge: MyPetApi | undefined): MyPetHandle {
  const sheet = $('mp-sheet');
  let snap: SettingsSnapshot | null = null;
  let step = 0;
  let draft: Draft = blankDraft('cat');
  let target: Slot = 'body';
  let pixels: Pixels | null = null;
  let photoBase: ImageData | null = null;
  const marks: Partial<Record<Slot, { x: number; y: number }>> = {};
  const photoCache = new Map<string, Promise<string | null>>();
  let pet3d: Pet3D | null = null;
  let pet3dFor = '';
  let tickTimer: number | null = null;
  let lastTick = 0;

  const photoCanvas = $<HTMLCanvasElement>('mp-photo');
  const photoCtx = photoCanvas.getContext('2d', { willReadFrequently: true })!;
  const preview = $<HTMLCanvasElement>('mp-preview3d');

  function blankDraft(species: string): Draft {
    return { target: 'new', species, name: '', memorial: false, halo: false, colour: {}, dials: neutralDials(), memories: emptyMemories(), photoMode: 'keep', photoJpeg: null, keepPhoto: true };
  }

  function photoOf(id: string): Promise<string | null> {
    if (!bridge) return Promise.resolve(null);
    let p = photoCache.get(id);
    if (!p) {
      p = bridge.photo(id).catch(() => null);
      photoCache.set(id, p);
    }
    return p;
  }

  function packFor(species: string): PackInfo | undefined {
    return snap?.packs.find((p) => p.manifest.id === species && p.builtIn);
  }

  // ------------------------------------------------------------ open / close / steps

  async function open(edit: PetInstance | null): Promise<void> {
    if (!snap) return;
    const s = snap.settings;
    const lead = s.pets[0];
    draft = blankDraft(edit?.species ?? lead?.species ?? 'cat');
    if (edit) {
      draft.target = edit.id;
      draft.name = edit.name;
      const prof = edit.profile;
      draft.memorial = !!prof?.memorial;
      draft.halo = edit.wear?.head === 'halo';
      if (prof?.dials) draft.dials = { ...prof.dials };
      if (prof) draft.memories = { ...prof.memories, things: [...prof.memories.things] };
      if (isCustomChoice(edit.color)) draft.colour = { ...edit.color.custom };
    } else {
      draft.target = s.pets.length < petCap(s.maxPets) ? 'new' : (lead?.id ?? 'new');
    }
    pixels = null;
    photoBase = null;
    for (const k of SLOTS) delete marks[k];
    target = 'body';
    clearPhoto();
    if (edit) {
      const url = await photoOf(edit.id);
      if (url) await drawPhotoFrom(url, false);
    }
    step = 0;
    sheet.hidden = false;
    document.body.classList.add('mp-open');
    fillFields();
    showStep(0);
    $<HTMLInputElement>('mp-name').focus();
  }

  function close(): void {
    sheet.hidden = true;
    document.body.classList.remove('mp-open');
    stopTick();
    $('mp-status').textContent = '';
  }

  function showStep(n: number): void {
    step = Math.max(0, Math.min(STEPS - 1, n));
    for (const sec of sheet.querySelectorAll<HTMLElement>('.mp-step')) sec.hidden = Number(sec.dataset.step) !== step;
    for (const li of sheet.querySelectorAll<HTMLElement>('.mp-steps li')) {
      const i = Number(li.dataset.step);
      li.classList.toggle('on', i === step);
      li.classList.toggle('done', i < step);
    }
    $<HTMLButtonElement>('mp-back').disabled = step === 0;
    $('mp-next').hidden = step === STEPS - 1;
    $('mp-save').hidden = step !== STEPS - 1;
    $('mp-skip').hidden = step === STEPS - 1;
    sheet.querySelector<HTMLElement>('.mp-body')!.scrollTop = 0;
    if (step === 1) {
      renderSwatches();
      ensurePreview();
      startTick();
    } else stopTick();
    if (step === 2) $('mp-kind').textContent = kindOf(draft.species);
    if (step === 3) {
      renderWhere();
      renderSay();
    }
  }

  /** "Skip": this step's choices go back to how they started, then on. */
  function skip(): void {
    if (step === 0) {
      draft.memorial = false;
      draft.halo = false;
    } else if (step === 1) {
      draft.colour = {};
      for (const k of SLOTS) delete marks[k];
      if (photoBase) photoCtx.putImageData(photoBase, 0, 0);
      updatePreviewColour();
    } else if (step === 2) draft.dials = neutralDials();
    fillFields();
    showStep(step + 1);
  }

  // ------------------------------------------------------------ fields

  function fillFields(): void {
    $<HTMLInputElement>('mp-name').value = draft.name;
    $<HTMLInputElement>('mp-name').placeholder = getSpecies(draft.species)?.defaultName ?? '';
    $<HTMLInputElement>('mp-memorial').checked = draft.memorial;
    $<HTMLInputElement>('mp-halo').checked = draft.halo;
    $('mp-halo-row').hidden = !draft.memorial;
    $<HTMLInputElement>('mp-keep').checked = draft.keepPhoto;
    $<HTMLInputElement>('mp-energy').value = String(draft.dials.energy);
    $<HTMLInputElement>('mp-cuddly').value = String(draft.dials.cuddly);
    $<HTMLInputElement>('mp-cheeky').value = String(draft.dials.cheeky);
    $<HTMLInputElement>('mp-toy').value = draft.memories.toy;
    $<HTMLInputElement>('mp-food').value = draft.memories.food;
    $<HTMLInputElement>('mp-spot').value = draft.memories.spot;
    const things = $('mp-things');
    things.replaceChildren(
      ...Array.from({ length: THINGS_MAX }, (_, i) => {
        const inp = el('input');
        inp.type = 'text';
        inp.maxLength = THING_MAX;
        inp.autocomplete = 'off';
        inp.placeholder = ['stole socks', 'sang at 5am', 'chased the vacuum', '', '', ''][i] ?? '';
        inp.setAttribute('aria-label', `Thing they did ${i + 1}`);
        inp.value = draft.memories.things[i] ?? '';
        inp.addEventListener('input', () => {
          const vals = [...things.querySelectorAll('input')].map((x) => x.value.trim());
          draft.memories.things = vals.filter(Boolean).map((v) => v.slice(0, THING_MAX));
          renderSay();
        });
        return inp;
      }),
    );
    renderSpecies();
  }

  function renderSpecies(): void {
    const grid = $('mp-species');
    // the pets people most often have come first
    const order = ['dog', 'retriever', 'doodle', 'cat', 'bunny', 'guineapig', 'hamster', 'duck', 'penguin', 'frog', 'kangaroo', 'lyrebird', 'cockatoo', 'dragon', 'slime'];
    const rank = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
    const packs = (snap?.packs ?? []).filter((p) => p.builtIn && p.manifest.type === 'procedural' && (SPECIES_IDS as readonly string[]).includes(p.manifest.id)).sort((a, b) => rank(a.manifest.id) - rank(b.manifest.id));
    grid.replaceChildren(
      ...packs.map((p) => {
        const id = p.manifest.id;
        const card = el('div', 'card');
        card.role = 'radio';
        card.tabIndex = 0;
        card.setAttribute('aria-checked', String(id === draft.species));
        const thumb = el('div', 'thumb');
        if (p.portraitUrl) {
          const img = el('img');
          img.src = p.portraitUrl;
          img.alt = '';
          img.decoding = 'async';
          thumb.append(img);
        }
        card.append(thumb, el('span', 'name', kindOf(id).replace(/^./, (c) => c.toUpperCase())));
        const pick = () => {
          draft.species = id;
          $<HTMLInputElement>('mp-name').placeholder = getSpecies(id)?.defaultName ?? '';
          renderSpecies();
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
  }

  function renderWhere(): void {
    const sel = $<HTMLSelectElement>('mp-where');
    const s = snap?.settings;
    if (!s) return;
    const atCap = s.pets.length >= petCap(s.maxPets);
    const opts: HTMLOptionElement[] = [];
    const add = new Option('Add as a new pet', 'new');
    add.disabled = atCap && draft.target !== 'new';
    opts.push(add);
    for (const p of s.pets) opts.push(new Option(p.id === draft.target && p.profile ? `Update ${nameOf(p)}` : `Turn ${nameOf(p)} into them`, p.id));
    sel.replaceChildren(...opts);
    if (atCap && draft.target === 'new') draft.target = s.pets[0]?.id ?? 'new';
    sel.value = draft.target;
    const cur = s.pets.find((p) => p.id === draft.target);
    $('mp-where-help').textContent =
      draft.target === 'new' ? 'A new pet joins the ones you have.' : cur && cur.species !== draft.species ? `${nameOf(cur)} goes to Bring back; you can have them back any time.` : atCap ? 'Three pets is the most for now.' : 'A new pet, or one you have now.';
  }

  /** "They might say": a few memory lines, made the way the pet makes them. */
  function renderSay(): void {
    const box = $('mp-say');
    const profile = currentProfile();
    const out: string[] = [];
    const kidMode = snap?.settings.kidMode ?? false;
    const keys = new Set<string>();
    for (const t of ['feed', 'play', 'idle', 'tap', 'morning'] as MemoryTrigger[]) {
      const lines = memoryLineCandidates(profile, t, { species: draft.species, kidMode, memorial: draft.memorial });
      // one line per memory, so the preview shows the range
      const pick = lines.find((l) => !keys.has(l.key));
      if (pick) {
        out.push(pick.say);
        keys.add(pick.key);
      }
      if (out.length >= 3) break;
    }
    box.hidden = out.length === 0;
    box.replaceChildren(el('span', 'mp-say-label', `${draft.name || getSpecies(draft.species)?.defaultName || 'They'} might say`), ...out.map((t) => el('span', 'mp-bubble', t)));
  }

  function currentProfile(): PetProfile | null {
    return sanitizePetProfile({ memorial: draft.memorial, dials: sanitizeDials(draft.dials), memories: draft.memories });
  }

  function colourChoice(): PetColorChoice | null {
    const c = draft.colour;
    if (!c.body) return null;
    const out: CustomColor = { body: c.body };
    if (c.belly) out.belly = c.belly;
    if (c.markings) out.markings = c.markings;
    if (c.eyes) out.eyes = c.eyes;
    return { custom: out };
  }

  /**
   * A cat twin made from a photo starts in the closest coat (tuxedo, tortie, tabby…; src/shared/coat.ts). A cat that
   * already has a coat or markings keeps them; the owner can change it in Coat & markings.
   */
  function startingCoat(): { coat?: { coat: string } } {
    const c = colourChoice();
    if (!c || !isCustomChoice(c) || !PATTERN_SPECIES.has(draft.species)) return {};
    const cur = snap?.settings.pets.find((p) => p.id === draft.target);
    if (cur && cur.species === draft.species && cur.coat) return {};
    return { coat: { coat: coatFromColours(c.custom) } };
  }

  // ------------------------------------------------------------ photo

  function clearPhoto(): void {
    photoCanvas.style.width = '';
    photoCanvas.width = 320;
    photoCanvas.height = 240;
    photoCtx.clearRect(0, 0, 320, 240);
    $('mp-photo-box').classList.remove('has-photo');
    $<HTMLButtonElement>('mp-auto').disabled = true;
    $('mp-forget').hidden = true;
  }

  /** Draw a decoded image at ≤ PHOTO_SIDE on the tap canvas; keeps its pixels for sampling. */
  function drawPhoto(src: CanvasImageSource, w: number, h: number): void {
    const k = Math.min(1, PHOTO_SIDE / Math.max(w, h, 1));
    const cw = Math.max(1, Math.round(w * k));
    const ch = Math.max(1, Math.round(h * k));
    photoCanvas.width = cw;
    photoCanvas.height = ch;
    // a tiny photo still shows big enough to tap (CSS scales the canvas; taps map through its on-screen size)
    const up = Math.max(1, Math.min(MIN_PHOTO_SHOW / ch, (MIN_PHOTO_SHOW * 1.6) / cw));
    photoCanvas.style.width = up > 1 ? `${Math.round(cw * up)}px` : '';
    photoCtx.drawImage(src, 0, 0, cw, ch);
    photoBase = photoCtx.getImageData(0, 0, cw, ch);
    pixels = { data: photoBase.data, width: cw, height: ch };
    $('mp-photo-box').classList.add('has-photo');
    $<HTMLButtonElement>('mp-auto').disabled = false;
    $('mp-forget').hidden = false;
    drawMarks();
    renderSwatches(); // the tap hint now says to tap the photo
  }

  async function drawPhotoFrom(url: string, isNew: boolean): Promise<void> {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => undefined);
    if (!img.naturalWidth) return;
    drawPhoto(img, img.naturalWidth, img.naturalHeight);
    if (!isNew) draft.photoMode = 'keep';
  }

  async function choosePhoto(): Promise<void> {
    if (!bridge) return;
    const status = $('mp-photo-note');
    const r = await bridge.choosePhoto();
    if (!r) return;
    if (!r.ok) {
      if (r.message) status.textContent = r.message;
      return;
    }
    try {
      // EXIF orientation applied, so a phone photo is the right way up
      const bmp = await createImageBitmap(new Blob([r.bytes as BlobPart], { type: r.mime }), { imageOrientation: 'from-image' });
      for (const k of SLOTS) delete marks[k];
      drawPhoto(bmp, bmp.width, bmp.height);
      bmp.close();
      draft.photoJpeg = await encodeJpeg();
      draft.photoMode = 'replace';
      status.textContent = 'Now tap their coat. Or let Perch pick.';
    } catch {
      status.textContent = "Perch can't read that photo. Try a JPEG or PNG.";
    }
  }

  /** The kept copy: the tap canvas without marks, as a JPEG within the card limit. */
  async function encodeJpeg(): Promise<Uint8Array | null> {
    if (!photoBase) return null;
    const c = document.createElement('canvas');
    c.width = photoBase.width;
    c.height = photoBase.height;
    c.getContext('2d')!.putImageData(photoBase, 0, 0);
    for (const q of [0.85, 0.72, 0.6, 0.45]) {
      const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/jpeg', q));
      if (!blob) return null;
      if (blob.size <= PHOTO_MAX_BYTES) return new Uint8Array(await blob.arrayBuffer());
    }
    return null;
  }

  function drawMarks(): void {
    if (!photoBase) return;
    photoCtx.putImageData(photoBase, 0, 0);
    const r = Math.max(6, Math.round(Math.max(photoCanvas.width, photoCanvas.height) / 40));
    for (const k of SLOTS) {
      const m = marks[k];
      if (!m) continue;
      photoCtx.beginPath();
      photoCtx.arc(m.x, m.y, r, 0, Math.PI * 2);
      photoCtx.fillStyle = draft.colour[k] ?? '#fff';
      photoCtx.fill();
      photoCtx.lineWidth = Math.max(2, r / 3);
      photoCtx.strokeStyle = '#fff';
      photoCtx.stroke();
      photoCtx.lineWidth = 1;
      photoCtx.strokeStyle = 'rgba(0,0,0,.45)';
      photoCtx.stroke();
    }
  }

  photoCanvas.addEventListener('click', (e) => {
    if (!pixels) return;
    const rect = photoCanvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * photoCanvas.width;
    const y = ((e.clientY - rect.top) / rect.height) * photoCanvas.height;
    const hex = samplePatch(pixels, x, y, Math.max(3, Math.round(photoCanvas.width / 80)));
    if (!hex) return;
    draft.colour[target] = hex;
    marks[target] = { x, y };
    drawMarks();
    const next = SLOTS.slice(0, 3).find((k) => !draft.colour[k]);
    if (next) target = next;
    updatePreviewColour();
    renderSwatches();
  });

  function pickAutomatically(): void {
    if (!pixels) return;
    const c = autoPalette(pixels);
    if (!c) return;
    const eyes = draft.colour.eyes;
    draft.colour = { ...c, ...(eyes ? { eyes } : {}) };
    for (const k of ['body', 'belly', 'markings'] as const) delete marks[k];
    drawMarks();
    updatePreviewColour();
    renderSwatches();
    $('mp-photo-note').textContent = 'Picked from the middle of the photo. Tap to fine-tune.';
  }

  function renderSwatches(): void {
    const box = $('mp-swatches');
    box.replaceChildren(
      ...SLOTS.map((k) => {
        const b = el('button', 'mp-swatch');
        b.type = 'button';
        b.role = 'radio';
        b.setAttribute('aria-checked', String(k === target));
        const dot = el('span', 'mp-dot');
        const hex = draft.colour[k];
        if (hex) dot.style.background = hex;
        else dot.classList.add('mp-dot-empty'); // not 'empty': the Den's .empty (empty states) adds a 60px margin
        b.append(dot, el('span', 'mp-swatch-label', SLOT_LABEL[k]));
        b.title = hex ? `${SLOT_LABEL[k]} ${hex}. Tap the photo to change it.` : `Tap the photo to set the ${SLOT_LABEL[k].toLowerCase()}.`;
        b.addEventListener('click', () => {
          target = k;
          renderSwatches();
        });
        if (hex) {
          const x = el('span', 'x', '✕');
          x.setAttribute('role', 'button');
          x.setAttribute('aria-label', `Clear the ${SLOT_LABEL[k].toLowerCase()}`);
          x.addEventListener('click', (ev) => {
            ev.stopPropagation();
            delete draft.colour[k];
            delete marks[k];
            drawMarks();
            updatePreviewColour();
            renderSwatches();
          });
          b.append(x);
        }
        return b;
      }),
    );
    $('mp-tap-hint').textContent = pixels ? `Tap the photo to set the ${SLOT_LABEL[target].toLowerCase()}.` : 'Choose a photo to pick colours from it.';
  }

  // ------------------------------------------------------------ 3D preview (the Den's own Pet3D)

  function ensurePreview(): void {
    const pack = packFor(draft.species);
    if (!pack) return;
    if (!pet3d) {
      try {
        pet3d = new Pet3D(preview, 'high');
      } catch {
        preview.hidden = true; // no WebGL: the swatches still show the colours
        return;
      }
      pet3d.setSize(200, 200);
    }
    const key = `${draft.species}`;
    if (pet3dFor !== key) {
      pet3dFor = key;
      const p = pet3d;
      void p.load(pack, colourChoice() ?? undefined).then(() => {
        p.setWear(draft.memorial && draft.halo ? { head: 'halo' } : {});
      });
    } else updatePreviewColour();
  }

  function updatePreviewColour(): void {
    if (!pet3d || pet3dFor !== draft.species) return;
    pet3d.setColor(colourChoice() ?? pet3d.colors()[0]?.id ?? 'default');
    pet3d.setWear(draft.memorial && draft.halo ? { head: 'halo' } : {});
  }

  function tick(): void {
    tickTimer = null;
    if (!pet3d || sheet.hidden || step !== 1 || document.hidden) return;
    const now = performance.now();
    const dt = lastTick ? Math.min(0.1, (now - lastTick) / 1000) : 0.05;
    lastTick = now;
    const t = now / 1000;
    pet3d.setPose({ anim: 'idle', facing: 1, glance: { x: Math.sin(t * 0.6) * 0.5, y: Math.cos(t * 0.45) * 0.25 }, micro: [] });
    pet3d.frame(dt);
    tickTimer = window.setTimeout(tick, 50);
  }
  function startTick(): void {
    lastTick = 0;
    if (tickTimer === null) tick();
  }
  function stopTick(): void {
    if (tickTimer !== null) clearTimeout(tickTimer);
    tickTimer = null;
  }
  document.addEventListener('visibilitychange', () => !document.hidden && startTick());

  // ------------------------------------------------------------ save

  async function save(): Promise<void> {
    if (!bridge) return;
    const btn = $<HTMLButtonElement>('mp-save');
    btn.disabled = true;
    const status = $('mp-status');
    status.textContent = 'Saving…';
    let mode: PhotoMode = draft.photoMode;
    let photo: Uint8Array | null = null;
    if (!draft.keepPhoto) mode = 'forget';
    else if (mode === 'replace') photo = draft.photoJpeg ?? (await encodeJpeg());
    if (mode === 'replace' && !photo) mode = 'keep';
    const req = {
      target: draft.target,
      species: draft.species,
      name: sanitizePetName(draft.name),
      color: colourChoice(),
      profile: currentProfile(),
      halo: draft.memorial && draft.halo,
      ...startingCoat(),
    };
    const r = await bridge.apply(req, photo, mode).catch(() => null);
    btn.disabled = false;
    if (!r) {
      status.textContent = 'That did not work. Try again.';
      return;
    }
    if (!r.ok) {
      status.textContent = r.message;
      return;
    }
    photoCache.clear();
    close();
    $('mp-entry-help').textContent = r.message;
    const fresh = await api.get();
    if (fresh) onSnapshotInternal(fresh);
  }

  // ------------------------------------------------------------ Remember them

  async function rememberCard(p: PetInstance, live: boolean, compact: boolean): Promise<HTMLElement> {
    const card = el('div', `mp-remember${compact ? ' compact' : ''}`);
    const pic = el('div', 'mp-remember-pic');
    const img = el('img');
    img.alt = '';
    const url = await photoOf(p.id);
    if (url) img.src = url;
    else {
      const portrait = packFor(p.species)?.portraitUrl;
      if (portrait) img.src = portrait;
      pic.classList.add('portrait');
    }
    pic.append(img);
    const text = el('div', 'mp-remember-text');
    // the Scrapbook has its own Remember them heading; the Home card says it on the card
    if (compact) text.append(el('span', 'mp-remember-kicker', 'Remember them'));
    text.append(el('span', 'mp-remember-name', nameOf(p)));
    const m = p.profile?.memories ?? emptyMemories();
    const facts: string[] = [];
    if (m.toy) facts.push(`Favourite toy: ${m.toy}`);
    if (m.food) facts.push(`Favourite food: ${m.food}`);
    if (m.spot) facts.push(`Favourite spot: ${m.spot}`);
    if (facts.length) text.append(el('span', 'mp-remember-facts', facts.join(' · ')));
    if (m.things.length && !compact) {
      const ul = el('ul', 'mp-remember-things');
      for (const t of m.things) ul.append(el('li', '', t));
      text.append(ul);
    } else if (m.things.length) text.append(el('span', 'mp-remember-facts', m.things.slice(0, 2).join(' · ')));
    if (!m.toy && !m.food && !m.spot && !m.things.length) text.append(el('span', 'mp-remember-facts', `A ${kindOf(p.species)}, here on your desk.`));
    const acts = el('div', 'mp-remember-actions');
    if (live) {
      const edit = el('button', 'secondary small', 'Edit');
      edit.type = 'button';
      edit.addEventListener('click', () => void open(p));
      acts.append(edit);
    }
    if (url && !compact) {
      const forget = el('button', 'danger', 'Forget the photo');
      forget.type = 'button';
      forget.addEventListener('click', async () => {
        await bridge?.forgetPhoto(p.id);
        photoCache.delete(p.id);
        if (snap) void renderRemember(snap);
      });
      acts.append(forget);
    }
    if (acts.childElementCount) text.append(acts);
    card.append(pic, text);
    return card;
  }

  let rememberKey = '';
  async function renderRemember(next: SettingsSnapshot): Promise<void> {
    const s = next.settings;
    const live = s.pets.filter((p) => p.profile?.memorial);
    const away = s.petsAway.filter((p) => p.profile?.memorial);
    const key = JSON.stringify([live, away, [...photoCache.keys()]]);
    if (key === rememberKey) return;
    rememberKey = key;
    const sb = $('sbRemember');
    const sbCards = await Promise.all([...live.map((p) => rememberCard(p, true, false)), ...away.map((p) => rememberCard(p, false, false))]);
    sb.replaceChildren(...sbCards);
    $('sbRememberBox').hidden = sbCards.length === 0;
    const home = $('homeRemember');
    const homeCards = await Promise.all(live.slice(0, 1).map((p) => rememberCard(p, true, true)));
    home.replaceChildren(...homeCards);
    home.hidden = homeCards.length === 0;
  }

  // ------------------------------------------------------------ wiring

  $('mp-open').addEventListener('click', () => void open(null));
  $('mp-close').addEventListener('click', close);
  sheet.addEventListener('click', (e) => {
    if (e.target === sheet) close();
  });
  sheet.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      close();
      e.stopPropagation();
    }
  });
  $('mp-back').addEventListener('click', () => showStep(step - 1));
  $('mp-next').addEventListener('click', () => showStep(step + 1));
  $('mp-skip').addEventListener('click', skip);
  $('mp-save').addEventListener('click', () => void save());
  for (const li of sheet.querySelectorAll<HTMLElement>('.mp-steps li')) li.addEventListener('click', () => showStep(Number(li.dataset.step)));
  $<HTMLInputElement>('mp-name').addEventListener('input', (e) => {
    draft.name = (e.target as HTMLInputElement).value.slice(0, 24);
  });
  $<HTMLInputElement>('mp-memorial').addEventListener('change', (e) => {
    draft.memorial = (e.target as HTMLInputElement).checked;
    if (!draft.memorial) draft.halo = false;
    $('mp-halo-row').hidden = !draft.memorial;
    $<HTMLInputElement>('mp-halo').checked = draft.halo;
  });
  $<HTMLInputElement>('mp-halo').addEventListener('change', (e) => {
    draft.halo = (e.target as HTMLInputElement).checked;
  });
  $<HTMLInputElement>('mp-keep').addEventListener('change', (e) => {
    draft.keepPhoto = (e.target as HTMLInputElement).checked;
  });
  $('mp-choose').addEventListener('click', () => void choosePhoto());
  $('mp-auto').addEventListener('click', pickAutomatically);
  $('mp-forget').addEventListener('click', () => {
    pixels = null;
    photoBase = null;
    for (const k of SLOTS) delete marks[k];
    draft.photoJpeg = null;
    draft.photoMode = 'forget';
    clearPhoto();
    renderSwatches();
    $('mp-photo-note').textContent = 'The photo will be forgotten when you save. The colours stay.';
  });
  for (const k of ['energy', 'cuddly', 'cheeky'] as const) {
    $<HTMLInputElement>(`mp-${k}`).addEventListener('input', (e) => {
      draft.dials[k] = Number((e.target as HTMLInputElement).value);
    });
  }
  $('mp-dials-reset').addEventListener('click', () => {
    draft.dials = neutralDials();
    fillFields();
  });
  for (const k of ['toy', 'food', 'spot'] as const) {
    $<HTMLInputElement>(`mp-${k}`).maxLength = MEMORY_TEXT_MAX;
    $<HTMLInputElement>(`mp-${k}`).addEventListener('input', (e) => {
      draft.memories[k] = (e.target as HTMLInputElement).value.slice(0, MEMORY_TEXT_MAX);
      renderSay();
    });
  }
  $<HTMLSelectElement>('mp-where').addEventListener('change', (e) => {
    draft.target = (e.target as HTMLSelectElement).value;
    renderWhere();
  });
  // "Include the photo" on the pet card: only for a pet with a kept photo
  const cardPet = document.getElementById('card-pet') as HTMLSelectElement | null;
  cardPet?.addEventListener('change', () => void syncCardPhoto());
  async function syncCardPhoto(): Promise<void> {
    const s = snap?.settings;
    const row = document.getElementById('card-photo-row');
    if (!s || !row) return;
    const id = (cardPet && !cardPet.hidden && cardPet.value) || s.pets[0]?.id;
    const has = !!id && !!(await photoOf(id));
    row.hidden = !has;
    const box = document.getElementById('card-photo') as HTMLInputElement | null;
    if (!has && box) box.checked = false;
  }

  decorateRowLabels(sheet);

  function onSnapshotInternal(next: SettingsSnapshot): void {
    snap = next;
    if (!bridge) {
      $('mp-open').setAttribute('disabled', '');
      return;
    }
    void renderRemember(next);
    void syncCardPhoto();
    if (!sheet.hidden && step === 3) renderWhere();
  }

  return {
    onSnapshot: onSnapshotInternal,
    rowButton(p) {
      if (!bridge) return null;
      const b = el('button', '', p.profile ? 'Edit memories…' : '💛 Make it like my pet…');
      b.type = 'button';
      b.title = p.profile ? 'Their look, ways and memories' : 'Give this pet the look, ways and memories of your real pet';
      b.addEventListener('click', () => void open(p));
      return b;
    },
    async hasPhoto(petId) {
      return !!(await photoOf(petId));
    },
  };
}
