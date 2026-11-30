/**
 * A small inline colour picker for custom pet colours, shared by the popover and the Den. Built in HTML (no native
 * <input type=color>: in the popover it would take focus and close the window). Hue / saturation / lightness
 * sliders, a hex field, 🎲 Random, and an Advanced disclosure for separate Body, Belly, Markings and Eyes colours
 * (each defaults to a value derived from Body, src/shared/pet-palette.ts).
 *
 * onChange fires while dragging (live = true) and once more when a gesture ends (live = false).
 */
import { derivePalette, hexToHsl, hslToHex, normalizeHex, randomCustom, type CustomColor } from '../../shared/pet-palette.js';
import './color-picker.css';

type Part = 'body' | 'belly' | 'markings' | 'eyes';
const PARTS: { id: Part; label: string }[] = [
  { id: 'body', label: 'Body' },
  { id: 'belly', label: 'Belly' },
  { id: 'markings', label: 'Markings' },
  { id: 'eyes', label: 'Eyes' },
];

export interface ColorPickerOptions {
  species: string;
  initial: CustomColor;
  onChange(c: CustomColor, live: boolean): void;
  /** "Save" adds the colour to the saved swatches */
  onSave?(c: CustomColor): void;
}

export interface ColorPicker {
  el: HTMLElement;
  /** replace the colour from outside (ignored while the user is dragging or typing in it) */
  set(c: CustomColor, species?: string): void;
  get(): CustomColor;
  /** true while a slider is held or the hex field is focused */
  busy(): boolean;
}

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export function createColorPicker(o: ColorPickerOptions): ColorPicker {
  let color: CustomColor = { ...o.initial };
  let species = o.species;
  let part: Part = 'body';
  let advanced = false;
  let held = false;

  const el = h('div', 'cp');
  el.setAttribute('role', 'group');
  el.setAttribute('aria-label', 'Custom colour');

  // parts (Advanced)
  const adv = h('button', 'cp-adv', 'Advanced');
  adv.type = 'button';
  adv.setAttribute('aria-expanded', 'false');
  const parts = h('div', 'cp-parts');
  parts.setAttribute('role', 'radiogroup');
  parts.setAttribute('aria-label', 'Part');
  parts.hidden = true;

  // sliders
  const mk = (label: string, max: number) => {
    const wrap = h('label', 'cp-slider');
    const span = h('span', 'cp-lab', label);
    const r = h('input');
    r.type = 'range';
    r.min = '0';
    r.max = String(max);
    r.step = '1';
    r.setAttribute('aria-label', label);
    wrap.append(span, r);
    return { wrap, r };
  };
  const hue = mk('Hue', 359);
  const sat = mk('Saturation', 100);
  const lig = mk('Lightness', 100);
  hue.r.classList.add('hue');

  // hex + random + save
  const row = h('div', 'cp-row');
  const sw = h('span', 'cp-swatch');
  const hex = h('input', 'cp-hex');
  hex.type = 'text';
  hex.maxLength = 7;
  hex.spellcheck = false;
  hex.autocomplete = 'off';
  hex.setAttribute('aria-label', 'Hex colour');
  const rand = h('button', 'cp-btn cp-rand', '🎲');
  rand.type = 'button';
  rand.title = 'Random colour';
  rand.setAttribute('aria-label', 'Random colour');
  const auto = h('button', 'cp-btn cp-auto', 'Auto');
  auto.type = 'button';
  auto.title = 'Use the colour derived from Body';
  const save = h('button', 'cp-btn cp-save', 'Save');
  save.type = 'button';
  save.title = 'Keep this colour as a swatch (up to 6)';
  row.append(sw, hex, rand, auto);
  if (o.onSave) row.append(save);

  const head = h('div', 'cp-head');
  head.append(adv);
  el.append(hue.wrap, sat.wrap, lig.wrap, row, head, parts);

  /** the colour shown for a part: the override, else the derived default */
  const valueOf = (p: Part): string => {
    if (p === 'body') return color.body;
    const own = color[p];
    if (own) return own;
    const pal = derivePalette(species, color);
    return p === 'belly' ? pal.belly : p === 'markings' ? pal.markings : pal.eye;
  };

  function paint(): void {
    const v = valueOf(part);
    const { h: H, s: S, l: L } = hexToHsl(v);
    if (!held) {
      hue.r.value = String(H);
      sat.r.value = String(S);
      lig.r.value = String(L);
    }
    sat.r.style.setProperty('--a', hslToHex(H, 0, L));
    sat.r.style.setProperty('--b', hslToHex(H, 100, L));
    lig.r.style.setProperty('--a', hslToHex(H, S, 0));
    lig.r.style.setProperty('--m', hslToHex(H, S, 50));
    lig.r.style.setProperty('--b', hslToHex(H, S, 100));
    sw.style.background = v;
    if (document.activeElement !== hex) hex.value = v;
    auto.hidden = part === 'body';
    auto.disabled = part !== 'body' && !color[part];
    parts.replaceChildren(
      ...PARTS.map((p) => {
        const b = h('button', 'cp-part');
        b.type = 'button';
        b.setAttribute('role', 'radio');
        b.setAttribute('aria-checked', String(p.id === part));
        const dot = h('span', 'cp-dot');
        dot.style.background = valueOf(p.id);
        b.append(dot, h('span', '', p.label + (p.id !== 'body' && !color[p.id] ? ' · auto' : '')));
        b.addEventListener('click', () => {
          part = p.id;
          paint();
        });
        return b;
      }),
    );
  }

  function setPart(v: string, live: boolean): void {
    if (part === 'body') color = { ...color, body: v };
    else color = { ...color, [part]: v };
    paint();
    o.onChange({ ...color }, live);
  }

  const fromSliders = (live: boolean) => setPart(hslToHex(Number(hue.r.value), Number(sat.r.value), Number(lig.r.value)), live);
  for (const r of [hue.r, sat.r, lig.r]) {
    r.addEventListener('pointerdown', () => (held = true));
    r.addEventListener('input', () => fromSliders(true));
    r.addEventListener('change', () => {
      held = false;
      fromSliders(false);
    });
  }
  window.addEventListener('pointerup', () => (held = false));
  hex.addEventListener('input', () => {
    const v = normalizeHex(hex.value);
    if (v && hex.value.replace('#', '').length === 6) setPart(v, true);
  });
  hex.addEventListener('change', () => {
    const v = normalizeHex(hex.value);
    if (v) setPart(v, false);
    else hex.value = valueOf(part);
  });
  hex.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') hex.blur();
  });
  rand.addEventListener('click', () => {
    color = randomCustom();
    part = 'body';
    paint();
    o.onChange({ ...color }, false);
  });
  auto.addEventListener('click', () => {
    if (part === 'body') return;
    const next = { ...color };
    delete next[part];
    color = next;
    paint();
    o.onChange({ ...color }, false);
  });
  save.addEventListener('click', () => o.onSave?.({ ...color }));
  adv.addEventListener('click', () => {
    advanced = !advanced;
    adv.setAttribute('aria-expanded', String(advanced));
    parts.hidden = !advanced;
    if (!advanced) part = 'body';
    paint();
  });

  paint();
  return {
    el,
    set(c, sp) {
      if (sp) species = sp;
      if (held || document.activeElement === hex) return;
      color = { ...c };
      paint();
    },
    get: () => ({ ...color }),
    busy: () => held || document.activeElement === hex,
  };
}

/** Hex label for a custom colour: "Custom · #a1b2c3". */
export function customLabel(c: CustomColor): string {
  return `Custom · ${c.body}`;
}
