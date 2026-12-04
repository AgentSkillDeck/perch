/**
 * Desk friends (design/desk-friends.md): pet cards out and visitors in. Local files only; nothing here touches the
 * network. The card format and its checks are pure (src/shared/friends/card.ts); the visit is the household's
 * (src/main/household.ts, src/shared/friends/visit.ts). This file is the Electron side: dialogs, files and IPC.
 *
 * Kid-safe mode: saving a card is sharing, so it goes behind the grown-up check. Opening a card stays allowed
 * (research item #9: "Kid-safe mode should allow Pet cards only"); its name and bio pass the kid-safe filter.
 */
import { app, clipboard, dialog, ipcMain, nativeImage, type IpcMainInvokeEvent, type MessageBoxOptions } from 'electron';
import { existsSync, promises as fs } from 'node:fs';
import path from 'node:path';
import { buildCard, base64ToBytes, photoBytes, pngSize, bytesToBase64, validPortrait, CARD_ERROR_COPY, CARD_EXT, CARD_MAX_BYTES, cardFileName, cleanText, BIO_MAX, parseCard, serializeCard, type PetCard } from '../shared/friends/card.js';
import { cardLinkFor, copiedMessage } from '../shared/friends/card-link.js';
import type { FriendResult } from '../shared/ipc.js';
import type { PetInstance } from '../shared/settings.js';
import { getSpecies } from '../shared/species/index.js';
import { effectiveWear } from '../shared/wardrobe.js';
import type { Household } from './household.js';
import type { OverlayManager } from './overlay-manager.js';
import type { PetController } from './pet-controller.js';
import { captureRect } from './share/index.js';
import { roundBitmap } from '../shared/friends/round-photo.js';
import type { PackManager } from './packs.js';
import type { SettingsStore } from './settings-store.js';
import { setOpenCardHandler, settingsWindow } from './settings-window.js';

export interface FriendsDeps {
  store: SettingsStore;
  packs: PackManager;
  overlays: OverlayManager;
  household: Household;
  /** run a native dialog with the overlays out of the way (index.ts yieldDialog) */
  yieldDialog<T>(fn: (signal?: AbortSignal) => T | Promise<T>): Promise<T>;
  /** push a fresh snapshot to the Den */
  push(): void;
  /** open the Den on a pane (the dev aid's Den shot) */
  openDen?(pane: string): void;
  /** "Make one like my pet": this pet's kept photo (src/main/my-pet.ts), for "Include the photo" */
  photoFor?(petId: string): Promise<Uint8Array | null>;
}

// macOS: double-clicking a .perchpet (electron-builder fileAssociations) can arrive before the app is ready
const pendingOpen: string[] = [];
let openHandler: ((file: string) => void) | null = null;
app.on('open-file', (e, file) => {
  if (!file.toLowerCase().endsWith(`.${CARD_EXT}`)) return;
  e.preventDefault();
  if (openHandler) openHandler(file);
  else pendingOpen.push(file);
});
// Windows and Linux: the file comes as an argument, to the first launch or to the running Perch (second-instance)
const cardArg = (argv: readonly string[]): string | undefined => argv.find((x) => !x.startsWith('-') && x.toLowerCase().endsWith(`.${CARD_EXT}`));
app.on('second-instance', (_e, argv) => {
  const file = cardArg(argv);
  if (!file) return;
  if (openHandler) openHandler(file);
  else pendingOpen.push(file);
});
if (process.platform !== 'darwin') {
  const first = cardArg(process.argv.slice(1));
  if (first) pendingOpen.push(first);
}

const PORTRAIT_SIDE = 256;

/** At most 256 px on the long side, as PNG bytes within the card's limit, else null. */
function portraitBytes(img: Electron.NativeImage): Uint8Array | null {
  if (img.isEmpty()) return null;
  const { width, height } = img.getSize();
  const k = PORTRAIT_SIDE / Math.max(width, height, 1);
  const out = k < 1 ? img.resize({ width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)), quality: 'good' }) : img;
  const png = new Uint8Array(out.toPNG({ scaleFactor: 1 }));
  // the same check import runs: a portrait that would be dropped is not used (the caller falls back)
  return validPortrait(bytesToBase64(png)) ? png : null;
}

/** The pet as it looks now (its own colours): Perch's own overlay window only, never the screen. */
async function livePortrait(overlays: OverlayManager, pc: PetController | null): Promise<Uint8Array | null> {
  if (!pc || pc.isShy()) return null;
  try {
    const snap = pc.snapshot();
    // the card leaves the computer: no bubbles at all (the companions' too), only the pet
    const restore = await overlays.hideChatForCapture(snap.displayId, '.cbubble, #emoji-floaters, #season-edge');
    try {
      await new Promise((r) => setTimeout(r, 180)); // a frame with the bubbles hidden (as Share's photo waits)
      const r = await overlays.captureRegion(snap.displayId, captureRect(pc.snapshot(), false));
      return r ? portraitBytes(r.image) : null;
    } finally {
      restore();
    }
  } catch {
    return null;
  }
}

/** The species portrait (resources/portraits in a build, the gallery shots in dev), 256 px PNG, else null. */
function portraitFor(packs: PackManager, species: string): Uint8Array | null {
  const dirs = [packs.portraitsDir];
  if (!app.isPackaged) dirs.push(path.join(app.getAppPath(), 'docs', 'screenshots', 'pets'));
  for (const dir of dirs) {
    const file = path.join(dir, `${species}.png`);
    if (!existsSync(file)) continue;
    const png = portraitBytes(nativeImage.createFromPath(file));
    if (png) return png;
  }
  return null;
}

/** A household pet → its card: the live portrait if it can be taken, else the species portrait. */
async function makeCard(d: FriendsDeps, inst: PetInstance, bio: unknown, includePhoto = false): Promise<PetCard> {
  const s = d.store.get();
  const pc = d.household.pet(inst.id);
  const live = s.paused ? null : await livePortrait(d.overlays, pc);
  // the real pet's photo travels only when the user ticked "Include the photo"
  const photoJpeg = includePhoto && d.photoFor ? await d.photoFor(inst.id) : null;
  return buildCard(
    { species: inst.species, color: inst.color, name: pc?.petName() ?? inst.name, bio: cleanText(bio, BIO_MAX), accessories: Object.values(effectiveWear(inst.wear, s.wardrobe)), portraitPng: live ?? portraitFor(d.packs, inst.species), profile: inst.profile ?? null, photoJpeg, includePhoto },
    { kidMode: s.kidMode },
  );
}

function speciesName(species: string): string {
  return getSpecies(species)?.name ?? species;
}

/** Side of the round photo in the visit prompt. */
const PHOTO_ICON_SIDE = 96;

/**
 * A card's photo as a small round icon for the visit prompt, or undefined. The card's own bytes only (photoBytes:
 * JPEG or PNG, size and pixel caps checked from the header before decoding); anything malformed gives no photo.
 */
export function photoIcon(card: Pick<PetCard, 'photo'>): Electron.NativeImage | undefined {
  try {
    const bytes = card.photo ? photoBytes(card.photo) : null;
    if (!bytes) return undefined;
    const img = nativeImage.createFromBuffer(Buffer.from(bytes));
    if (img.isEmpty()) return undefined;
    const { width, height } = img.getSize();
    const s = Math.min(width, height);
    if (s < 1) return undefined;
    const square = img.crop({ x: Math.floor((width - s) / 2), y: Math.floor((height - s) / 2), width: s, height: s }).resize({ width: PHOTO_ICON_SIDE, height: PHOTO_ICON_SIDE, quality: 'good' });
    const bmp = square.toBitmap();
    if (bmp.length !== PHOTO_ICON_SIDE * PHOTO_ICON_SIDE * 4) return undefined;
    const round = nativeImage.createFromBitmap(Buffer.from(roundBitmap(new Uint8Array(bmp), PHOTO_ICON_SIDE)), { width: PHOTO_ICON_SIDE, height: PHOTO_ICON_SIDE });
    return round.isEmpty() ? undefined : round;
  } catch {
    return undefined;
  }
}

export function registerFriends(d: FriendsDeps): void {
  const hh = d.household;
  hh.onVisitChanged = () => d.push();
  const fromSettings = (e: IpcMainInvokeEvent): boolean => !!e.senderFrame && e.senderFrame === e.sender.mainFrame && settingsWindow()?.webContents === e.sender;
  const box = (opts: MessageBoxOptions) => {
    const parent = settingsWindow();
    return d.yieldDialog((signal) => (parent && !parent.isDestroyed() ? dialog.showMessageBox(parent, { ...opts, signal }) : dialog.showMessageBox({ ...opts, signal })));
  };

  /** "Share my pet card": build, (grown-up check in kid-safe mode), save. */
  const exportCard = async (petId: unknown, bio: unknown, includePhoto: unknown): Promise<FriendResult> => {
    const s = d.store.get();
    const inst = s.pets.find((p) => p.id === petId) ?? s.pets[0];
    if (!inst) return { ok: false, message: 'There is no pet to share.' };
    const pc = hh.pet(inst.id);
    const name = pc?.petName() ?? inst.name;
    const card = await makeCard(d, inst, bio, includePhoto === true);
    const parent = settingsWindow();
    const opts = {
      title: 'Save pet card',
      defaultPath: path.join(app.getPath('documents'), cardFileName(card)),
      filters: [{ name: 'Perch pet card', extensions: [CARD_EXT] }],
    };
    const r = await d.yieldDialog(() => (parent && !parent.isDestroyed() ? dialog.showSaveDialog(parent, opts) : dialog.showSaveDialog(opts)));
    if (r.canceled || !r.filePath) return { ok: false, cancelled: true };
    const file = r.filePath.toLowerCase().endsWith(`.${CARD_EXT}`) ? r.filePath : `${r.filePath}.${CARD_EXT}`;
    try {
      await fs.writeFile(file, serializeCard(card), 'utf8');
    } catch {
      return { ok: false, message: 'Could not save the card there. Try another folder.' };
    }
    return { ok: true, message: `Saved ${path.basename(file)}. Send it to a friend; they open it in their Perch.` };
  };

  /**
   * "Copy link": the card as a web link anyone can open (src/shared/friends/card-link.ts): no photo, no portrait, so
   * nothing is captured. A link travels further than a file, so in kid-safe mode a grown-up says yes first.
   */
  const copyLink = async (petId: unknown, bio: unknown): Promise<FriendResult> => {
    const s = d.store.get();
    const inst = s.pets.find((p) => p.id === petId) ?? s.pets[0];
    if (!inst) return { ok: false, message: 'There is no pet to share.' };
    if (s.kidMode) {
      const r = await box({
        type: 'question',
        title: 'Grown-up check',
        message: 'Kid-safe replies are on. Is a grown-up sharing this link?',
        detail: "Anyone with the link can see your pet's name and the line about them.",
        buttons: ['Yes, a grown-up agrees', 'Not now'],
        defaultId: 1,
        cancelId: 1,
      });
      if (r.response !== 0) return { ok: false, cancelled: true };
    }
    const pc = hh.pet(inst.id);
    const { url, dropped, card } = cardLinkFor(
      { species: inst.species, color: inst.color, name: pc?.petName() ?? inst.name, bio: cleanText(bio, BIO_MAX), accessories: Object.values(effectiveWear(inst.wear, s.wardrobe)), profile: inst.profile ?? null },
      { kidMode: s.kidMode },
    );
    clipboard.writeText(url);
    return { ok: true, message: copiedMessage(card.name || pc?.petName() || '', dropped) };
  };

  /** A card's text → a visitor (after the host says yes). */
  const importText = async (text: unknown): Promise<FriendResult> => {
    const s = d.store.get();
    const r = parseCard(text, { kidMode: s.kidMode });
    if (!r.ok) return { ok: false, message: CARD_ERROR_COPY[r.reason] };
    const card: PetCard = r.card;
    const guestName = card.name || getSpecies(card.species)?.defaultName || speciesName(card.species);
    const can = hh.mayHost(guestName);
    if (!can.ok) return { ok: false, message: can.message };
    const host = hh.lead.petName();
    // their real photo (when the card was saved with "Include the photo"), small and round; else the portrait
    let icon = photoIcon(card);
    const bytes = !icon && card.portrait ? base64ToBytes(card.portrait) : null;
    if (bytes) {
      const img = nativeImage.createFromBuffer(Buffer.from(bytes));
      if (!img.isEmpty()) icon = img.resize({ width: 96, height: 96 });
    }
    const a = await box({
      type: 'question',
      title: 'A visitor',
      message: `${guestName} would like to visit.`,
      detail: `${card.bio ? `“${card.bio}”\n\n` : ''}A ${speciesName(card.species).toLowerCase()} from a pet card. They'll say hello to ${host}, play a little, then head home. Nothing about them is saved.`,
      buttons: ['Let them in', 'Not now'],
      defaultId: 0,
      cancelId: 1,
      ...(icon ? { icon } : {}),
    });
    if (a.response !== 0) return { ok: false, cancelled: true };
    const res = hh.hostVisit(card);
    d.push();
    return res.ok ? { ok: true, message: `${guestName} is on the way!` } : { ok: false, message: res.message };
  };

  const importFile = async (file: string): Promise<FriendResult> => {
    try {
      const st = await fs.stat(file);
      if (!st.isFile()) return { ok: false, message: CARD_ERROR_COPY['not-a-card'] };
      if (st.size > CARD_MAX_BYTES) return { ok: false, message: CARD_ERROR_COPY['too-big'] };
      return await importText(await fs.readFile(file, 'utf8'));
    } catch {
      return { ok: false, message: 'Could not read that file.' };
    }
  };

  const openDialog = async (): Promise<FriendResult> => {
    const parent = settingsWindow();
    const opts = { title: 'Open a pet card', properties: ['openFile' as const], filters: [{ name: 'Perch pet card', extensions: [CARD_EXT] }] };
    const r = await d.yieldDialog(() => (parent && !parent.isDestroyed() ? dialog.showOpenDialog(parent, opts) : dialog.showOpenDialog(opts)));
    if (r.canceled || !r.filePaths[0]) return { ok: false, cancelled: true };
    return importFile(r.filePaths[0]);
  };

  /** Outside the Den (File › Open with no reply channel, a double-clicked file): say how it went in a dialog. */
  const report = async (p: Promise<FriendResult>): Promise<void> => {
    const r = await p;
    if ('cancelled' in r || r.ok) return;
    await box({ type: 'info', title: 'Pet card', message: r.message, buttons: ['OK'] });
  };

  ipcMain.handle('friends:export', (e, petId: unknown, bio: unknown, includePhoto: unknown) => (fromSettings(e) ? exportCard(petId, bio, includePhoto) : null));
  ipcMain.handle('friends:copy-link', (e, petId: unknown, bio: unknown) => (fromSettings(e) ? copyLink(petId, bio) : null));
  ipcMain.handle('friends:open', (e) => (fromSettings(e) ? openDialog() : null));
  ipcMain.handle('friends:import-text', (e, text: unknown) => (fromSettings(e) ? importText(text) : null));
  ipcMain.handle('friends:send-home', (e) => {
    if (!fromSettings(e)) return null;
    hh.sendVisitorHome();
    d.push();
    return { ok: true, message: '' };
  });

  if (!app.isPackaged) debugVisit(d);

  setOpenCardHandler(() => void report(openDialog()));
  openHandler = (file) => void report(importFile(file));
  for (const f of pendingOpen.splice(0)) openHandler(f);
}

/**
 * Dev aid (unpackaged builds only): PERCH_DEBUG_VISIT=<card file> hosts that card 3 s after launch, without the
 * dialog; PERCH_DEBUG_VISIT_SHOTS=<dir> saves Perch's own overlay around the pets every 1.5 s of the visit (the
 * overlay window's contents, never the screen).
 */
function debugVisit(d: FriendsDeps): void {
  const out = process.env.PERCH_DEBUG_CARD_OUT;
  if (out) {
    // the export path without its dialogs: build the first pet's card, save it, read it back
    setTimeout(async () => {
      const card = await makeCard(d, d.store.get().pets[0], 'Likes boxes and naps.');
      await fs.writeFile(out, serializeCard(card), 'utf8');
      const back = parseCard(await fs.readFile(out, 'utf8'), { kidMode: true });
      const bytes = back.ok && back.card.portrait ? base64ToBytes(back.card.portrait) : null;
      console.log('[perch friends] debug card:', JSON.stringify({ ok: back.ok, dropped: back.ok ? back.dropped : null, name: back.ok ? back.card.name : null, portrait: bytes ? { bytes: bytes.length, ...pngSize(bytes) } : null }));
    }, 4000);
  }
  const file = process.env.PERCH_DEBUG_VISIT;
  if (!file) return;
  const hh = d.household;
  setTimeout(async () => {
    const r = parseCard(await fs.readFile(file, 'utf8').catch(() => ''), { kidMode: d.store.get().kidMode });
    console.log('[perch friends] debug visit:', JSON.stringify(r.ok ? hh.hostVisit(r.card) : r));
  }, 3000);
  const dir = process.env.PERCH_DEBUG_VISIT_SHOTS;
  let n = 0;
  let stayTicks = 0;
  const timer = setInterval(async () => {
    const st = hh.debugState() as { visit: { phase: string } | null; run: { def: string } | null };
    if (!st.visit) return;
    console.log('[perch friends] visit', st.visit.phase, st.run?.def ?? '-', hh.all().map((pc) => Math.round(pc.stateView().x)).join(','));
    if (st.visit.phase === 'stay' && ++stayTicks === 4) hh.sendVisitorHome(); // "Say goodbye" after ~6 s
    if (dir && n === 3) d.openDen?.('pets');
    const den = settingsWindow();
    if (dir && n === 8 && den && !den.isDestroyed()) {
      await den.webContents.executeJavaScript("document.getElementById('visitor-row')?.scrollIntoView({ block: 'end' })").catch(() => undefined);
      const img = await den.webContents.capturePage();
      await fs.writeFile(path.join(dir, 'den-pets-visiting.png'), img.toPNG()).catch(() => undefined);
    }
    if (!dir) return;
    const pets = hh.all().map((pc) => pc.snapshot());
    const lead = pets[0];
    const boxes = pets.filter((p) => p.displayId === lead.displayId).map((p) => captureRect(p, true));
    const x0 = Math.min(...boxes.map((b) => b.x));
    const y0 = Math.min(...boxes.map((b) => b.y));
    const x1 = Math.max(...boxes.map((b) => b.x + b.width));
    const y1 = Math.max(...boxes.map((b) => b.y + b.height));
    const cap = await d.overlays.captureRegion(lead.displayId, { x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
    if (cap) await fs.writeFile(path.join(dir, `visit-${String(n++).padStart(3, '0')}-${st.visit.phase}.png`), cap.image.toPNG()).catch(() => undefined);
  }, 1500);
  app.on('before-quit', () => clearInterval(timer));
}
