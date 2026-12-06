/**
 * Den › Pets › Coat & markings (src/shared/coat.ts): a cat's coat (tabby, tortie, tuxedo…) and long hair, and a
 * markings painter for cats and dogs, so a twin can have its real pet's white sock or the patch over one eye.
 *
 * The pet is the Den's own Pet3D. Tap or drag on it to paint soft patches with a brush colour; the rubber takes patches
 * off; Undo takes the last one off. Turn the pet round with the slider to reach its other side. Nothing is saved until
 * Done; the overlay pet updates then.
 */
import type { PackInfo } from '../../shared/ipc.js';
import type { PetInstance } from '../../shared/settings.js';
import { addPatch, BRUSH_COLOURS, CAT_COATS, catCoat, erasePatches, PATTERN_SPECIES, sanitizeCoat, undoPatch, type PetCoat } from '../../shared/coat.js';
import { isCustomChoice, type PetColorChoice } from '../../shared/pet-palette.js';
import { Pet3D } from '../overlay/pet3d.js';

export interface CoatSave {
  coat: PetCoat | null;
  /** a coat preset's colour, when the pet had a preset colour (a custom colour from a photo is kept) */
  color?: PetColorChoice;
}

const SIZES = [
  { id: 's', name: 'Small', r: 0.06 },
  { id: 'm', name: 'Medium', r: 0.1 },
  { id: 'l', name: 'Large', r: 0.16 },
] as const;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

export interface CoatEditor {
  open(p: PetInstance, name: string, pack: PackInfo | undefined, save: (s: CoatSave) => void): void;
}

export function initCoatEditor(): CoatEditor {
  const sheet = el('div', 'mp-sheet coat-sheet');
  sheet.id = 'coat-sheet';
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-modal', 'true');
  sheet.setAttribute('aria-labelledby', 'coat-title');
  sheet.hidden = true;
  const card = el('div', 'mp-card');
  const head = el('header', 'mp-head');
  const title = el('h1', '', 'Coat & markings');
  title.id = 'coat-title';
  const close = el('button', 'mp-close secondary small', '✕');
  close.type = 'button';
  close.setAttribute('aria-label', 'Close');
  head.append(title, close);

  const body = el('div', 'coat-body');
  const stage = el('div', 'coat-stage');
  const canvas = el('canvas', 'coat-canvas');
  canvas.id = 'coat-canvas';
  canvas.setAttribute('aria-label', 'Your pet. Tap or drag on it to paint markings.');
  const turnRow = el('label', 'coat-turn');
  const turn = el('input');
  turn.type = 'range';
  turn.min = '-180';
  turn.max = '180';
  turn.value = '0';
  turn.id = 'coat-turn';
  turnRow.append(document.createTextNode('Turn '), turn);
  const hint = el('p', 'help coat-hint', 'Tap or drag on your pet to paint a patch.');
  stage.append(canvas, turnRow, hint);

  const side = el('div', 'coat-side');
  const coatGroup = el('section', 'coat-group');
  const coatLabel = el('h2', '', 'Coat');
  const coatHelp = el('p', 'help', 'Tabby, tortie or tuxedo? Pick the closest, then paint their own patches.');
  const chips = el('div', 'coat-chips');
  chips.setAttribute('role', 'radiogroup');
  chips.setAttribute('aria-label', 'Coat');
  const longRow = el('label', 'coat-long');
  const longHair = el('input');
  longHair.type = 'checkbox';
  longHair.className = 'switch';
  longHair.setAttribute('role', 'switch');
  longHair.id = 'coat-long';
  longRow.append(longHair, document.createTextNode(' Long hair'));
  coatGroup.append(coatLabel, coatHelp, chips, longRow);

  const markGroup = el('section', 'coat-group');
  const markLabel = el('h2', '', 'Markings');
  const brushes = el('div', 'coat-brushes');
  brushes.setAttribute('role', 'radiogroup');
  brushes.setAttribute('aria-label', 'Brush colour');
  const sizes = el('div', 'coat-sizes');
  sizes.setAttribute('role', 'radiogroup');
  sizes.setAttribute('aria-label', 'Brush size');
  const tools = el('div', 'coat-tools');
  const undo = el('button', 'secondary small', 'Undo');
  undo.type = 'button';
  undo.id = 'coat-undo';
  const clear = el('button', 'secondary small', 'Clear markings');
  clear.type = 'button';
  tools.append(undo, clear);
  markGroup.append(markLabel, brushes, sizes, tools);
  side.append(coatGroup, markGroup);
  body.append(stage, side);

  const foot = el('footer', 'mp-foot coat-foot');
  const cancel = el('button', 'secondary', 'Cancel');
  cancel.type = 'button';
  const done = el('button', '', 'Done');
  done.type = 'button';
  done.id = 'coat-done';
  foot.append(cancel, done);
  card.append(head, body, foot);
  sheet.append(card);
  document.body.append(sheet);

  let pet3d: Pet3D | null = null;
  let draft: PetCoat | null = null;
  let colour: PetColorChoice | null = null;
  let custom = false;
  let brush: string = BRUSH_COLOURS[0].hex;
  let rubber = false;
  let size: number = SIZES[1].r;
  let onSave: ((s: CoatSave) => void) | null = null;
  let timer: number | null = null;
  let last = 0;
  let painting = false;
  let lastAt: [number, number, number] | null = null;

  const brushButtons: HTMLButtonElement[] = [];
  for (const b of BRUSH_COLOURS) {
    const btn = el('button', 'coat-brush');
    btn.type = 'button';
    btn.style.setProperty('--sw', b.hex);
    btn.title = b.name;
    btn.setAttribute('aria-label', `${b.name} brush`);
    btn.setAttribute('role', 'radio');
    btn.addEventListener('click', () => {
      brush = b.hex;
      rubber = false;
      syncTools();
    });
    brushButtons.push(btn);
    brushes.append(btn);
  }
  const rubberBtn = el('button', 'coat-brush coat-rubber', '⌫');
  rubberBtn.type = 'button';
  rubberBtn.title = 'Rubber: tap a patch to take it off';
  rubberBtn.setAttribute('aria-label', 'Rubber');
  rubberBtn.setAttribute('role', 'radio');
  rubberBtn.addEventListener('click', () => {
    rubber = true;
    syncTools();
  });
  brushes.append(rubberBtn);
  const sizeButtons: HTMLButtonElement[] = [];
  for (const sz of SIZES) {
    const btn = el('button', 'secondary small coat-size', sz.name);
    btn.type = 'button';
    btn.setAttribute('role', 'radio');
    btn.addEventListener('click', () => {
      size = sz.r;
      syncTools();
    });
    sizeButtons.push(btn);
    sizes.append(btn);
  }

  function syncTools(): void {
    BRUSH_COLOURS.forEach((b, i) => brushButtons[i].setAttribute('aria-checked', String(!rubber && b.hex === brush)));
    rubberBtn.setAttribute('aria-checked', String(rubber));
    SIZES.forEach((s, i) => sizeButtons[i].setAttribute('aria-checked', String(s.r === size)));
    undo.disabled = !draft?.patches?.length;
    clear.disabled = !draft?.patches?.length;
    for (const c of chips.querySelectorAll<HTMLButtonElement>('button')) c.setAttribute('aria-checked', String(c.dataset.coat === (draft?.coat ?? '')));
    longHair.checked = draft?.longHair === true;
  }

  function apply(): void {
    pet3d?.setCoat(draft);
    syncTools();
  }

  function renderChips(): void {
    chips.replaceChildren();
    const own = el('button', 'coat-chip', 'Their own colours');
    own.type = 'button';
    own.dataset.coat = '';
    own.setAttribute('role', 'radio');
    own.title = 'The colours you picked, with no pattern';
    own.addEventListener('click', () => {
      draft = sanitizeCoat({ ...(draft ?? {}), coat: undefined });
      apply();
    });
    chips.append(own);
    for (const c of CAT_COATS) {
      const b = el('button', 'coat-chip', c.name);
      b.type = 'button';
      b.dataset.coat = c.id;
      b.title = c.blurb;
      b.setAttribute('role', 'radio');
      b.addEventListener('click', () => {
        draft = sanitizeCoat({ ...(draft ?? {}), coat: c.id });
        // a preset colour follows the coat (a tuxedo is black and white); a photo's own colours stay
        if (!custom) {
          colour = c.color;
          pet3d?.setColor(c.color);
        }
        apply();
      });
      chips.append(b);
    }
  }
  renderChips();

  function paintAt(ev: PointerEvent): void {
    if (!pet3d) return;
    const r = canvas.getBoundingClientRect();
    const at = pet3d.pickRest(ev.clientX - r.left, ev.clientY - r.top);
    if (!at) return;
    if (rubber) {
      draft = erasePatches(draft, at, size * 1.1);
      apply();
      return;
    }
    // a drag lays patches about a radius apart, so a stroke reads as one shape and does not use up the patches
    if (lastAt && Math.hypot(at[0] - lastAt[0], at[1] - lastAt[1], at[2] - lastAt[2]) < size * 0.8) return;
    lastAt = at;
    draft = sanitizeCoat(addPatch(draft, { p: at, r: size, c: brush }));
    apply();
  }
  canvas.addEventListener('pointerdown', (ev) => {
    painting = true;
    lastAt = null;
    canvas.setPointerCapture(ev.pointerId);
    paintAt(ev);
  });
  canvas.addEventListener('pointermove', (ev) => painting && paintAt(ev));
  const stop = () => {
    painting = false;
    lastAt = null;
  };
  canvas.addEventListener('pointerup', stop);
  canvas.addEventListener('pointercancel', stop);
  undo.addEventListener('click', () => {
    draft = undoPatch(draft);
    apply();
  });
  clear.addEventListener('click', () => {
    draft = sanitizeCoat({ ...(draft ?? {}), patches: [] });
    apply();
  });
  longHair.addEventListener('change', () => {
    draft = sanitizeCoat({ ...(draft ?? {}), longHair: longHair.checked });
    apply();
  });
  turn.addEventListener('input', () => pet3d?.setTransform({ spin: Number(turn.value) }));

  function tick(): void {
    timer = null;
    if (!pet3d || sheet.hidden || document.hidden) return;
    const now = performance.now();
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0.05;
    last = now;
    // a still, calm pose so a patch lands where the brush is
    pet3d.setPose({ anim: 'idle', facing: 1, glance: null, micro: [] });
    pet3d.frame(dt);
    timer = window.setTimeout(tick, 50);
  }

  function hide(): void {
    sheet.hidden = true;
    if (timer !== null) clearTimeout(timer);
    timer = null;
    onSave = null;
  }
  close.addEventListener('click', hide);
  cancel.addEventListener('click', hide);
  sheet.addEventListener('keydown', (e) => e.key === 'Escape' && hide());
  done.addEventListener('click', () => {
    const save = onSave;
    hide();
    save?.({ coat: sanitizeCoat(draft), ...(!custom && colour ? { color: colour } : {}) });
  });

  return {
    open(p, name, pack, save) {
      if (!pack) return;
      onSave = save;
      draft = sanitizeCoat(p.coat) ?? null;
      colour = p.color;
      custom = isCustomChoice(p.color);
      const cats = PATTERN_SPECIES.has(p.species);
      coatGroup.hidden = !cats;
      title.textContent = `${name}'s coat & markings`;
      markLabel.textContent = cats ? 'Their own markings' : 'Markings';
      turn.value = '0';
      sheet.hidden = false;
      if (!pet3d) {
        try {
          pet3d = new Pet3D(canvas, 'high');
          pet3d.setSize(260, 260);
        } catch {
          hint.textContent = 'The 3D preview needs WebGL, which is off on this computer.';
          return;
        }
      }
      const pd = pet3d;
      pd.setTransform(null);
      void pd.load(pack, p.color ?? undefined).then(() => {
        pd.setCoat(draft);
        syncTools();
        last = 0;
        if (timer === null) tick();
      });
      syncTools();
      done.focus();
    },
  };
}

/** The Pets row's button label for a pet (a coat or markings already set says so). */
export function coatButtonLabel(p: PetInstance): string {
  const c = p.coat;
  const name = catCoat(c?.coat)?.name;
  const n = c?.patches?.length ?? 0;
  if (name || n) return `🎨 ${[name, n ? `${n} patch${n === 1 ? '' : 'es'}` : ''].filter(Boolean).join(' · ')}…`;
  return '🎨 Coat & markings…';
}
