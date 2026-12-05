/**
 * "Make one like my pet" (Den › Pets; src/renderer/settings/my-pet.ts): the native photo picker, the small kept photo
 * and the sheet's one-step save. Local files only: nothing here touches the network.
 *
 * The photo: main reads the chosen file and hands the bytes to the Den, which decodes it (EXIF orientation applied),
 * lets the user tap colours on it and makes a ≤512 px JPEG. Only that small JPEG is kept, as
 * <userData>/my-pet/<petId>.jpg, for this pet only. "Forget the photo" deletes it. Photos of pets that left the
 * household and "Bring back" for good are tidied away at launch.
 */
import { app, dialog, ipcMain, nativeImage, type IpcMainInvokeEvent } from 'electron';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { isJpeg, PHOTO_MAX_BYTES } from '../shared/friends/card.js';
import { isPetId } from '../shared/household/ids.js';
import { parseAdoptRequest } from '../shared/household/pets-actions.js';
import { MY_PET_CH, PHOTO_SIDE, type ApplyResult, type ChosenPhoto, type PhotoMode } from '../shared/my-pet/api.js';
import { filterProfile } from '../shared/my-pet/memory-lines.js';
import { convertToJpeg } from './photo-convert.js';
import type { Household } from './household.js';
import type { SettingsStore } from './settings-store.js';
import { settingsWindow } from './settings-window.js';

export interface MyPetDeps {
  store: SettingsStore;
  household: Household;
  userDataDir: string;
  /** run a native dialog with the overlays out of the way (index.ts yieldDialog) */
  yieldDialog<T>(fn: () => T | Promise<T>): Promise<T>;
  /** push a fresh snapshot to the Den */
  push(): void;
}

/** Biggest photo file the picker reads (phone photos are 2–12 MB). */
const PICK_MAX_BYTES = 40 * 1024 * 1024;
/** Formats the Den's Chromium decodes itself (so it can apply EXIF orientation). */
const DIRECT: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp' };

export function photoDir(userDataDir: string): string {
  return path.join(userDataDir, 'my-pet');
}

export function photoPath(userDataDir: string, petId: string): string | null {
  return isPetId(petId) ? path.join(photoDir(userDataDir), `${petId}.jpg`) : null;
}

/** This pet's kept photo, or null. */
export async function readPhoto(userDataDir: string, petId: string): Promise<Uint8Array | null> {
  const file = photoPath(userDataDir, petId);
  if (!file) return null;
  try {
    const b = await fs.readFile(file);
    return b.length <= PHOTO_MAX_BYTES && isJpeg(b) ? new Uint8Array(b) : null;
  } catch {
    return null;
  }
}

/** A JPEG the Den made: right magic, within the size limit, decodes, no side over PHOTO_SIDE. */
export function validDraftPhoto(bytes: unknown): Buffer | null {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0 || bytes.length > PHOTO_MAX_BYTES || !isJpeg(bytes)) return null;
  const buf = Buffer.from(bytes);
  const img = nativeImage.createFromBuffer(buf);
  if (img.isEmpty()) return null;
  const { width, height } = img.getSize();
  if (width < 1 || height < 1 || width > PHOTO_SIDE || height > PHOTO_SIDE) return null;
  return buf;
}

async function forget(userDataDir: string, petId: string): Promise<boolean> {
  const file = photoPath(userDataDir, petId);
  if (!file) return false;
  await fs.rm(file, { force: true }).catch(() => undefined);
  return true;
}

/** Delete kept photos of pets that are neither in the household nor in "Bring back". */
export async function tidyPhotos(userDataDir: string, keep: ReadonlySet<string>): Promise<number> {
  let n = 0;
  let names: string[] = [];
  try {
    names = await fs.readdir(photoDir(userDataDir));
  } catch {
    return 0;
  }
  for (const name of names) {
    const m = /^(p_[a-z0-9]{6})\.jpg$/.exec(name);
    if (!m || keep.has(m[1])) continue;
    await fs.rm(path.join(photoDir(userDataDir), name), { force: true }).catch(() => undefined);
    n++;
  }
  return n;
}

const REASON_COPY: Record<string, string> = {
  cap: 'Three pets is the most for now. Choose a pet to turn into them instead.',
  last: 'Perch needs at least one pet.',
  unknown: 'That pet has gone home. Choose another.',
  species: 'Choose the closest kind of pet first.',
  invalid: 'Something in there did not look right. Check the name and try again.',
};

export function registerMyPet(d: MyPetDeps): void {
  const fromSettings = (e: IpcMainInvokeEvent): boolean => !!e.senderFrame && e.senderFrame === e.sender.mainFrame && settingsWindow()?.webContents === e.sender;

  const s0 = d.store.get();
  void tidyPhotos(d.userDataDir, new Set([...s0.pets, ...s0.petsAway].map((p) => p.id)));

  ipcMain.handle(MY_PET_CH.choosePhoto, async (e): Promise<ChosenPhoto | null> => {
    if (!fromSettings(e)) return null;
    const parent = settingsWindow();
    const opts = { title: 'Choose a photo of your pet', properties: ['openFile' as const], filters: [{ name: 'Photos', extensions: ['jpg', 'jpeg', 'png', 'heic', 'heif', 'webp', 'gif', 'bmp', 'tif', 'tiff'] }] };
    // dev aid (unpackaged builds only): PERCH_DEBUG_MYPET_PHOTO=<file> stands in for the picker, for the capture harness
    const debugFile = !app.isPackaged ? process.env.PERCH_DEBUG_MYPET_PHOTO : undefined;
    const r = debugFile ? { canceled: false, filePaths: [debugFile] } : await d.yieldDialog(() => (parent && !parent.isDestroyed() ? dialog.showOpenDialog(parent, opts) : dialog.showOpenDialog(opts)));
    const file = r.filePaths[0];
    if (r.canceled || !file) return { ok: false, cancelled: true };
    try {
      const st = await fs.stat(file);
      if (!st.isFile() || st.size > PICK_MAX_BYTES) return { ok: false, message: 'That photo is too big. Try a smaller copy.' };
      const ext = path.extname(file).toLowerCase();
      const mime = DIRECT[ext];
      if (mime) return { ok: true, bytes: new Uint8Array(await fs.readFile(file)), mime };
      // HEIC, TIFF: nativeImage can't decode these, so macOS converts them (sips); elsewhere try nativeImage
      const converted = await convertToJpeg(file, 1600);
      if (converted) return { ok: true, bytes: new Uint8Array(converted), mime: 'image/jpeg' };
      const img = nativeImage.createFromPath(file);
      if (img.isEmpty()) return { ok: false, message: "Perch can't read that photo. Try a JPEG or PNG." };
      const { width, height } = img.getSize();
      const k = 1600 / Math.max(width, height, 1);
      const small = k < 1 ? img.resize({ width: Math.round(width * k), height: Math.round(height * k), quality: 'good' }) : img;
      return { ok: true, bytes: new Uint8Array(small.toJPEG(90)), mime: 'image/jpeg' };
    } catch {
      return { ok: false, message: 'Could not read that photo.' };
    }
  });

  ipcMain.handle(MY_PET_CH.photo, async (e, petId: unknown) => {
    if (!fromSettings(e) || typeof petId !== 'string') return null;
    const b = await readPhoto(d.userDataDir, petId);
    return b ? `data:image/jpeg;base64,${Buffer.from(b).toString('base64')}` : null;
  });

  ipcMain.handle(MY_PET_CH.forgetPhoto, async (e, petId: unknown) => {
    if (!fromSettings(e) || typeof petId !== 'string') return false;
    const ok = await forget(d.userDataDir, petId);
    d.push();
    return ok;
  });

  ipcMain.handle(MY_PET_CH.apply, async (e, raw: unknown, photo: unknown, mode: unknown): Promise<ApplyResult | null> => {
    if (!fromSettings(e)) return null;
    const req = parseAdoptRequest(raw);
    if (!req) return { ok: false, message: REASON_COPY.invalid };
    const pm: PhotoMode = mode === 'replace' || mode === 'forget' ? mode : 'keep';
    const draft = pm === 'replace' ? validDraftPhoto(photo) : null;
    if (pm === 'replace' && !draft) return { ok: false, message: 'That photo did not come through. Choose it again.' };
    // memories pass the same filter as the pet's lines (kid-safe words while kid-safe mode is on)
    const r = d.household.adopt({ ...req, profile: filterProfile(req.profile, d.store.get().kidMode) });
    if (!r.ok) return { ok: false, message: REASON_COPY[r.reason] ?? REASON_COPY.invalid };
    const file = photoPath(d.userDataDir, r.id);
    try {
      if (draft && file) {
        await fs.mkdir(photoDir(d.userDataDir), { recursive: true });
        await fs.writeFile(file, draft);
      } else if (pm === 'forget') {
        await forget(d.userDataDir, r.id);
        if (r.replaced) await forget(d.userDataDir, r.replaced);
      } else if (r.replaced && file) {
        // a different kind of pet gets a new id: their photo moves with them
        const old = photoPath(d.userDataDir, r.replaced);
        if (old) await fs.rename(old, file).catch(() => undefined);
      }
    } catch {
      d.push();
      return { ok: true, id: r.id, message: 'Saved, but the photo could not be kept. Try choosing it again.' };
    }
    d.push();
    const name = r.settings.pets.find((p) => p.id === r.id)?.name || 'Your pet';
    return { ok: true, id: r.id, message: `${name} is here.` };
  });
}
