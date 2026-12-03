/**
 * Desk friends (design/desk-friends.md): pet cards out and visitors in. Local files only; nothing here touches the
 * network. The card format and its checks are pure (src/shared/friends/card.ts); the visit is the household's
 * (src/main/household.ts, src/shared/friends/visit.ts). This file is the Electron side: dialogs, files and IPC.
 *
 * Kid-safe mode: saving a card is sharing, so it goes behind the grown-up check. Opening a card stays allowed
 * (research item #9: "Kid-safe mode should allow Pet cards only"); its name and bio pass the kid-safe filter.
 */
import { app, dialog, ipcMain, nativeImage, type IpcMainInvokeEvent, type MessageBoxOptions } from 'electron';
import { existsSync, promises as fs } from 'node:fs';
import path from 'node:path';
import { buildCard, base64ToBytes, CARD_ERROR_COPY, CARD_EXT, CARD_MAX_BYTES, cardFileName, cleanText, BIO_MAX, parseCard, PORTRAIT_MAX_BYTES, serializeCard, type PetCard } from '../shared/friends/card.js';
import type { FriendResult } from '../shared/ipc.js';
import { getSpecies } from '../shared/species/index.js';
import type { Household } from './household.js';
import type { PackManager } from './packs.js';
import type { SettingsStore } from './settings-store.js';
import { setOpenCardHandler, settingsWindow } from './settings-window.js';

export interface FriendsDeps {
  store: SettingsStore;
  packs: PackManager;
  household: Household;
  /** run a native dialog with the overlays out of the way (index.ts yieldDialog) */
  yieldDialog<T>(fn: () => T | Promise<T>): Promise<T>;
  /** push a fresh snapshot to the Den */
  push(): void;
  /** wardrobe ids the pet wears, if a wardrobe exists (cosmetic; empty when none) */
  accessories?(petId: string): string[];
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

const PORTRAIT_SIDE = 256;

/** The species portrait (resources/portraits in a build, the gallery shots in dev), 256 px PNG, else null. */
function portraitFor(packs: PackManager, species: string): Uint8Array | null {
  const dirs = [packs.portraitsDir];
  if (!app.isPackaged) dirs.push(path.join(app.getAppPath(), 'docs', 'screenshots', 'pets'));
  for (const dir of dirs) {
    const file = path.join(dir, `${species}.png`);
    if (!existsSync(file)) continue;
    const img = nativeImage.createFromPath(file);
    if (img.isEmpty()) continue;
    const png = img.resize({ width: PORTRAIT_SIDE, height: PORTRAIT_SIDE, quality: 'good' }).toPNG();
    if (png.length <= PORTRAIT_MAX_BYTES) return new Uint8Array(png);
  }
  return null;
}

function speciesName(species: string): string {
  return getSpecies(species)?.name ?? species;
}

export function registerFriends(d: FriendsDeps): void {
  const hh = d.household;
  hh.onVisitChanged = () => d.push();
  const fromSettings = (e: IpcMainInvokeEvent): boolean => !!e.senderFrame && e.senderFrame === e.sender.mainFrame && settingsWindow()?.webContents === e.sender;
  const box = (opts: MessageBoxOptions) => {
    const parent = settingsWindow();
    return d.yieldDialog(() => (parent && !parent.isDestroyed() ? dialog.showMessageBox(parent, opts) : dialog.showMessageBox(opts)));
  };

  /** "Share my pet card": build, (grown-up check in kid-safe mode), save. */
  const exportCard = async (petId: unknown, bio: unknown): Promise<FriendResult> => {
    const s = d.store.get();
    const inst = s.pets.find((p) => p.id === petId) ?? s.pets[0];
    if (!inst) return { ok: false, message: 'There is no pet to share.' };
    const pc = hh.pet(inst.id);
    const name = pc?.petName() ?? inst.name;
    if (s.kidMode) {
      const g = await box({
        type: 'question',
        title: 'Grown-up check',
        message: `Save ${name}'s pet card to share?`,
        detail: "A pet card is a small file with your pet's kind, colour, name and a short line. Nothing else goes in it. Is a grown-up OK with sharing it?",
        buttons: ['Yes, a grown-up agrees', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
      });
      if (g.response !== 0) return { ok: false, cancelled: true };
    }
    const card = buildCard(
      { species: inst.species, color: inst.color, name, bio: cleanText(bio, BIO_MAX), accessories: d.accessories?.(inst.id) ?? [], portraitPng: portraitFor(d.packs, inst.species) },
      { kidMode: s.kidMode },
    );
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
    let icon: Electron.NativeImage | undefined;
    const bytes = card.portrait ? base64ToBytes(card.portrait) : null;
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

  ipcMain.handle('friends:export', (e, petId: unknown, bio: unknown) => (fromSettings(e) ? exportCard(petId, bio) : null));
  ipcMain.handle('friends:open', (e) => (fromSettings(e) ? openDialog() : null));
  ipcMain.handle('friends:import-text', (e, text: unknown) => (fromSettings(e) ? importText(text) : null));
  ipcMain.handle('friends:send-home', (e) => {
    if (!fromSettings(e)) return null;
    hh.sendVisitorHome();
    d.push();
    return { ok: true, message: '' };
  });

  setOpenCardHandler(() => void report(openDialog()));
  openHandler = (file) => void report(importFile(file));
  for (const f of pendingOpen.splice(0)) openHandler(f);
}
