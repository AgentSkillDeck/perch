/**
 * The menu-bar popover page. Renders only what main pushes (MenuState); no timers, no polling. Every control sends
 * one allow-listed action (src/shared/popover.ts) and main pushes the result back.
 */
import { MENU_SECTIONS, type MenuSectionId } from '../../shared/menu-sections.js';
import { showStatusChip, type MenuAction, type MenuState } from '../../shared/popover.js';
import { draftAfterState } from '../../shared/notes.js';
import { PHRASE_RATES, PHRASE_RATE_LABELS, type PhraseRate } from '../../shared/lyrebird/mimic.js';
import type { CustomColor } from '../../shared/pet-palette.js';
import { petMonogram } from '../../shared/monogram.js';
import { createColorPicker, customLabel, type ColorPicker } from '../shared/color-picker.js';
import { Folds, OLD_LOOK_PREF } from './folds.js';

const api = window.perchMenu;
const $ = (id: string) => document.getElementById(id)!;

let state: MenuState | null = null;
const infoOpen = new Set<MenuSectionId>();
let picker: 'feed' | 'trick' | 'feedAll' | 'note' | null = null;
/** "Deliver a note": what is typed so far and the paper picked (kept across pushes and closes, cleared on Deliver) */
let noteDraft = '';
/** what Deliver sent and how many notes there were then: the words stay until main shows the note was taken */
let noteSent: { text: string; count: number } | null = null;
let notePaper = 'sun';
/** "+" on the household row: the species row below picks a pet to ADD instead of swapping the focus pet */
let adding = false;
let draggingVolume = false;
/** the custom colour picker under the Pet section ("+" chip) */
let colorOpen = false;
let picker2: ColorPicker | null = null;
let pickerSpecies = '';
let liveTimer: number | null = null;
let liveColor: CustomColor | null = null;
/** live colour while dragging: at most ~12 writes a second, the last one always lands */
function sendLive(c: CustomColor, live: boolean): void {
  liveColor = c;
  if (!live) {
    if (liveTimer !== null) clearTimeout(liveTimer);
    liveTimer = null;
    api.act({ type: 'customColor', custom: c });
    return;
  }
  if (liveTimer !== null) return;
  liveTimer = window.setTimeout(() => {
    liveTimer = null;
    if (liveColor) api.act({ type: 'customColor', custom: liveColor });
  }, 80);
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

const act = (a: MenuAction) => api.act(a);

const INFO_SVG = '<svg viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="5.2" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M6 5.3v3.2M6 3.4v.2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>';

function heading(id: MenuSectionId, trail?: HTMLElement): HTMLElement[] {
  const def = MENU_SECTIONS.find((s) => s.id === id)!;
  const h = el('div', 'heading');
  h.append(el('span', 'eyebrow', def.title));
  const b = el('button', 'info-btn');
  b.type = 'button';
  b.innerHTML = INFO_SVG;
  b.setAttribute('aria-label', `About ${def.title}`);
  b.setAttribute('aria-expanded', String(infoOpen.has(id)));
  b.addEventListener('click', () => {
    if (infoOpen.has(id)) infoOpen.delete(id);
    else infoOpen.add(id);
    render();
  });
  h.append(b);
  if (trail) {
    trail.classList.add('trail');
    h.append(trail);
  }
  const out: HTMLElement[] = [h];
  if (infoOpen.has(id)) out.push(el('div', 'info', def.info));
  return out;
}

function switchRow(icon: string, title: string, sub: string, on: boolean, onChange: (v: boolean) => void, disabled = false): HTMLElement {
  const row = el('label', 'srow');
  const badge = el('span', 'badge', icon);
  badge.setAttribute('aria-hidden', 'true');
  const txt = el('span', 'txt');
  txt.append(el('div', 't', title));
  if (sub) txt.append(el('div', 's', sub));
  const sw = el('input', 'switch');
  sw.type = 'checkbox';
  sw.setAttribute('role', 'switch');
  sw.checked = on;
  sw.disabled = disabled;
  sw.addEventListener('change', () => onChange(sw.checked));
  row.append(badge, txt, sw);
  return row;
}

function chip(label: string, pressed: boolean, onClick: () => void, title?: string): HTMLButtonElement {
  const b = el('button', 'chip', label);
  b.type = 'button';
  b.setAttribute('aria-pressed', String(pressed));
  if (title) b.title = title;
  b.addEventListener('click', onClick);
  return b;
}

// ---------- sections ----------

/** Play "More" stays as the owner left it; never reset on blur */
const PREF_MORE = 'perch.popover.playMore';
function pref(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}
function setPref(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? '1' : '0');
  } catch {
    /* storage off: the disclosure just forgets */
  }
}
let moreOpen = pref(PREF_MORE);
/** "Change look", "Change <pet> into" and "Phrases": folded again on every open (folds.ts) */
const folds = new Folds();
try {
  localStorage.removeItem(OLD_LOOK_PREF);
} catch {
  /* storage off */
}
/** the one thing the last click opened: only it plays the reveal animation (render() rebuilds on every push) */
let reveal: string | null = null;
function revealOnce(node: HTMLElement, key: string): HTMLElement {
  if (reveal === key) {
    node.classList.add('reveal');
    reveal = null;
  }
  return node;
}

const CHEVRON = '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M3.5 2l3 3-3 3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/** a quiet full-width row that opens a section part: label, a short summary, a chevron that turns */
function disclosure(label: string, summary: string, open: boolean, onToggle: () => void, cls = ''): HTMLButtonElement {
  const b = el('button', `disclose${cls ? ` ${cls}` : ''}`);
  b.type = 'button';
  b.setAttribute('aria-expanded', String(open));
  const chev = el('span', 'chev');
  chev.innerHTML = CHEVRON;
  b.append(el('span', 'dl', label), el('span', 'ds', summary), chev);
  b.addEventListener('click', onToggle);
  return b;
}

function playSection(s: MenuState): HTMLElement[] {
  // the everyday four are big; the rest sit in a quieter grid behind "More"
  const main = el('div', 'tiles main-tiles');
  const extra = el('div', 'tiles extra-tiles');
  const tile = (where: HTMLElement, em: string, label: string, title: string, onClick: () => void, more?: 'feed' | 'trick') => {
    const b = el('button', 'tile');
    b.type = 'button';
    b.title = title;
    b.dataset.tile = label;
    b.append(el('span', 'em', em), el('span', 'lbl', label));
    if (more) {
      const m = el('span', 'more', '▾');
      m.title = more === 'feed' ? 'Choose a food' : 'Choose a trick';
      b.append(m);
      if (picker === more) b.classList.add('open');
      // the chevron (or a long press) opens the picker; a plain click does the default
      let pressTimer: number | null = null;
      let long = false;
      b.addEventListener('pointerdown', (e) => {
        long = false;
        if ((e.target as HTMLElement).classList.contains('more')) return;
        pressTimer = window.setTimeout(() => {
          long = true;
          picker = picker === more ? null : more;
          reveal = 'picker';
          render();
        }, 450);
      });
      const clear = () => {
        if (pressTimer !== null) clearTimeout(pressTimer);
        pressTimer = null;
      };
      b.addEventListener('pointerup', clear);
      b.addEventListener('pointerleave', clear);
      b.addEventListener('click', (e) => {
        if (long) return;
        // Feed always opens the food list (pick what to drop); Trick does a random trick unless ▾ is pressed
        if (more === 'feed' || (e.target as HTMLElement).classList.contains('more')) {
          picker = picker === more ? null : more;
          reveal = 'picker';
          render();
          return;
        }
        onClick();
      });
    } else b.addEventListener('click', onClick);
    where.append(b);
  };
  const g = s.games;
  tile(main, '🎤', 'Talk', `Talk to ${s.name}`, () => act({ type: 'talk' }));
  tile(main, s.play.favourite.emoji || '🍖', 'Feed', `Choose a food for ${s.name}`, () => act({ type: 'feed' }), 'feed');
  tile(main, '✨', 'Trick', 'A random trick (▾ to choose)', () => act({ type: 'trick' }), 'trick');
  const fetchTile = (where: HTMLElement) => tile(where, '🎾', 'Fetch', `Throw a toy for ${s.name}: drag it and let go`, () => act({ type: 'game', game: 'fetch' }));
  const hereTile = (where: HTMLElement) => tile(where, '📍', 'Here', 'Bring the pet to this screen', () => act({ type: 'bringHere' }));
  // the fourth big tile is the game when there is one, else "Here"
  if (g?.fetch) fetchTile(main);
  else hereTile(main);
  tile(extra, '🫧', 'Breathe', 'Breathe along for a minute', () => act({ type: 'breathe' }));
  tile(extra, '🎉', 'Party', 'Party!', () => act({ type: 'party' }));
  if (g?.fetch) hereTile(extra);
  tile(extra, '📸', 'Photo', `A photo of just ${s.name}, saved to Pictures › Perch (${s.platform === 'darwin' ? '⌃⌥P' : 'Ctrl+Alt+P'})`, () => act({ type: 'snap' }));
  tile(extra, '🎬', 'Clip', `A 4-second clip of ${s.name} as a GIF, saved to Pictures › Perch`, () => act({ type: 'clip' }));
  tile(extra, '🎞️', 'Meet', `Meet my Perch: a short video of ${s.name} for TikTok, Reels or Shorts, made on this computer`, () => act({ type: 'meetClip' }));
  if (g?.together) tile(extra, '🤝', 'Together', 'Play together', () => act({ type: 'playTogether' }));
  // like Feed, a plain click never drops food: it opens a one-choice list (each pet's favourite) to confirm
  if (g?.feedAll)
    tile(extra, '🍽️', 'Feed all', 'A favourite for everyone', () => {
      picker = picker === 'feedAll' ? null : 'feedAll';
      reveal = 'picker';
      render();
    });
  if (s.notes)
    tile(extra, '📝', 'Note', `${s.name} brings a sticky note to your desktop`, () => {
      picker = picker === 'note' ? null : 'note';
      reveal = 'picker';
      render();
    });
  if (g?.hide) tile(extra, '🙈', 'Hide', `Hide and seek: ${s.name} hides, tap to find`, () => act({ type: 'game', game: 'hide' }));
  if (g?.laser) tile(extra, '🔴', 'Laser', 'Laser dot for the cat: move the pointer, hold still to make it pounce', () => act({ type: 'game', game: 'laser' }));
  if (g?.tug) tile(extra, '🪢', 'Tug', 'Tug of war: press and hold the toy by the dog', () => act({ type: 'game', game: 'tug' }));

  // "Feed all" and "Note" live in the extra grid: their pickers keep that grid open
  const showExtra = moreOpen || picker === 'feedAll' || picker === 'note';
  const names = [...extra.children].map((t) => (t as HTMLElement).dataset.tile);
  const toggle = disclosure(showExtra ? 'Less' : 'More', showExtra ? '' : String(names.length), showExtra, () => {
    moreOpen = !showExtra;
    setPref(PREF_MORE, moreOpen);
    if (!moreOpen && (picker === 'feedAll' || picker === 'note')) picker = null;
    reveal = 'more';
    render();
  }, 'more-toggle');
  toggle.title = showExtra ? 'Fewer actions' : `More: ${names.join(', ')}`;
  const out = [...heading('play', toggle), main];
  if (showExtra) out.push(revealOnce(extra, 'more'));
  // the picker opens right under the row of the tile that opened it (not below every tile, where it went unnoticed)
  const place = (p: HTMLElement, opener: string, title: string) => {
    p.prepend(el('div', 'picker-title', title));
    revealOnce(p, 'picker');
    for (const [grid, cols] of [[main, 4], [extra, 4]] as const) {
      const all = [...grid.children];
      const i = all.findIndex((t) => (t as HTMLElement).dataset.tile === opener);
      if (i < 0) continue;
      const end = Math.min(all.length - 1, Math.floor(i / cols) * cols + cols - 1);
      all[end].after(p);
      return;
    }
    main.after(p);
  };
  if (picker === 'feed') {
    const p = el('div', 'picker');
    for (const f of s.play.foods) p.append(chip(`${f.emoji} ${f.name}${f.kind === 'fav' ? ' ⭐' : ''}`, false, () => ((picker = null), act({ type: 'feed', food: f.id })), f.kind === 'fav' ? 'Favourite' : f.kind === 'dislike' ? 'Not a fan' : undefined));
    place(p, 'Feed', `Pick a food for ${s.name}`);
  } else if (picker === 'feedAll') {
    const p = el('div', 'picker');
    p.append(chip("⭐ Everyone's favourite", false, () => ((picker = null), act({ type: 'feedAll' })), 'Each pet gets its own favourite food'));
    place(p, 'Feed all', 'Feed every pet');
  } else if (picker === 'trick') {
    const p = el('div', 'picker');
    for (const t of s.play.tricks) p.append(chip(t.name, false, () => ((picker = null), act({ type: 'trick', id: t.id }))));
    place(p, 'Trick', 'Pick a trick');
  } else if (picker === 'note' && s.notes) {
    place(noteForm(s, s.notes), 'Note', `A note from ${s.name}`);
  }
  return out;
}

/**
 * "Deliver a note" (src/shared/notes.ts): a few words, a paper colour, Deliver. The pet fetches the note from the edge
 * of its screen and drops it on the desktop; ✕ on the note puts it away. Never on its own, only from here.
 */
function noteForm(s: MenuState, v: NonNullable<MenuState['notes']>): HTMLElement {
  const p = el('div', 'picker note-form');
  const form = el('form', 'note-compose');
  const input = el('textarea', 'note-input');
  input.rows = 2;
  input.maxLength = v.maxChars;
  input.value = noteDraft;
  input.placeholder = 'Drink some water 💧';
  input.setAttribute('aria-label', `What should the note say?`);
  input.spellcheck = false;
  input.disabled = v.full || v.busy;
  holdWhileEditing(input);
  input.addEventListener('input', () => {
    noteDraft = input.value;
    send.disabled = input.disabled || !noteDraft.trim();
  });
  const papers = el('div', 'note-papers');
  papers.setAttribute('role', 'radiogroup');
  papers.setAttribute('aria-label', 'Paper colour');
  if (!v.colors.some((c) => c.id === notePaper)) notePaper = v.colors[0]?.id ?? 'sun';
  for (const c of v.colors) {
    const b = el('button', 'note-paper');
    b.type = 'button';
    b.style.background = c.paper;
    b.title = c.name;
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-label', c.name);
    b.setAttribute('aria-checked', String(c.id === notePaper));
    b.addEventListener('click', () => {
      notePaper = c.id;
      for (const o of papers.children) o.setAttribute('aria-checked', String(o === b));
    });
    papers.append(b);
  }
  const send = el('button', 'chip primary', 'Deliver');
  send.type = 'submit';
  send.disabled = input.disabled || !noteDraft.trim();
  const deliver = () => {
    const text = input.value.trim();
    if (!text || input.disabled) return;
    // the words stay in the box until main shows the note was taken (a refusal, busy or full, keeps them)
    noteDraft = input.value;
    noteSent = { text, count: v.count };
    act({ type: 'deliverNote', text, color: notePaper });
  };
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    deliver();
  });
  // Enter delivers; Shift+Enter starts a new line
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      deliver();
    }
  });
  const row = el('div', 'note-row');
  row.append(papers, send);
  form.append(input, row);
  const help = v.full
    ? `${v.max} notes is plenty. Tap ✕ on one first.`
    : v.busy
      ? `${s.name} is on the way with the last one.`
      : v.count
        ? `${v.count} of ${v.max} on your desktop. Tap ✕ on a note when you're done with it.`
        : `${s.name} fetches it from the edge of the screen and drops it on your desktop.`;
  p.append(form, el('p', 'note-help', help));
  return p;
}

/** "+" at the household limit: a short inline hint under the row, gone after a few seconds */
const CAP_HINT_MS = 4000;
let capHint = false;
let capHintTimer: number | null = null;
function showCapHint(): void {
  if (capHintTimer !== null) clearTimeout(capHintTimer);
  if (!capHint) reveal = 'capHint';
  capHint = true;
  render();
  capHintTimer = window.setTimeout(() => {
    capHintTimer = null;
    capHint = false;
    render();
  }, CAP_HINT_MS);
}

/** The household row: every pet (the ring is the one the popover acts on), "+" to add, ✕ to send one home. */
function householdRow(s: MenuState): HTMLElement | null {
  const h = s.household;
  if (!h) return null;
  const row = el('div', 'household');
  row.setAttribute('role', 'radiogroup');
  row.setAttribute('aria-label', 'Your pets');
  for (const p of h.pets) {
    const b = el('button', 'hpet');
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(p.focus));
    b.title = p.name;
    // gallery and imported pets have no portrait: a letter, never a broken image
    if (p.portraitUrl) {
      const img = el('img');
      img.src = p.portraitUrl;
      img.alt = '';
      b.append(img);
    } else b.append(el('span', 'hmono', petMonogram(p.name)));
    b.append(el('span', 'hname', p.name));
    b.addEventListener('click', () => {
      adding = false;
      if (!p.focus) act({ type: 'focusPet', id: p.id });
    });
    if (h.canRemove) {
      const x = el('span', 'x', '✕');
      x.setAttribute('role', 'button');
      x.title = `Send ${p.name} home (Bring back is in the Den)`;
      x.setAttribute('aria-label', x.title);
      x.addEventListener('click', (e) => {
        e.stopPropagation();
        act({ type: 'removePet', id: p.id });
      });
      b.append(x);
    }
    row.append(b);
  }
  const add = el('button', 'hpet add', '+');
  add.type = 'button';
  // at the limit "+" stays a live button: a click explains the limit (a faded dead button read as broken)
  const atCap = !h.canAdd;
  add.title = atCap ? `${h.addTip} Send one home in the Den to swap.` : h.addTip;
  add.setAttribute('aria-label', add.title);
  if (atCap) add.classList.add('at-cap');
  else add.setAttribute('aria-pressed', String(adding));
  add.addEventListener('click', () => {
    if (atCap) {
      showCapHint();
      return;
    }
    adding = !adding;
    reveal = 'adding';
    render();
  });
  const wrap = el('span', 'add-wrap');
  wrap.append(add);
  row.append(wrap);
  if (!capHint || !atCap) return row;
  // the hint sits right under the row and goes away on its own
  const hint = el('div', 'cap-hint');
  hint.setAttribute('role', 'status');
  const n = h.pets.length;
  hint.append(el('span', '', `${n === 3 ? 'Three' : n} pets is the most for now. Send one home in the Den to swap.`));
  const open = el('button', 'link-btn on', 'Open Pets');
  open.type = 'button';
  open.addEventListener('click', () => act({ type: 'openDen', pane: 'pets' }));
  hint.append(open);
  const box = el('div', 'household-wrap');
  box.append(row, revealOnce(hint, 'capHint'));
  return box;
}

function petSection(s: MenuState): HTMLElement[] {
  const av = el('div', 'avatars');
  av.setAttribute('role', 'radiogroup');
  av.setAttribute('aria-label', 'Pet');
  for (const p of s.pets) {
    const b = el('button', 'avatar');
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(p.current));
    b.title = p.name;
    b.setAttribute('aria-label', p.name);
    if (p.portraitUrl) {
      const img = el('img');
      img.src = p.portraitUrl;
      img.alt = '';
      b.append(img);
    } else b.append(el('span', 'mono', petMonogram(p.name)));
    // the name under each face: ten small faces alone were hard to tell apart and to hit
    b.append(el('span', 'av-name', p.name));
    b.addEventListener('click', () => {
      if (adding) {
        adding = false;
        act({ type: 'addPet', species: p.id });
      } else if (!p.current) act({ type: 'pet', id: p.id });
    });
    if (adding) b.setAttribute('aria-checked', 'false');
    av.append(b);
  }
  const hrow = householdRow(s);
  const out = [...heading('pet'), ...(hrow ? [hrow] : [])];
  const currentColour = s.custom ? customLabel(s.custom) : (s.colors.find((c) => c.current)?.name ?? '');
  const currentPet = s.pets.find((p) => p.current)?.name ?? '';
  // "Change look" and, inside it, "Change <pet> into": folded on every open (folds.ts). Adding a pet always shows
  // the faces (they are the picker for the new pet); the custom colour picker keeps the look open too.
  const lookVisible = folds.isOpen('look') || colorOpen;
  const face = s.pets.find((p) => p.current)?.portraitUrl;
  // the lyrebird's own card (Copy my voice, Phrases) sits above the look fold, so the fold stays one piece
  if (!adding && s.lyre) out.push(lyreBlock(s.lyre, s.name));
  if (!adding) {
    const d = disclosure('Change look', lookVisible ? '' : currentColour, lookVisible, () => {
      folds.set('look', !lookVisible);
      if (!folds.isOpen('look')) colorOpen = false;
      reveal = 'look';
      render();
    });
    d.title = `Change ${s.name} into another pet${currentPet ? ` (now ${currentPet})` : ''}, or pick a colour`;
    // a peek at what is set now: the species face and the colour swatch
    if (!lookVisible) {
      const peek = el('span', 'peek');
      if (face) peek.append(peekFace(face));
      const sw = s.custom?.body ?? s.colors.find((c) => c.current)?.swatch;
      if (sw) {
        const dot = el('span', 'peek-dot');
        dot.style.background = sw;
        peek.append(dot);
      }
      d.querySelector('.ds')!.before(peek);
    }
    out.push(d);
  }
  if (!adding && !lookVisible) return out;
  const look = el('div', 'look');
  if (adding) {
    look.append(el('div', 'sublabel', 'Pick a pet to add'), av);
    out.push(revealOnce(look, 'adding'));
    return out;
  }
  // the fifteen faces fold away behind their own row, with a peek at the face that is on now
  const intoOpen = folds.isOpen('into');
  const into = disclosure(`Change ${s.name} into`, intoOpen ? '' : currentPet, intoOpen, () => {
    folds.toggle('into');
    reveal = 'into';
    render();
  }, 'sub-disclose');
  into.title = `Pick another pet for ${s.name}`;
  if (!intoOpen && face) {
    const peek = el('span', 'peek');
    peek.append(peekFace(face));
    into.querySelector('.ds')!.before(peek);
  }
  look.append(into);
  if (intoOpen) look.append(revealOnce(av, 'into'));
  out.push(revealOnce(look, 'look'));
  if (s.colors.length || s.customAllowed) {
    const dots = el('div', 'dots');
    dots.setAttribute('role', 'radiogroup');
    dots.setAttribute('aria-label', 'Colour');
    const dot = (bg: string, name: string, current: boolean, onClick: () => void) => {
      const b = el('button', 'dot');
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(current));
      b.title = name;
      b.setAttribute('aria-label', name);
      b.style.background = bg;
      b.addEventListener('click', onClick);
      return b;
    };
    for (const c of s.colors) dots.append(dot(c.swatch, c.name, c.current, () => !c.current && act({ type: 'color', id: c.id })));
    // saved custom swatches: ✕ on hover, or a long press, removes one
    s.saved.forEach((c, i) => {
      const cur = !!s.custom && s.custom.body === c.body && s.custom.belly === c.belly && s.custom.markings === c.markings && s.custom.eyes === c.eyes;
      const b = dot(c.body, `Saved · ${c.body}`, cur, () => act({ type: 'customColor', custom: c }));
      b.classList.add('saved-dot');
      const x = el('span', 'x', '✕');
      x.setAttribute('role', 'button');
      x.setAttribute('aria-label', 'Remove this swatch');
      x.addEventListener('click', (e) => {
        e.stopPropagation();
        act({ type: 'removeSaved', index: i });
      });
      let t: number | null = null;
      b.addEventListener('pointerdown', () => (t = window.setTimeout(() => act({ type: 'removeSaved', index: i }), 700)));
      b.addEventListener('pointerup', () => t !== null && clearTimeout(t));
      b.addEventListener('pointerleave', () => t !== null && clearTimeout(t));
      b.append(x);
      dots.append(b);
    });
    // a custom colour that is not one of the saved ones shows as its own selected dot
    if (s.custom && !s.saved.some((c) => c.body === s.custom!.body && c.belly === s.custom!.belly && c.markings === s.custom!.markings && c.eyes === s.custom!.eyes))
      dots.append(dot(s.custom.body, customLabel(s.custom), true, () => undefined));
    if (s.customAllowed) {
      const add = el('button', 'dot add-dot', '+');
      add.type = 'button';
      add.title = 'Custom colour';
      add.setAttribute('aria-label', 'Custom colour');
      add.setAttribute('aria-expanded', String(colorOpen));
      add.addEventListener('click', () => {
        colorOpen = !colorOpen;
        render();
      });
      dots.append(add);
    }
    dots.append(el('span', 'dot-name', currentColour));
    look.append(dots);
    if (colorOpen && s.customAllowed) {
      const initial = s.custom ?? { body: s.colors.find((c) => c.current)?.swatch.startsWith('#') ? s.colors.find((c) => c.current)!.swatch : '#f0953c' };
      if (!picker2 || pickerSpecies !== s.species) {
        pickerSpecies = s.species;
        picker2 = createColorPicker({
          species: s.species,
          initial,
          onChange: (c, live) => sendLive(c, live),
          onSave: (c) => act({ type: 'saveColor', custom: c }),
        });
      } else picker2.set(initial, s.species);
      look.append(picker2.el);
    }
  }
  return out;
}

function peekFace(src: string): HTMLImageElement {
  const img = el('img');
  img.src = src;
  img.alt = '';
  return img;
}

function soundSection(s: MenuState): HTMLElement[] {
  const snd = s.sound;
  const quietOn = snd.quietUntil !== null;
  const status = el('span', `link-btn${quietOn ? ' on' : ''}`, snd.quietLabel);
  const out = [...heading('sound', status)];
  // Sounds: one line of icon, slider, %, switch
  const row = el('div', 'srow sound-row');
  row.title = snd.on ? 'Sounds on' : 'Sounds off';
  const badge = el('span', 'sicon', snd.on ? '🔊' : '🔇');
  badge.setAttribute('aria-hidden', 'true');
  const range = el('input', 'vol');
  range.type = 'range';
  range.min = '0';
  range.max = '100';
  range.step = '5';
  range.value = String(Math.round(snd.volume * 100));
  range.disabled = !snd.on;
  range.setAttribute('aria-label', 'Volume');
  range.style.setProperty('--v', `${range.value}%`);
  const outp = el('output', '', `${Math.round(snd.volume * 100)}%`);
  range.addEventListener('pointerdown', () => (draggingVolume = true));
  range.addEventListener('pointerup', () => (draggingVolume = false));
  range.addEventListener('input', () => {
    outp.textContent = `${range.value}%`;
    range.style.setProperty('--v', `${range.value}%`);
    act({ type: 'volume', value: Number(range.value) / 100 });
  });
  const sw = el('input', 'switch');
  sw.type = 'checkbox';
  sw.setAttribute('role', 'switch');
  sw.setAttribute('aria-label', 'Sounds');
  sw.checked = snd.on;
  sw.addEventListener('change', () => act({ type: 'sounds', on: sw.checked }));
  row.append(badge, range, outp, sw);
  out.push(row);
  const shy = switchRow('🙈', 'Shy in meetings', snd.shyAvailable ? '' : 'Needs mic and camera alerts', snd.shy, (v) => act({ type: 'shy', on: v }), !snd.shyAvailable);
  shy.title = snd.shyAvailable ? 'Hides while the camera is on' : 'Needs mic and camera alerts';
  out.push(shy);
  // Quiet: a segmented control. Main only knows "quiet until", so only Off can show as the chosen one.
  const quiet = el('div', 'quiet-row');
  const seg = el('div', 'seg');
  seg.setAttribute('role', 'group');
  seg.setAttribute('aria-label', 'Quiet');
  seg.append(
    chip('30m', false, () => act({ type: 'quiet', choice: '30m' }), 'Quiet for 30 minutes'),
    chip('1h', false, () => act({ type: 'quiet', choice: '1h' }), 'Quiet for an hour'),
    chip('Tomorrow', false, () => act({ type: 'quiet', choice: 'tomorrow' }), 'Quiet until 08:00 tomorrow'),
    chip('Off', !quietOn, () => act({ type: 'quiet', choice: 'off' }), 'Not quiet'),
  );
  const ql = el('span', 'sicon', '🤫');
  ql.setAttribute('aria-hidden', 'true');
  quiet.append(ql, el('span', 'qlabel', 'Quiet'), seg);
  out.push(quiet);
  return out;
}

function repliesSection(s: MenuState): HTMLElement[] {
  return [...heading('replies'), switchRow('💬', 'Smart replies', s.replies.on ? s.replies.provider : 'Off · built-in lines', s.replies.on, (v) => act({ type: 'replies', on: v }))];
}

const AGENT_BADGES: Record<string, [string, string]> = {
  'Claude Code': ['CC', '#d97857'],
  Codex: ['Cx', '#339e78'],
  'Codex CLI': ['Cx', '#339e78'],
  'Gemini CLI': ['Ge', '#4d80f2'],
  Aider: ['Ai', '#8c66d9'],
  OpenCode: ['OC', '#595966'],
  Goose: ['Gs', '#e6b333'],
  Amp: ['Am', '#e64d73'],
  'Cursor Agent': ['Cu', '#40404d'],
  'Qwen Code': ['Qw', '#7359f2'],
};

function agentsSection(s: MenuState): HTMLElement[] {
  const out = [...heading('agents')];
  if (!s.agents.enabled) out.push(el('div', 'empty', 'Agent reactions are off.'));
  else if (!s.agents.rows.length) out.push(el('div', 'empty', 'No agents running.'));
  for (const r of s.agents.rows) {
    const row = el('div', 'agent');
    const [mono, colour] = AGENT_BADGES[r.agent] ?? [r.agent.slice(0, 2), '#6b7280'];
    const b = el('span', 'mono-badge', mono);
    b.style.background = colour;
    row.append(b, el('span', 'name', r.agent), el('span', 'where', r.where ? `· ${r.where}` : ''), el('span', `state ${r.state}`, r.for ? `${r.state} · ${r.for}` : r.state));
    out.push(row);
  }
  if (s.agents.more > 0) out.push(el('div', 'empty', `and ${s.agents.more} more`));
  return out;
}

function privacySection(s: MenuState): HTMLElement[] {
  const p = s.privacy;
  const toggle = el('button', `link-btn${p.alerts ? ' on' : ''}`, p.alerts ? '🔔 Alerts on' : '🔕 Alerts off');
  toggle.type = 'button';
  toggle.title = 'Tell me when the mic or camera turns on';
  toggle.addEventListener('click', () => act({ type: 'alerts', on: !p.alerts }));
  const tiles = el('div', 'ptiles');
  const tile = (em: string, title: string, live: boolean) => {
    const t = el('div', `ptile${live ? ' live' : ''}`);
    const txt = el('div');
    txt.append(el('div', 't', title), el('div', 's', !p.alerts ? '—' : live ? 'Live' : 'Off'));
    t.append(el('span', 'em', em), txt);
    return t;
  };
  tiles.append(tile('🎙️', 'Mic', p.alerts && p.mic), tile('📷', 'Camera', p.alerts && p.camera));
  const out = [...heading('privacy', toggle), tiles];
  if (p.note) out.push(el('div', 'empty', p.note));
  // the OS privacy pages (and Keepwatch on macOS when it is missing): main resolves the URLs
  const links = el('div', 'plinks');
  const link = (label: string, target: 'microphone' | 'camera' | 'keepwatch') => {
    const b = el('button', 'link-btn', label);
    b.type = 'button';
    b.addEventListener('click', () => act({ type: 'openPrivacy', target }));
    return b;
  };
  if (p.keepwatch) links.append(link('Install Keepwatch…', 'keepwatch'));
  links.append(link('Mic settings', 'microphone'), link('Camera settings', 'camera'));
  out.push(links);
  return out;
}

/** a to-do line or the custom minutes field has the keyboard: pushes must not rebuild it under the typing */
let editingFocus = false;
let customMinutes = 15;
const TODO_PLACEHOLDERS = ['One small thing to do', 'And another', 'One more, if you like'];
const hhmm = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** a press inside the Focus section: a push that lands mid-click must not swap the control from under it */
let focusPress = false;
let focusDeferred = false;
document.addEventListener('pointerdown', (e) => {
  focusPress = !!(e.target as HTMLElement | null)?.closest?.('[data-section="focus"]');
}, true);
document.addEventListener('pointerup', () => {
  if (!focusPress) return;
  focusPress = false;
  // after the click this press makes has landed
  setTimeout(() => {
    if (focusDeferred && !editingFocus) render();
  }, 0);
}, true);

/** an input that holds pushes off while it has the keyboard; a held push is drawn once it lets go */
function holdWhileEditing(input: HTMLInputElement | HTMLTextAreaElement): void {
  input.addEventListener('focus', () => (editingFocus = true));
  input.addEventListener('blur', () => {
    editingFocus = false;
    setTimeout(() => {
      if (focusDeferred && !focusPress && !editingFocus) render();
    }, 0);
  });
}

/**
 * The lyrebird's own card (src/shared/lyrebird), two quiet rows in one group:
 * - "Copy my voice": with the Den's "Let the lyrebird copy your voice" on, a "Copy me" chip (listens up to 5 s, then
 *   sings it back in a bird accent); off, the row says so and opens that Den setting.
 * - "Phrases" (a count): folds open to a one-line box to teach it a phrase, and the phrases it knows, each with ▶
 *   (say it) and ✕ (forget it). Folded again on every open (folds.ts).
 */
function lyreBlock(v: NonNullable<MenuState['lyre']>, name: string): HTMLElement {
  const box = el('div', 'lyre');
  let copy: HTMLElement;
  if (v.copyVoice) {
    copy = el('div', 'lyre-row');
    const listen = chip('🎤 Listen', false, () => act({ type: 'lyreListen' }), `${name} ${v.copyHint ?? 'listens for up to 5 seconds, then sings it back in a bird accent.'} Tap ${name} when you're done.`);
    listen.classList.add('lyre-listen');
    copy.append(el('span', 'dl', 'Copy my voice'), listen);
  } else {
    copy = disclosure('Copy my voice', 'Off', false, () => act({ type: 'openDen', pane: 'chat' }), 'lyre-row');
    copy.removeAttribute('aria-expanded');
    copy.title = v.copyHint
      ? `Turn it on in the Den, and ${name} says back what you say in a raspy parrot voice.`
      : `Turn it on in the Den, and ${name} sings back what you say in a bird accent.`;
    copy.setAttribute('aria-label', `Copy my voice is off. Turn it on in the Den.`);
  }
  const open = folds.isOpen('phrases');
  const n = v.phrases.length;
  const phrases = disclosure('Phrases', n ? String(n) : 'None yet', open, () => {
    folds.toggle('phrases');
    reveal = 'phrases';
    render();
  }, `lyre-row${n ? ' counted' : ''}`);
  phrases.title = `Teach ${name} a phrase to say`;
  box.append(copy, phrases);
  if (!open) return box;
  const body = el('div', 'lyre-body');
  const form = el('form', 'lyre-teach');
  const input = el('input', 'lyre-input');
  input.type = 'text';
  input.maxLength = v.maxChars;
  input.placeholder = n >= v.max ? `Knows ${v.max} phrases, the most` : `Teach ${name} a phrase…`;
  input.disabled = n >= v.max;
  input.setAttribute('aria-label', `Teach ${name} a phrase`);
  input.autocomplete = 'off';
  input.spellcheck = false;
  holdWhileEditing(input);
  const teach = el('button', 'chip', 'Teach');
  teach.type = 'submit';
  teach.disabled = input.disabled;
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.replace(/\s+/g, ' ').trim();
    if (!text) return;
    input.value = '';
    act({ type: 'lyreTeach', text });
  });
  form.append(input, teach);
  body.append(form, lyreRateRow(v.rate, name));
  if (n) {
    const list = el('ul', 'lyre-phrases');
    list.setAttribute('aria-label', 'Phrases it knows');
    v.phrases.forEach((p, i) => {
      const li = el('li', 'lyre-phrase');
      const say = el('button', 'lyre-say', '▶');
      say.type = 'button';
      say.title = 'Say it';
      say.setAttribute('aria-label', `Say "${p}"`);
      say.addEventListener('click', () => act({ type: 'lyreSay', index: i }));
      const text = el('span', 'lyre-text', p);
      const x = el('button', 'lyre-forget', '✕');
      x.type = 'button';
      x.title = 'Forget it';
      x.setAttribute('aria-label', `Forget "${p}"`);
      x.addEventListener('click', () => act({ type: 'lyreForget', index: i }));
      li.append(say, text, x);
      list.append(li);
    });
    body.append(list);
  }
  box.append(revealOnce(body, 'phrases'));
  return box;
}

/** "How often" in the Phrases sheet: Rarely (45-90 min), Sometimes (15-30), Often (5-10), with one line of copy. */
function lyreRateRow(rate: PhraseRate, name: string): HTMLElement {
  const box = el('div', 'lyre-rate');
  const row = el('div', 'lyre-rate-row');
  const seg = el('div', 'seg');
  seg.setAttribute('role', 'group');
  seg.setAttribute('aria-label', `How often ${name} says a phrase`);
  seg.append(...PHRASE_RATES.map((r) => chip(PHRASE_RATE_LABELS[r], r === rate, () => r !== rate && act({ type: 'lyreRate', rate: r }), PHRASE_RATE_HINTS[r])));
  row.append(el('span', 'dl', 'How often'), seg);
  box.append(row, el('p', 'lyre-rate-help', `${name} pipes up now and then, and stays hushed in quiet hours.`));
  return box;
}

const PHRASE_RATE_HINTS: Record<PhraseRate, string> = {
  rarely: 'About every 45 to 90 minutes',
  sometimes: 'About every 15 to 30 minutes',
  often: 'About every 5 to 10 minutes',
};

/** Focus together (src/shared/focus.ts): start / stop, the sticky-note to-dos, focus treats and the gentle streak. */
function focusSection(s: MenuState): HTMLElement[] {
  const f = s.focus;
  const out = [...heading('focus')];
  if (!f) return out;
  const run = f.session;
  if (!run) {
    const row = el('div', 'chips focus-start');
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', 'Start a focus session');
    for (const m of [25, 50]) {
      const b = chip(`${m} min`, false, () => act({ type: 'focusStart', minutes: m }), `Focus for ${m} minutes, then a ${m === 25 ? 5 : 10} minute break`);
      row.append(b);
    }
    const custom = el('span', 'focus-custom');
    const num = el('input', 'focus-min');
    num.type = 'number';
    num.min = '5';
    num.max = '120';
    num.step = '5';
    num.value = String(customMinutes);
    num.setAttribute('aria-label', 'Custom minutes');
    holdWhileEditing(num);
    num.addEventListener('change', () => {
      const v = Math.round(Number(num.value));
      if (Number.isFinite(v)) customMinutes = Math.min(120, Math.max(5, v));
    });
    const go = chip('Start', false, () => {
      const v = Math.round(Number(num.value));
      customMinutes = Number.isFinite(v) ? Math.min(120, Math.max(5, v)) : customMinutes;
      act({ type: 'focusStart', minutes: customMinutes });
    }, 'Focus for your own number of minutes');
    custom.append(num, el('span', 'focus-unit', 'min'), go);
    row.append(custom);
    out.push(row);
  } else {
    const line = el('div', 'focus-run');
    const text = run.phase === 'break' ? `☕ Break until ${hhmm(run.endsAt)}` : run.away ? '📖 Paused while you are away' : `📖 Focusing until about ${hhmm(run.endsAt)}`;
    line.append(el('span', 'focus-run-text', text));
    const stop = el('button', 'link-btn', run.phase === 'break' ? 'Skip break' : 'Stop');
    stop.type = 'button';
    stop.title = run.phase === 'break' ? 'End the break now' : 'Stop this session (no treat, and that is fine)';
    stop.addEventListener('click', () => act({ type: 'focusStop' }));
    line.append(stop);
    out.push(line);
  }
  // the sticky note: up to three small things, ticked off with a little hop from the pet
  const note = el('div', 'sticky');
  note.setAttribute('aria-label', 'To-do note');
  f.todos.forEach((t, i) => {
    const row = el('label', `todo${t.done ? ' done' : ''}`);
    const box = el('input', 'todo-box');
    box.type = 'checkbox';
    box.checked = t.done;
    box.disabled = !t.text;
    box.setAttribute('aria-label', t.text ? `Done: ${t.text}` : 'Done');
    box.addEventListener('change', () => act({ type: 'todoToggle', index: i }));
    const input = el('input', 'todo-text');
    input.type = 'text';
    input.maxLength = 80;
    input.value = t.text;
    input.placeholder = TODO_PLACEHOLDERS[i] ?? '';
    input.setAttribute('aria-label', `To-do ${i + 1}`);
    holdWhileEditing(input);
    input.addEventListener('change', () => act({ type: 'todoSet', index: i, text: input.value }));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') input.blur();
    });
    row.append(box, input);
    note.append(row);
  });
  if (f.todos.some((t) => t.done)) {
    const clear = el('button', 'link-btn sticky-clear', 'Clear done');
    clear.type = 'button';
    clear.addEventListener('click', () => act({ type: 'todoClear' }));
    note.append(clear);
  }
  out.push(note);
  const foot = el('div', 'focus-foot');
  if (f.note) foot.append(el('span', 'focus-note', f.note));
  if (f.treats > 0) {
    const fav = s.play.favourite;
    const treat = el('button', 'link-btn on', `${fav.emoji} Treat ×${f.treats}`);
    treat.type = 'button';
    treat.title = `Give ${s.name} a focus treat. You earned these together.`;
    treat.setAttribute('aria-label', `Give ${s.name} a focus treat (${f.treats} left)`);
    treat.addEventListener('click', () => act({ type: 'focusTreat' }));
    foot.append(treat);
  }
  if (foot.childElementCount) out.push(foot);
  return out;
}

const BUILDERS: Record<MenuSectionId, (s: MenuState) => HTMLElement[]> = {
  focus: focusSection,
  play: playSection,
  pet: petSection,
  sound: soundSection,
  replies: repliesSection,
  agents: agentsSection,
  privacy: privacySection,
};

// ---------- update banner (Keepwatch BannerView: tinted box, one line, two small buttons) ----------

function renderBanner(s: MenuState): void {
  const box = $('update-banner');
  const u = s.update;
  if (!u) {
    box.hidden = true;
    box.replaceChildren();
    return;
  }
  const line = el('div', 'banner-line', u.ready ? `Perch ${u.version} is ready.` : `Perch ${u.version} is available.`);
  const buttons = el('div', 'banner-buttons');
  const primary = el('button', 'chip primary', u.ready ? 'Restart now' : 'Download');
  primary.addEventListener('click', () => act({ type: 'updateRestart' }));
  const later = el('button', 'chip', 'Later');
  later.addEventListener('click', () => act({ type: 'updateLater' }));
  buttons.append(primary, later);
  const top = el('div', 'banner-top');
  top.append(line, buttons);
  const nodes: HTMLElement[] = [top];
  // sanitized plain text from main; textContent only
  if (u.notes) nodes.push(el('div', 'banner-notes', u.notes));
  const more = el('button', 'link-btn on', 'What’s new');
  more.addEventListener('click', () => act({ type: 'updateNotes' }));
  nodes.push(more);
  box.replaceChildren(...nodes);
  box.hidden = false;
}

// ---------- the milestone thank-you card (src/shared/support.ts): same tinted box as the banner ----------

function renderSupportCard(s: MenuState): void {
  const box = $('support-card');
  const c = s.support;
  if (!c) {
    box.hidden = true;
    box.replaceChildren();
    return;
  }
  const title = el('div', 'banner-line', c.title);
  const body = el('div', 'support-body', c.body);
  const later = el('button', 'chip', 'Not now');
  later.title = 'No more cards like this';
  later.addEventListener('click', () => act({ type: 'supportCard', answer: 'notnow' }));
  const thanks = el('button', 'chip primary', '♥ Say thanks');
  thanks.addEventListener('click', () => act({ type: 'supportCard', answer: 'thanks' }));
  const buttons = el('div', 'banner-buttons');
  buttons.append(later, thanks);
  box.replaceChildren(title, body, buttons);
  box.hidden = false;
}

// ---------- the quiet anniversary card (src/main/share): once a year, one tap away, easy to put away ----------

function renderYearCard(s: MenuState): void {
  const box = $('year-card');
  const y = s.yearCard;
  if (!y) {
    box.hidden = true;
    box.replaceChildren();
    return;
  }
  const top = el('div', 'banner-top');
  const close = el('button', 'chip', '✕');
  close.title = 'Put it away until next year';
  close.setAttribute('aria-label', close.title);
  close.addEventListener('click', () => act({ type: 'yearCardDismiss' }));
  top.append(el('div', 'banner-line', y.title), close);
  const open = el('button', 'chip primary', 'See our year');
  open.addEventListener('click', () => act({ type: 'yearCardOpen' }));
  box.replaceChildren(top, el('div', 'banner-notes', y.text), open);
  box.hidden = false;
}

// ---------- render ----------

function render(): void {
  const s = state;
  if (!s) return;
  document.body.classList.toggle('vibrant', s.platform === 'darwin');
  document.body.classList.toggle('acrylic', s.platform === 'win32');
  const img = $('portrait') as HTMLImageElement;
  if (s.portraitUrl && img.getAttribute('src') !== s.portraitUrl) img.src = s.portraitUrl;
  img.hidden = !s.portraitUrl;
  const mono = $('portrait-mono');
  mono.hidden = !!s.portraitUrl;
  if (!s.portraitUrl) mono.textContent = petMonogram(s.name);
  $('orb').className = `orb ${s.status.tone}`;
  const ring = $('ring');
  ring.style.strokeDashoffset = String(141.4 * (1 - Math.min(1, Math.max(0.04, s.ring))));
  const pct = Math.round(Math.min(1, Math.max(0, s.ring)) * 100);
  $('energy').textContent = `⚡${pct}`;
  const feel = pct >= 70 ? 'full of beans' : pct >= 40 ? 'doing fine' : pct >= 15 ? 'getting sleepy' : 'about to nap';
  const tip = `Energy ${pct}%: ${s.name} is ${feel}. Play uses it up, and a nap fills it again.`;
  $('orb').title = tip;
  $('orb').setAttribute('aria-label', tip);
  $('orb').setAttribute('role', 'img');
  $('title').textContent = s.status.title;
  $('caption').textContent = s.status.caption;
  $('chip').textContent = s.status.chip;
  $('chip').hidden = !showStatusChip(s.status.chip, s.sections);
  $('den-key').textContent = s.platform === 'darwin' ? '⌘,' : 'Ctrl+,';
  $('den').title = `Open the Den (${$('den-key').textContent})`;
  const pause = $('pause');
  pause.textContent = s.paused ? '▶︎' : '⏸';
  pause.title = s.paused ? 'Resume' : 'Pause';
  pause.setAttribute('aria-label', pause.title);
  renderBanner(s);
  renderSupportCard(s);
  renderYearCard(s);

  // keep the volume slider / colour picker under the pointer while it is dragged or typed in
  if (draggingVolume || picker2?.busy()) return;
  if (editingFocus || focusPress) {
    focusDeferred = true;
    return;
  }
  focusDeferred = false;
  const root = $('sections');
  const nodes: HTMLElement[] = [];
  for (const id of s.sections) {
    const sec = el('section', 'section');
    sec.dataset.section = id;
    sec.append(...BUILDERS[id](s));
    nodes.push(sec);
  }
  root.replaceChildren(...nodes);
  reveal = null;
}

$('den').addEventListener('click', () => act({ type: 'openDen' }));
$('web').addEventListener('click', () => act({ type: 'website' }));
// "Support Perch ☕": the support page in the browser (main opens the fixed URL)
$('support').addEventListener('click', () => act({ type: 'supportLink', link: 'page' }));
$('check-updates').addEventListener('click', () => act({ type: 'checkUpdates' }));
$('report-bug').addEventListener('click', () => act({ type: 'openDen', pane: 'report' }));
$('quit').addEventListener('click', () => act({ type: 'quit' }));
$('pause').addEventListener('click', () => state && act({ type: 'pause', on: !state.paused }));
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (picker) {
      picker = null;
      render();
    } else act({ type: 'close' });
  } else if ((e.metaKey || e.ctrlKey) && e.key === ',') {
    e.preventDefault();
    act({ type: 'openDen' });
  }
});
window.addEventListener('pointerup', () => (draggingVolume = false));
// a fresh open starts with the pickers closed
// "Change look", "Change <pet> into" and "Phrases" fold too, and the page redraws while hidden, so the next open
// shows (and measures) the short panel straight away
function resetForNextOpen(): void {
  picker = null;
  adding = false;
  colorOpen = false;
  draggingVolume = false;
  capHint = false;
  folds.reset();
  render();
}
window.addEventListener('blur', resetForNextOpen);
// a close that does not blur the page first (Esc, a second tray click) still hides it
document.addEventListener('visibilitychange', () => {
  if (document.hidden) resetForNextOpen();
});

// a sideways scroll position must never stick (the panel has no horizontal content to scroll to)
window.addEventListener('scroll', () => {
  if (window.scrollX !== 0) window.scrollTo(0, window.scrollY);
}, { passive: true });

// main sizes the window to the content
const ro = new ResizeObserver(() => api.setHeight(Math.ceil($('root').getBoundingClientRect().height)));
ro.observe($('root'));

api.onState((s) => {
  state = s;
  if (noteSent && s.notes) {
    const d = draftAfterState({ text: noteDraft, sentText: noteSent.text, countAtSend: noteSent.count }, s.notes);
    noteDraft = d.text;
    if (d.sentText === null) noteSent = null;
  }
  render();
});

// capture harness hook (scripts/capture): open an ⓘ or a picker from outside
(window as unknown as { __perchMenu?: (o: { info?: MenuSectionId[]; picker?: 'feed' | 'trick' | 'feedAll' | 'note' | null; color?: boolean; look?: boolean; into?: boolean; phrases?: boolean; more?: boolean; adding?: boolean; capHint?: boolean; title?: string }) => void }).__perchMenu = (o) => {
  if (o.info) for (const id of o.info) infoOpen.add(id);
  if (o.picker !== undefined) picker = o.picker;
  if (o.color !== undefined) colorOpen = o.color;
  if (o.look !== undefined) folds.set('look', o.look);
  if (o.into !== undefined) folds.set('into', o.into);
  if (o.phrases !== undefined) folds.set('phrases', o.phrases);
  if (o.more !== undefined) moreOpen = o.more;
  if (o.adding !== undefined) adding = o.adding;
  if (o.title !== undefined && state) state = { ...state, status: { ...state.status, title: o.title } };
  if (o.capHint) return showCapHint();
  render();
};
