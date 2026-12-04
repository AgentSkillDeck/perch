/**
 * "Share the moment" (design/research/next-level-love-and-donate.md, item 3), main side:
 *  - the daily diary: userData/history.json (src/shared/history.ts), fed by every pet controller;
 *  - 📸 photo (PNG, transparent) and 🎬 clip (GIF, ~4 s, neutral backdrop) of the pet only: Perch's own overlay
 *    window is read with capturePage, never the screen; saved to Pictures/Perch with a toast that reveals the file;
 *  - the Den's Scrapbook pane (captures + milestones) and the "A year with <pet>" card;
 *  - the quiet anniversary card in the popover.
 * Nothing here talks to the network.
 */
import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, nativeImage, Notification, shell, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { localDayKey } from '../../shared/day-stats.js';
import { flatten, gifSteps, type GifFrame } from '../../shared/gif.js';
import { emptyHistory, parseHistory, pruneHistory, recordEvent, yearCardDue, type HistoryEvent, type HistoryFile } from '../../shared/history.js';
import {
  CAPTURE_MAX_PX, captureFileName, CLIP_BACKDROP, CLIP_FPS, CLIP_MS, isCaptureFile, isPng, MAX_CARD_BYTES, milestoneMoments, SCRAPBOOK_CH, uniqueName,
  type ScrapbookItem, type ScrapbookState, type YearCardPayload,
} from '../../shared/scrapbook.js';
import { getTrick } from '../../shared/tricks/index.js';
import { introPhoto, isMp4, MAX_VIDEO_BYTES, petForCapture, VERTICAL_FILE, verticalFileName, type VerticalSource } from '../../shared/vertical-clip.js';
import { readPhoto } from '../my-pet.js';
import { buildYearCard, YEAR_CARD_HEIGHT, YEAR_CARD_WIDTH } from '../../shared/year-card.js';
import type { Rect } from '../../shared/ipc.js';
import type { OverlayManager } from '../overlay-manager.js';
import type { PackManager } from '../packs.js';
import { PetController } from '../pet-controller.js';
import type { SettingsStore } from '../settings-store.js';
import { settingsWindow } from '../settings-window.js';

export interface ShareDeps {
  store: SettingsStore;
  packs: PackManager;
  overlays: OverlayManager;
  /** the lead pet (the Den's year card is about it) */
  lead(): PetController;
  /** demo mode: no diary file, captures go to a temp folder */
  demo: boolean;
  /** every pet at home (whose clip is it?); the lead alone when not given */
  pets?(): PetController[];
  /** run a native dialog with the overlays out of the way (index.ts yieldDialog) */
  yieldDialog?<T>(fn: () => T | Promise<T>): Promise<T>;
}

/** the macOS pasteboard type for a file (Electron's raw OS clipboard format) */
const FILE_URL_FORMAT = 'electron application/osclipboard;format="public.file-url"';

const trickName = (id: string) => getTrick(id)?.name ?? id;
/** how many captures the scrapbook lists (newest first) */
const MAX_ITEMS = 60;

function topFrame(e: IpcMainEvent | IpcMainInvokeEvent): boolean {
  return !!e.senderFrame && e.senderFrame === e.sender.mainFrame && !e.sender.isDestroyed();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The box a capture looks at: the pet's box plus room for ears, hops and the odd paw (global DIP). */
export function captureRect(snap: { x: number; y: number; width: number; height: number }, roomy: boolean): Rect {
  const padX = snap.width * (roomy ? 0.6 : 0.35);
  const padTop = snap.height * (roomy ? 0.9 : 0.55);
  const padBottom = snap.height * 0.12;
  return {
    x: Math.round(snap.x - snap.width / 2 - padX),
    y: Math.round(snap.y - snap.height - padTop),
    width: Math.round(snap.width + 2 * padX),
    height: Math.round(snap.height + padTop + padBottom),
  };
}

export class Share {
  private history: HistoryFile;
  private readonly historyFile: string | null;
  private saveTimer: NodeJS.Timeout | null = null;
  private busy = false;
  /** a grown-up said yes to the Ko-fi line on the year card (this session only) */
  /** the Ko-fi line is always allowed on the year card (no grown-up prompt: owner decision, beta.9) */
  private supportApproved = true;
  private readonly live = new Set<Notification>();
  private offIpc: (() => void) | null = null;
  /** the popover wants a refresh (the anniversary card changed) */
  onChanged: (() => void) | null = null;

  constructor(private readonly d: ShareDeps) {
    this.historyFile = d.demo ? null : path.join(app.getPath('userData'), 'history.json');
    const now = Date.now();
    const since = this.installedSince();
    this.history = emptyHistory(now, since);
    if (this.historyFile && existsSync(this.historyFile)) {
      try {
        this.history = parseHistory(JSON.parse(readFileSync(this.historyFile, 'utf8')), now, since);
      } catch {
        /* a broken file starts a fresh diary (the old one is overwritten on the next save) */
      }
    }
    PetController.historySink = (ev) => this.record(ev);
  }

  /**
   * The day Perch was first set up here, from the userData folder's birth time (local only), if older than today.
   * The folder, not settings.json: the settings file is replaced on every save.
   */
  private installedSince(): string | undefined {
    if (this.d.demo) return undefined;
    try {
      const st = statSync(app.getPath('userData'));
      const t = st.birthtimeMs > 0 ? st.birthtimeMs : st.mtimeMs;
      return t > 0 ? localDayKey(t) : undefined;
    } catch {
      return undefined;
    }
  }

  // ---------------------------------------------------------------------------------------------------------------
  // the diary
  // ---------------------------------------------------------------------------------------------------------------

  record(ev: HistoryEvent): void {
    if (!this.d.store.get().keepDiary) return;
    this.history = recordEvent(this.history, ev, Date.now());
    this.save();
  }

  private save(): void {
    if (!this.historyFile || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flush();
    }, 3000);
  }

  private flush(): void {
    if (!this.historyFile) return;
    try {
      this.history = pruneHistory(this.history, Date.now());
      mkdirSync(path.dirname(this.historyFile), { recursive: true });
      const tmp = `${this.historyFile}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.history), 'utf8');
      renameSync(tmp, this.historyFile);
    } catch {
      /* best effort */
    }
  }

  /** The quiet popover card near the anniversary, or undefined. */
  yearCardBanner(): { title: string; text: string } | undefined {
    if (!this.d.store.get().keepDiary) return undefined;
    const n = yearCardDue(this.history, Date.now());
    if (n === null) return undefined;
    const name = this.d.lead().petName();
    return { title: n === 1 ? `A year with ${name} 🎉` : `${n} years with ${name} 🎉`, text: 'Your year together, on one card. Just for you, unless you share it.' };
  }

  /** The popover card was opened or dismissed: it stays away until the next anniversary. */
  yearCardSeen(): void {
    const n = yearCardDue(this.history, Date.now());
    if (n === null) return;
    this.history = { ...this.history, yearCardShownFor: n };
    this.save();
    this.onChanged?.();
  }

  // ---------------------------------------------------------------------------------------------------------------
  // capture
  // ---------------------------------------------------------------------------------------------------------------

  /** Pictures/Perch, else Downloads/Perch, else userData/Captures. Demo mode uses a temp folder. */
  folder(): string {
    if (this.d.demo) return path.join(app.getPath('temp'), 'Perch demo captures');
    for (const base of ['pictures', 'downloads'] as const) {
      try {
        const p = app.getPath(base);
        if (p && existsSync(p)) return path.join(p, 'Perch');
      } catch {
        /* try the next */
      }
    }
    return path.join(app.getPath('userData'), 'Captures');
  }

  private thumbsDir(): string {
    return path.join(this.d.demo ? app.getPath('temp') : app.getPath('userData'), 'scrapbook-thumbs');
  }

  private async writeCapture(kind: 'png' | 'gif', species: string, bytes: Uint8Array, poster?: Electron.NativeImage, nameOverride?: string): Promise<string> {
    const dir = this.folder();
    mkdirSync(dir, { recursive: true });
    const name = uniqueName(nameOverride ?? captureFileName(kind, species, Date.now()), (n) => existsSync(path.join(dir, n)));
    const file = path.join(dir, name);
    await writeFile(file, bytes);
    if (poster && !poster.isEmpty()) {
      try {
        mkdirSync(this.thumbsDir(), { recursive: true });
        await writeFile(path.join(this.thumbsDir(), `${name}.png`), poster.resize({ width: Math.min(240, poster.getSize().width) }).toPNG());
      } catch {
        /* the scrapbook shows a placeholder */
      }
    }
    return file;
  }

  private toast(title: string, body: string, file: string | null): void {
    if (!Notification.isSupported()) return;
    const n = new Notification({ title, body, silent: true });
    this.live.add(n);
    const drop = () => this.live.delete(n);
    n.on('close', drop);
    n.on('click', () => {
      drop();
      if (file) shell.showItemInFolder(file);
    });
    n.show();
  }

  private captureAllowed(pc: PetController): boolean {
    if (this.busy) {
      console.warn('[perch share] a capture is already running');
      return false; // one capture at a time; the first one's toast follows
    }
    const why = this.d.store.get().paused ? 'Perch is paused.' : pc.isShy() ? `${pc.petName()} is hiding while the camera or screen share is on.` : '';
    if (why) this.toast('No photo just now', why, null);
    return !why;
  }

  /** 📸 A still PNG of the pet (transparent background), trimmed to the pet. */
  async photo(pc: PetController): Promise<string | null> {
    if (!this.captureAllowed(pc)) return null;
    this.busy = true;
    const snap = pc.snapshot();
    const restore = await this.d.overlays.hideChatForCapture(snap.displayId);
    try {
      await sleep(180); // the popover closes and the chat field hides before the picture
      const fresh = pc.snapshot();
      const r = await this.d.overlays.captureRegion(fresh.displayId, captureRect(fresh, false));
      if (!r) return this.failed(pc, 'the pet is off its overlay window');
      const img = trimTransparent(toPixels(r.image));
      if (!img) return this.failed(pc, 'the picture was empty');
      const { width } = img.getSize();
      const out = width > 1024 ? img.resize({ width: 1024, quality: 'best' }) : img;
      const file = await this.writeCapture('png', pc.species(), out.toPNG(), out);
      this.toast(`Saved a photo of ${pc.petName()} 📸`, 'Click to show it in its folder.', file);
      return file;
    } catch (err) {
      console.warn('[perch share] photo failed:', (err as Error).message);
      return this.failed(pc, (err as Error).message);
    } finally {
      restore();
      this.busy = false;
    }
  }

  /** 🎬 A ~4 s looping GIF of the pet on a soft neutral backdrop, ≤ 480 px. The pet does a trick if it is awake. */
  async clip(pc: PetController): Promise<string | null> {
    if (!this.captureAllowed(pc)) return null;
    this.busy = true;
    const first = pc.snapshot();
    const restore = await this.d.overlays.hideChatForCapture(first.displayId);
    try {
      await sleep(180);
      const base = captureRect(pc.snapshot(), true);
      const k = Math.min(1, CAPTURE_MAX_PX / Math.max(base.width, base.height));
      const W = Math.max(2, Math.round(base.width * k));
      const H = Math.max(2, Math.round(base.height * k));
      if (pc.stateView().mode !== 'sleep') pc.randomTrick();
      const frames: GifFrame[] = [];
      let poster: Electron.NativeImage | null = null;
      const start = Date.now();
      let last = start;
      while (Date.now() - start < CLIP_MS) {
        const t0 = Date.now();
        const snap = pc.snapshot();
        // follow the pet: the same size of box, centred on where it is now
        const rect = { ...base, x: Math.round(snap.x - base.width / 2), y: base.y + Math.round(snap.y - first.y) };
        const r = await this.d.overlays.captureRegion(snap.displayId, rect);
        const rgba = new Uint8Array(W * H * 4); // transparent until something lands
        if (r) {
          const pw = Math.max(1, Math.round(r.at.width * k));
          const ph = Math.max(1, Math.round(r.at.height * k));
          const small = toPixels(r.image).resize({ width: pw, height: ph, quality: 'good' });
          const bmp = small.toBitmap();
          const { bw } = bitmapDims(small, bmp);
          blitBgra(rgba, W, H, bmp, bw, Math.round(r.at.x * k), Math.round(r.at.y * k));
          if (!poster && frames.length >= Math.floor((CLIP_FPS * CLIP_MS) / 2000)) poster = r.image;
        }
        const now = Date.now();
        if (frames.length) frames[frames.length - 1].delayMs = now - last;
        frames.push({ rgba: flatten(rgba, CLIP_BACKDROP, true), delayMs: 1000 / CLIP_FPS });
        last = now;
        await sleep(Math.max(0, 1000 / CLIP_FPS - (Date.now() - t0)));
      }
      if (!frames.length) return this.failed(pc);
      // encode a frame per tick so the pets keep moving
      const it = gifSteps(frames, W, H);
      let res = it.next();
      while (!res.done) {
        await new Promise((r) => setImmediate(r));
        res = it.next();
      }
      const file = await this.writeCapture('gif', pc.species(), res.value, poster ?? undefined);
      this.toast(`Saved a clip of ${pc.petName()} 🎬`, 'Click to show it in its folder.', file);
      return file;
    } catch (err) {
      console.warn('[perch share] clip failed:', (err as Error).message);
      return this.failed(pc, (err as Error).message);
    } finally {
      restore();
      this.busy = false;
    }
  }

  private failed(pc: PetController, why = 'nothing visible'): null {
    console.warn(`[perch share] capture failed: ${why}`);
    this.toast(`Couldn't catch ${pc.petName()} just then`, 'Try again in a moment, while it is on screen.', null);
    return null;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // scrapbook and year card (the Den)
  // ---------------------------------------------------------------------------------------------------------------

  async scrapbookState(): Promise<ScrapbookState> {
    const dir = this.folder();
    const items: ScrapbookItem[] = [];
    try {
      const names = (await readdir(dir)).filter(isCaptureFile);
      const stats = await Promise.all(names.map(async (name) => ({ name, at: (await stat(path.join(dir, name)).catch(() => null))?.mtimeMs ?? 0 })));
      stats.sort((a, b) => b.at - a.at);
      for (const { name, at } of stats.slice(0, MAX_ITEMS)) {
        const kind = name.endsWith('.gif') ? 'gif' : 'png';
        const src = kind === 'png' ? path.join(dir, name) : path.join(this.thumbsDir(), `${name}.png`);
        let thumb = '';
        try {
          const img = existsSync(src) ? nativeImage.createFromPath(src) : null;
          if (img && !img.isEmpty()) thumb = img.resize({ width: Math.min(240, img.getSize().width) }).toDataURL();
        } catch {
          /* placeholder */
        }
        items.push({ name, kind, at, thumb });
      }
    } catch {
      /* no folder yet */
    }
    const home = os.homedir();
    return {
      items,
      moments: milestoneMoments(this.history, trickName),
      folder: dir.startsWith(home) ? `~${dir.slice(home.length)}` : dir,
      diaryOff: !this.d.store.get().keepDiary,
      photoOf: (await readPhoto(app.getPath('userData'), this.d.lead().petId)) ? this.d.lead().petName() : null,
      canCopyFile: process.platform === 'darwin',
    };
  }

  // ---------------------------------------------------------------------------------------------------------------
  // vertical "Meet my Perch" clips (src/shared/vertical-clip.ts; made in the Den, saved here)
  // ---------------------------------------------------------------------------------------------------------------

  /**
   * The GIF a vertical clip is made from: a saved 🎬 clip by name, or 'meet' (record a fresh one of the lead pet
   * first). The real pet's photo goes along only when the user ticked "Include the photo".
   */
  async verticalSource(name: unknown, opts: unknown): Promise<VerticalSource | { error: string } | null> {
    const includePhoto = !!opts && typeof opts === 'object' && (opts as { includePhoto?: unknown }).includePhoto === true;
    let file: string | null;
    let pc = this.d.lead();
    if (name === 'meet') {
      file = await this.clip(pc);
      if (!file) return { error: `Couldn't catch ${pc.petName()} just then. Try again in a moment.` };
    } else {
      if (typeof name !== 'string' || !isCaptureFile(name) || !name.endsWith('.gif')) return null;
      file = path.join(this.folder(), name);
      pc = petForCapture(name, pc, this.d.pets?.() ?? [pc]);
    }
    let gif: Buffer;
    try {
      gif = await readFile(file);
    } catch {
      return { error: 'That clip has gone from its folder.' };
    }
    const photo = introPhoto(includePhoto, await readPhoto(app.getPath('userData'), pc.petId));
    return { gif: new Uint8Array(gif), petName: pc.petName(), species: pc.species(), photo, fileName: verticalFileName(pc.petName(), pc.species(), Date.now()) };
  }

  /** Movies, else Pictures, else Downloads: where the save dialog starts. */
  private videoFolder(): string {
    for (const base of ['videos', 'pictures', 'downloads'] as const) {
      try {
        const p = app.getPath(base);
        if (p && existsSync(p)) return p;
      } catch {
        /* try the next */
      }
    }
    return app.getPath('home');
  }

  private validVideo(raw: unknown, name: unknown): { bytes: Uint8Array; name: string } | null {
    const bytes = raw instanceof Uint8Array ? raw : null;
    if (!bytes || bytes.length > MAX_VIDEO_BYTES || !isMp4(bytes) || typeof name !== 'string' || !VERTICAL_FILE.test(name)) return null;
    return { bytes, name };
  }

  /** Save the made MP4 where the user picks (the dialog starts in Movies). */
  async saveVideo(raw: unknown, name: unknown): Promise<string | null> {
    const v = this.validVideo(raw, name);
    if (!v) return null;
    const parent = settingsWindow();
    const opts: Electron.SaveDialogOptions = {
      title: 'Save your clip',
      defaultPath: path.join(this.videoFolder(), v.name),
      filters: [{ name: 'MP4 video', extensions: ['mp4'] }],
      properties: ['createDirectory', 'showOverwriteConfirmation'],
    };
    const show = () => (parent ? dialog.showSaveDialog(parent, opts) : dialog.showSaveDialog(opts));
    const r = this.d.yieldDialog ? await this.d.yieldDialog(show) : await show();
    if (r.canceled || !r.filePath) return null;
    const file = r.filePath.toLowerCase().endsWith('.mp4') ? r.filePath : `${r.filePath}.mp4`;
    try {
      await writeFile(file, v.bytes);
    } catch (err) {
      console.warn('[perch share] could not save the clip:', (err as Error).message);
      return null;
    }
    this.toast('Saved your clip 🎬', 'Click to show it in its folder.', file);
    return path.basename(file);
  }

  /** macOS: the made MP4 onto the clipboard as a file (kept in the temp folder), ready to paste in a message. */
  async copyVideo(raw: unknown, name: unknown): Promise<boolean> {
    const v = this.validVideo(raw, name);
    if (!v || process.platform !== 'darwin') return false;
    try {
      const dir = path.join(app.getPath('temp'), 'Perch clips');
      await rm(dir, { recursive: true, force: true }); // only the newest copy is kept
      mkdirSync(dir, { recursive: true });
      const file = path.join(dir, v.name);
      await writeFile(file, v.bytes);
      await clipboard.write([new ClipboardItem({ [FILE_URL_FORMAT]: new Blob([pathToFileURL(file).href], { type: 'text/plain' }) })]);
      return true;
    } catch {
      return false;
    }
  }

  yearCard(): YearCardPayload {
    const pc = this.d.lead();
    const s = this.d.store.get();
    const now = Date.now();
    const data = buildYearCard({ history: this.history, now, petName: pc.petName(), species: pc.species(), trickName, kidMode: s.kidMode, supportApproved: this.supportApproved });
    let portrait = '';
    const f = this.d.packs.portraitFile(pc.currentPack);
    if (f) {
      try {
        portrait = nativeImage.createFromPath(f).toDataURL();
      } catch {
        /* emoji instead */
      }
    }
    return { data, petName: pc.petName(), species: pc.species(), portrait, anniversary: yearCardDue(this.history, now) };
  }

  /** Kid-safe: the Ko-fi line goes on the card only after a grown-up says yes (same wording as the other gates). */
  async supportGate(parent: BrowserWindow | null): Promise<boolean> {
    if (!this.d.store.get().kidMode || this.supportApproved) return (this.supportApproved = true);
    const opts: Electron.MessageBoxOptions = {
      type: 'question',
      message: 'Add the line about supporting Perch?',
      detail: 'Is a grown-up making this change? The card will mention that Perch can be supported on Ko-fi. Nothing is opened or sent.',
      buttons: ['Yes, a grown-up agrees', 'Leave it off'],
      defaultId: 1,
      cancelId: 1,
    };
    const g = parent ? await dialog.showMessageBox(parent, opts) : await dialog.showMessageBox(opts);
    if (g.response === 0) this.supportApproved = true;
    return this.supportApproved;
  }

  async saveCard(raw: unknown): Promise<string | null> {
    const bytes = raw instanceof Uint8Array ? raw : null;
    if (!bytes || bytes.length > MAX_CARD_BYTES || !isPng(bytes)) return null;
    const img = nativeImage.createFromBuffer(Buffer.from(bytes));
    const size = img.getSize();
    if (img.isEmpty() || size.width !== YEAR_CARD_WIDTH || size.height !== YEAR_CARD_HEIGHT) return null;
    const card = this.yearCard();
    const file = await this.writeCapture('png', card.species, bytes, img, card.data.fileName);
    this.toast('Saved your year card 🎉', 'Click to show it in its folder.', file);
    return path.basename(file);
  }

  /** the drawn card onto the clipboard as an image (same checks as saveCard) */
  async copyCard(raw: unknown): Promise<boolean> {
    const bytes = raw instanceof Uint8Array ? raw : null;
    if (!bytes || bytes.length > MAX_CARD_BYTES || !isPng(bytes)) return false;
    const img = nativeImage.createFromBuffer(Buffer.from(bytes));
    const size = img.getSize();
    if (img.isEmpty() || size.width !== YEAR_CARD_WIDTH || size.height !== YEAR_CARD_HEIGHT) return false;
    try {
      await clipboard.write([new ClipboardItem({ 'image/png': new Blob([Buffer.from(bytes)], { type: 'image/png' }) })]);
      return true;
    } catch {
      return false;
    }
  }

  reveal(name: unknown): void {
    if (typeof name !== 'string' || !isCaptureFile(name)) return;
    const file = path.join(this.folder(), name);
    if (existsSync(file)) shell.showItemInFolder(file);
  }

  openFolder(): void {
    const dir = this.folder();
    mkdirSync(dir, { recursive: true });
    void shell.openPath(dir);
  }

  /** The Den's Scrapbook IPC (sender-checked: the Den's top frame only). */
  installIpc(): void {
    const fromDen = (e: IpcMainEvent | IpcMainInvokeEvent) => topFrame(e) && settingsWindow()?.webContents === e.sender;
    ipcMain.handle(SCRAPBOOK_CH.state, (e) => (fromDen(e) ? this.scrapbookState() : null));
    ipcMain.handle(SCRAPBOOK_CH.card, (e) => (fromDen(e) ? this.yearCard() : null));
    ipcMain.handle(SCRAPBOOK_CH.supportGate, async (e) => {
      if (!fromDen(e)) return null;
      await this.supportGate(settingsWindow());
      return this.yearCard();
    });
    ipcMain.handle(SCRAPBOOK_CH.saveCard, (e, png: unknown) => (fromDen(e) ? this.saveCard(png) : null));
    ipcMain.handle(SCRAPBOOK_CH.copyCard, (e, png: unknown) => (fromDen(e) ? this.copyCard(png) : false));
    ipcMain.handle(SCRAPBOOK_CH.verticalSource, (e, name: unknown, opts: unknown) => (fromDen(e) ? this.verticalSource(name, opts) : null));
    ipcMain.handle(SCRAPBOOK_CH.saveVideo, (e, mp4: unknown, name: unknown) => (fromDen(e) ? this.saveVideo(mp4, name) : null));
    ipcMain.handle(SCRAPBOOK_CH.copyVideo, (e, mp4: unknown, name: unknown) => (fromDen(e) ? this.copyVideo(mp4, name) : false));
    const onReveal = (e: IpcMainEvent, name: unknown) => {
      if (fromDen(e)) this.reveal(name);
    };
    const onOpen = (e: IpcMainEvent) => {
      if (fromDen(e)) this.openFolder();
    };
    const onCapture = (e: IpcMainEvent, kind: unknown) => {
      if (!fromDen(e)) return;
      if (kind === 'photo') void this.photo(this.d.lead());
      else if (kind === 'clip') void this.clip(this.d.lead());
    };
    ipcMain.on(SCRAPBOOK_CH.reveal, onReveal);
    ipcMain.on(SCRAPBOOK_CH.openFolder, onOpen);
    ipcMain.on(SCRAPBOOK_CH.capture, onCapture);
    this.offIpc = () => {
      for (const ch of [SCRAPBOOK_CH.state, SCRAPBOOK_CH.card, SCRAPBOOK_CH.supportGate, SCRAPBOOK_CH.saveCard, SCRAPBOOK_CH.copyCard, SCRAPBOOK_CH.verticalSource, SCRAPBOOK_CH.saveVideo, SCRAPBOOK_CH.copyVideo])
        ipcMain.removeHandler(ch);
      ipcMain.off(SCRAPBOOK_CH.reveal, onReveal);
      ipcMain.off(SCRAPBOOK_CH.openFolder, onOpen);
      ipcMain.off(SCRAPBOOK_CH.capture, onCapture);
    };
  }

  destroy(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.flush();
    this.offIpc?.();
    if (PetController.historySink) PetController.historySink = null;
  }
}

/** Crop away fully transparent margins (keeping a small border); null when nothing is visible. */
function trimTransparent(img: Electron.NativeImage): Electron.NativeImage | null {
  const { width: dw, height: dh } = img.getSize();
  const bmp = img.toBitmap();
  const { bw, bh } = bitmapDims(img, bmp);
  let x0 = bw;
  let y0 = bh;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      if (bmp[(y * bw + x) * 4 + 3] > 8) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return null;
  // bitmap pixels → DIP (toBitmap is at the image's own scale)
  const sx = dw / bw;
  const sy = dh / bh;
  const pad = 8;
  const rect = {
    x: Math.max(0, Math.floor(x0 * sx) - pad),
    y: Math.max(0, Math.floor(y0 * sy) - pad),
    width: 0,
    height: 0,
  };
  rect.width = Math.min(dw - rect.x, Math.ceil((x1 + 1) * sx) + pad - rect.x);
  rect.height = Math.min(dh - rect.y, Math.ceil((y1 + 1) * sy) + pad - rect.y);
  return img.crop(rect);
}

/** The image at scale 1, so its size is its real pixel size (capturePage gives a 2x image on Retina). */
function toPixels(img: Electron.NativeImage): Electron.NativeImage {
  const bmp = img.toBitmap();
  const { bw, bh } = bitmapDims(img, bmp);
  return nativeImage.createFromBitmap(bmp, { width: bw, height: bh, scaleFactor: 1 });
}

/** The pixel size of `toBitmap()`'s buffer: the image's DIP size times its scale (2 on Retina). */
function bitmapDims(img: Electron.NativeImage, bmp: Buffer): { bw: number; bh: number } {
  const { width, height } = img.getSize();
  const s = width > 0 && height > 0 ? Math.sqrt(bmp.length / 4 / (width * height)) : 1;
  const bw = Math.max(1, Math.round(width * s));
  return { bw, bh: Math.floor(bmp.length / 4 / bw) };
}

/** Copy a BGRA bitmap (`sw` pixels wide) into an RGBA frame at (ox, oy), clipped to the frame. */
function blitBgra(dst: Uint8Array, dw: number, dh: number, src: Buffer, sw: number, ox: number, oy: number): void {
  const rows = Math.floor(src.length / 4 / Math.max(1, sw));
  for (let y = 0; y < rows; y++) {
    const ty = oy + y;
    if (ty < 0 || ty >= dh) continue;
    for (let x = 0; x < sw; x++) {
      const tx = ox + x;
      if (tx < 0 || tx >= dw) continue;
      const s = (y * sw + x) * 4;
      const d = (ty * dw + tx) * 4;
      dst[d] = src[s + 2];
      dst[d + 1] = src[s + 1];
      dst[d + 2] = src[s];
      dst[d + 3] = src[s + 3];
    }
  }
}
