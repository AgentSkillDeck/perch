/**
 * The Den's Scrapbook pane: 📸 photos and 🎬 clips saved in Pictures/Perch, the milestone moments from the diary,
 * and the "A year with <pet>" card, drawn here on a 1080x1350 canvas and saved by main (window.perchScrapbook,
 * src/main/share). Main sends thumbnails and the portrait as data URLs, so the canvas is never tainted.
 */
import type { ScrapbookState, YearCardPayload } from '../../shared/scrapbook.js';
import { makeVerticalClip, type MadeClip } from './vertical-clip.js';
import { makeMeetClip } from './meet-clip.js';
import { pickCodec } from './clip-encoder.js';
import { getTrick } from '../../shared/tricks/index.js';
import { seededRng } from '../../shared/behaviour/clock.js';
import { CLIP_BITRATE, clipLayout, meetPlan, type ClipPreset } from '../../shared/vertical-clip.js';
import { YEAR_CARD_HEIGHT, YEAR_CARD_WIDTH } from '../../shared/year-card.js';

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

const SPECIES_EMOJI: Record<string, string> = {
  cat: '🐱', dog: '🐶', retriever: '🐕', doodle: '🐩', dragon: '🐲', duck: '🦆', penguin: '🐧', frog: '🐸', slime: '🟢', bunny: '🐰', hamster: '🐹', guineapig: '🐹', kangaroo: '🦘', lyrebird: '🪶', cockatoo: '🦜',
};

function loadImage(src: string): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** Wrap `text` into lines no wider than `max` px with the context's current font. */
function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(next).width > max && cur) {
      lines.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif';

/** Draw the card. Warm paper, the portrait, four tiles, a sign-off and (maybe) the support line. */
export async function drawYearCard(canvas: HTMLCanvasElement, card: YearCardPayload): Promise<void> {
  const W = YEAR_CARD_WIDTH;
  const H = YEAR_CARD_HEIGHT;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const d = card.data;
  // paper
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#fff4e8');
  g.addColorStop(1, '#ffe3cc');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  // soft sun behind the pet
  const sun = ctx.createRadialGradient(W / 2, 360, 20, W / 2, 360, 300);
  sun.addColorStop(0, 'rgba(255,148,70,0.35)');
  sun.addColorStop(1, 'rgba(255,148,70,0)');
  ctx.fillStyle = sun;
  ctx.fillRect(0, 0, W, 700);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#1a1206';
  ctx.font = `800 76px ${FONT}`;
  const titleLines = wrap(ctx, d.title, W - 140);
  let y = 132;
  for (const l of titleLines.slice(0, 2)) {
    ctx.fillText(l, W / 2, y);
    y += 84;
  }
  ctx.fillStyle = '#7a5a43';
  ctx.font = `500 34px ${FONT}`;
  ctx.fillText(d.subtitle, W / 2, y - 22);

  // the pet
  const portrait = await loadImage(card.portrait);
  const py = y + 16;
  const size = 330;
  if (portrait) {
    // the portrait is an opaque studio shot: show it as a little framed photo
    const k = Math.max(size / portrait.width, size / portrait.height);
    const pw = portrait.width * k;
    const ph = portrait.height * k;
    const fx = W / 2 - size / 2;
    ctx.save();
    ctx.shadowColor = 'rgba(122,90,67,0.25)';
    ctx.shadowBlur = 30;
    ctx.shadowOffsetY = 10;
    ctx.fillStyle = '#ffffff';
    roundRect(ctx, fx - 14, py - 14, size + 28, size + 28, 44);
    ctx.fill();
    ctx.restore();
    ctx.save();
    roundRect(ctx, fx, py, size, size, 32);
    ctx.clip();
    ctx.drawImage(portrait, W / 2 - pw / 2, py + (size - ph) / 2, pw, ph);
    ctx.restore();
  } else {
    ctx.font = `220px ${FONT}`;
    ctx.fillText(SPECIES_EMOJI[card.species] ?? '🐾', W / 2, py + 260);
  }

  // four tiles
  const tx = 70;
  const tw = (W - 2 * tx - 30) / 2;
  const th = 200;
  let ty = py + size + 30;
  d.tiles.forEach((t, i) => {
    const x = tx + (i % 2) * (tw + 30);
    const yy = ty + Math.floor(i / 2) * (th + 30);
    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    roundRect(ctx, x, yy, tw, th, 28);
    ctx.fill();
    ctx.textAlign = 'left';
    ctx.font = `52px ${FONT}`;
    ctx.fillText(t.emoji, x + 30, yy + 72);
    ctx.fillStyle = '#1a1206';
    ctx.font = `800 ${t.value.length > 9 ? 46 : 64}px ${FONT}`;
    ctx.fillText(t.value.length > 16 ? `${t.value.slice(0, 15)}…` : t.value, x + 30, yy + 142);
    ctx.fillStyle = '#7a5a43';
    ctx.font = `500 28px ${FONT}`;
    ctx.fillText(wrap(ctx, t.label, tw - 60)[0] ?? '', x + 30, yy + 180);
  });
  ty += 2 * th + 30 + 62;

  ctx.textAlign = 'center';
  ctx.fillStyle = '#4a3423';
  ctx.font = `500 32px ${FONT}`;
  if (d.extra) {
    for (const l of wrap(ctx, d.extra, W - 160).slice(0, 2)) {
      ctx.fillText(l, W / 2, ty);
      ty += 42;
    }
  }
  ty += 14;
  ctx.fillStyle = '#1a1206';
  ctx.font = `italic 600 34px ${FONT}`;
  for (const l of wrap(ctx, d.closing, W - 160).slice(0, 2)) {
    ctx.fillText(l, W / 2, ty);
    ty += 44;
  }

  // footer: the brand, then the gentle line about Ko-fi (in Kid-safe mode only after a grown-up's yes)
  ctx.fillStyle = '#7a5a43';
  ctx.font = `500 26px ${FONT}`;
  const foot = d.support ? wrap(ctx, `☕ ${d.support}`, W - 180) : [];
  let fy = H - 56;
  for (const l of [...foot].reverse()) {
    ctx.fillText(l, W / 2, fy);
    fy -= 34;
  }
  ctx.font = `800 30px ${FONT}`;
  ctx.fillStyle = '#e2672b';
  ctx.fillText('perch', W / 2, fy - (foot.length ? 10 : 0));
}

export interface ScrapbookPane {
  refresh(): void;
}

export function initScrapbook(): ScrapbookPane {
  const sb = window.perchScrapbook;
  const grid = $('sbGrid');
  const moments = $('sbMoments');
  const canvas = $<HTMLCanvasElement>('sbCard');
  const save = $<HTMLButtonElement>('sbCardSave');
  const copy = $<HTMLButtonElement>('sbCardCopy');
  const support = $<HTMLButtonElement>('sbSupport');
  const status = $('sbCardStatus');
  let card: YearCardPayload | null = null;
  let loading = false;

  const renderState = (s: ScrapbookState) => {
    $('sbFolderHint').textContent = `Saved in ${s.folder}.`;
    $('sbDiaryOff').hidden = !s.diaryOff;
    $('sbPhotoOptRow').hidden = !s.photoOf;
    if (s.photoOf) $('sbPhotoHelp').textContent = `Opens on the photo you used to make ${s.photoOf}, then cuts to their Perch twin.`;
    canCopy = s.canCopyFile;
    moments.replaceChildren(
      ...s.moments.map((m) => {
        const c = el('div', 'sb-moment');
        c.append(el('span', 'sb-moment-em', m.emoji), el('span', 'sb-moment-title', m.title), el('span', 'sb-moment-when', m.when));
        return c;
      }),
    );
    if (!s.items.length) {
      grid.replaceChildren(el('p', 'hint', 'No photos yet. Press 📸 above, or ⌃⌥P (Ctrl+Alt+P) any time.'));
      return;
    }
    grid.replaceChildren(
      ...s.items.map((it) => {
        const b = el('button', 'sb-item');
        b.type = 'button';
        b.title = `${it.name}: show it in its folder`;
        if (it.thumb) {
          const img = el('img');
          img.alt = it.kind === 'gif' ? 'A clip' : 'A photo';
          img.src = it.thumb;
          b.append(img);
        } else b.append(el('span', 'sb-ph', it.kind === 'gif' ? '🎬' : '📸'));
        if (it.kind === 'gif') b.append(el('span', 'sb-badge', 'GIF'));
        b.addEventListener('click', () => sb.reveal(it.name));
        if (it.kind !== 'gif') return b;
        // a clip: it can also become a vertical video
        const cell = el('div', 'sb-cell');
        const v = el('button', 'secondary sb-vert-btn', 'Vertical');
        v.type = 'button';
        v.title = 'Make a vertical clip from this one';
        v.disabled = making;
        v.addEventListener('click', () => void makeVertical(it.name));
        cell.append(b, v);
        return cell;
      }),
    );
  };

  // ---- "Meet my Perch": one tap makes the clip from the 3D pet and saves it (src/renderer/settings/meet-clip.ts) ----
  const meetBtns = [$<HTMLButtonElement>('sbMeet'), $<HTMLButtonElement>('sbMeetSquare')];
  const includePhoto = $<HTMLInputElement>('sbIncludePhoto');
  const wm = $<HTMLInputElement>('sbWatermark');
  const vStatus = $('sbVertStatus');
  const vDone = $('sbVertDone');
  const vWhere = $('sbVertWhere');
  const vReveal = $<HTMLButtonElement>('sbVertReveal');
  const vCopy = $<HTMLButtonElement>('sbVertCopy');
  const progress = $('sbVertProgress');
  const bar = progress.firstElementChild as HTMLElement;
  const preview = $<HTMLVideoElement>('sbVertPreview');
  const isMac = navigator.userAgent.includes('Mac OS');
  vReveal.textContent = isMac ? 'Reveal in Finder' : 'Show in folder';
  let previewUrl = '';
  const showPreview = (m: MadeClip | null, preset: ClipPreset = 'vertical') => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = m ? URL.createObjectURL(new Blob([m.bytes as Uint8Array<ArrayBuffer>], { type: m.ext === 'webm' ? 'video/webm' : 'video/mp4' })) : '';
    preview.poster = m?.poster ?? '';
    preview.classList.toggle('square', preset === 'square');
    if (previewUrl) preview.src = previewUrl;
    else preview.removeAttribute('src');
    preview.hidden = !m;
  };
  const setProgress = (p: number | null) => {
    progress.hidden = p === null;
    bar.style.width = `${Math.round((p ?? 0) * 100)}%`;
  };
  const WM_KEY = 'perch.verticalWatermark';
  try {
    wm.checked = localStorage.getItem(WM_KEY) !== 'off';
  } catch {
    /* the default: on */
  }
  wm.addEventListener('change', () => {
    try {
      localStorage.setItem(WM_KEY, wm.checked ? 'on' : 'off');
    } catch {
      /* not kept */
    }
  });
  let made: MadeClip | null = null;
  let making = false;
  let canCopy = false;
  const setBusy = (on: boolean) => {
    making = on;
    for (const b of meetBtns) b.disabled = on;
    for (const b of grid.querySelectorAll<HTMLButtonElement>('.sb-vert-btn')) b.disabled = on;
  };
  const failText = (err: unknown) => {
    const m = (err as Error)?.message;
    return m === 'no-encoder'
      ? "This computer can't make videos here, sorry. Photos and GIF clips still work."
      : m === 'no-webgl'
        ? "This computer can't draw your pet in 3D here, sorry. Photos and GIF clips still work."
        : m === 'stalled'
          ? 'Making the video stalled. Keep the Den open and try again?'
          : 'Something went wrong making the video. Try again?';
  };

  /** Save the made clip straight away, then show "Saved. Share it!" */
  const saveMade = async (m: MadeClip, preset: ClipPreset) => {
    showPreview(m, preset);
    vStatus.textContent = 'Saving…';
    const saved = await sb.saveVideo(m.bytes, m.fileName).catch(() => null);
    if (!saved) {
      vStatus.textContent = "Couldn't save the video. Is your Movies folder full or locked?";
      return;
    }
    const secs = (m.durationMs / 1000).toFixed(1).replace(/\.0$/, '');
    vStatus.textContent = '';
    vWhere.textContent = `${saved.name} · ${secs} s · in ${saved.folder}`;
    vDone.hidden = false;
    vCopy.hidden = !canCopy;
  };

  /** One tap: the 3D pet's moments (a sprite pet records a GIF first), made and saved. */
  const makeMeet = async (preset: ClipPreset) => {
    if (making) return;
    setBusy(true);
    made = null;
    vDone.hidden = true;
    showPreview(null);
    setProgress(0);
    vStatus.textContent = 'Getting your pet ready…';
    try {
      const L = clipLayout(preset);
      if (!(await pickCodec(L.width, L.height, CLIP_BITRATE[preset]))) throw new Error('no-encoder');
      const photo = includePhoto.checked && !$('sbPhotoOptRow').hidden;
      const src = await sb.meetSource({ includePhoto: photo, preset });
      if (!src || 'error' in src) {
        vStatus.textContent = src && 'error' in src ? src.error : "Couldn't get your pet just then. Try again?";
        return;
      }
      const onProgress = (p: number) => {
        setProgress(p);
        vStatus.textContent = `Making your video… ${Math.round(p * 100)}%`;
      };
      const pack = src.three ? (await window.perchSettings.get()).packs.find((p) => p.manifest.id === src.packId) : undefined;
      if (pack) {
        const plan = meetPlan({ petName: src.petName, trick: (id) => getTrick(id), disabled: src.disabled, favourite: src.favourite, withPhoto: !!src.photo, rng: seededRng(src.seed) });
        made = await makeMeetClip(pack, src, plan, { preset, watermark: wm.checked, onProgress });
      } else {
        // a sprite pet has no 3D rig: record a few seconds of it on the desktop (its own window only), then frame that
        vStatus.textContent = 'Recording a few seconds of your pet…';
        const gif = await sb.verticalSource('meet', { includePhoto: photo });
        if (!gif || 'error' in gif) {
          vStatus.textContent = gif && 'error' in gif ? gif.error : "Couldn't catch your pet just then. Try again?";
          return;
        }
        refresh(); // the fresh 🎬 shows up in the grid
        made = await makeVerticalClip(gif, { watermark: wm.checked, preset, onProgress });
      }
      await saveMade(made, preset);
    } catch (err) {
      console.warn('[perch scrapbook] meet clip failed:', err);
      vStatus.textContent = failText(err);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  /** A saved 🎬 GIF from the grid, as a 9:16 clip. */
  const makeVertical = async (name: string) => {
    if (making) return;
    setBusy(true);
    made = null;
    vDone.hidden = true;
    showPreview(null);
    setProgress(0);
    vStatus.textContent = 'Getting the clip…';
    try {
      const src = await sb.verticalSource(name, { includePhoto: includePhoto.checked && !$('sbPhotoOptRow').hidden });
      if (!src || 'error' in src) {
        vStatus.textContent = src && 'error' in src ? src.error : 'That clip could not be opened.';
        return;
      }
      made = await makeVerticalClip(src, {
        watermark: wm.checked,
        onProgress: (p) => {
          setProgress(p);
          vStatus.textContent = `Making your video… ${Math.round(p * 100)}%`;
        },
      });
      await saveMade(made, 'vertical');
    } catch (err) {
      console.warn('[perch scrapbook] vertical clip failed:', err);
      vStatus.textContent = failText(err);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };
  for (const b of meetBtns) b.addEventListener('click', () => void makeMeet(b.dataset.preset === 'square' ? 'square' : 'vertical'));
  vReveal.addEventListener('click', () => sb.revealVideo());
  vCopy.addEventListener('click', async () => {
    if (!made) return;
    const ok = await sb.copyVideo(made.bytes, made.fileName).catch(() => false);
    vWhere.textContent = ok ? 'Copied. Paste it into a message or a folder.' : "Couldn't copy it; use Reveal instead.";
  });
  // the popover's "Meet my Perch": the Den opens on this pane and starts the clip
  const takeMeet = async () => {
    const preset = await sb.takeMeet().catch(() => null);
    if (preset) void makeMeet(preset);
  };
  sb.onMeetNow(() => void takeMeet());
  void takeMeet();

  const showCard = async (c: YearCardPayload | null) => {
    card = c;
    if (!c) return;
    await drawYearCard(canvas, c);
    support.hidden = !c.data.supportGated;
    save.disabled = false;
    copy.disabled = false;
    $('sbYearTitle').textContent = c.anniversary ? `${c.anniversary} ${c.anniversary === 1 ? 'year' : 'years'} with ${c.petName}` : `Your time with ${c.petName}`;
  };

  const refresh = () => {
    if (loading) return;
    loading = true;
    void Promise.all([sb.state().then((s) => s && renderState(s)), sb.card().then(showCard)])
      .catch(() => {})
      .finally(() => (loading = false));
  };

  $('sbPhoto').addEventListener('click', () => {
    sb.capture('photo');
    window.setTimeout(refresh, 1500);
  });
  $('sbClip').addEventListener('click', () => {
    sb.capture('clip');
    window.setTimeout(refresh, 7000);
  });
  $('sbFolder').addEventListener('click', () => sb.openFolder());
  support.addEventListener('click', () => void sb.supportGate().then(showCard));
  save.addEventListener('click', () => {
    if (!card) return;
    save.disabled = true;
    status.textContent = 'Saving…';
    canvas.toBlob(async (blob) => {
      const name = blob ? await sb.saveCard(new Uint8Array(await blob.arrayBuffer())).catch(() => null) : null;
      status.textContent = name ? `Saved as ${name}.` : 'Could not save the card.';
      save.disabled = false;
      refresh();
    }, 'image/png');
  });
  copy.addEventListener('click', () => {
    if (!card) return;
    canvas.toBlob(async (blob) => {
      const ok = blob ? await sb.copyCard(new Uint8Array(await blob.arrayBuffer())).catch(() => false) : false;
      status.textContent = ok ? 'Copied. Paste it anywhere.' : 'Could not copy; use Save the card instead.';
    }, 'image/png');
  });
  // refresh when the window comes back (a photo taken from the popover meanwhile)
  window.addEventListener('focus', () => {
    if (!$('panes').querySelector<HTMLElement>('.pane[data-pane="scrapbook"]')?.hidden) refresh();
  });
  return { refresh };
}
