/**
 * The menu-bar popover page. Renders only what main pushes (MenuState); no timers, no polling. Every control sends
 * one allow-listed action (src/shared/popover.ts) and main pushes the result back.
 */
import { MENU_SECTIONS, type MenuSectionId } from '../../shared/menu-sections.js';
import type { MenuAction, MenuState } from '../../shared/popover.js';
import type { CustomColor } from '../../shared/pet-palette.js';
import { createColorPicker, customLabel, type ColorPicker } from '../shared/color-picker.js';

const api = window.perchMenu;
const $ = (id: string) => document.getElementById(id)!;

let state: MenuState | null = null;
const infoOpen = new Set<MenuSectionId>();
let picker: 'feed' | 'trick' | 'feedAll' | null = null;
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

function playSection(s: MenuState): HTMLElement[] {
  const tiles = el('div', 'tiles');
  const tile = (em: string, label: string, title: string, onClick: () => void, more?: 'feed' | 'trick') => {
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
          render();
          return;
        }
        onClick();
      });
    } else b.addEventListener('click', onClick);
    tiles.append(b);
  };
  tile('🎤', 'Talk', `Talk to ${s.name}`, () => act({ type: 'talk' }));
  tile(s.play.favourite.emoji || '🍖', 'Feed', `Choose a food for ${s.name}`, () => act({ type: 'feed' }), 'feed');
  tile('✨', 'Trick', 'A random trick (▾ to choose)', () => act({ type: 'trick' }), 'trick');
  tile('🫧', 'Breathe', 'Breathe along for a minute', () => act({ type: 'breathe' }));
  tile('🎉', 'Party', 'Party!', () => act({ type: 'party' }));
  tile('📍', 'Here', 'Bring the pet to this screen', () => act({ type: 'bringHere' }));
  tile('📸', 'Photo', `A photo of just ${s.name}, saved to Pictures › Perch (${s.platform === 'darwin' ? '⌃⌥P' : 'Ctrl+Alt+P'})`, () => act({ type: 'snap' }));
  tile('🎬', 'Clip', `A 4-second clip of ${s.name} as a GIF, saved to Pictures › Perch`, () => act({ type: 'clip' }));
  const g = s.games;
  if (g?.together) tile('🤝', 'Together', 'Play together', () => act({ type: 'playTogether' }));
  // like Feed, a plain click never drops food: it opens a one-choice list (each pet's favourite) to confirm
  if (g?.feedAll)
    tile('🍽️', 'Feed all', 'A favourite for everyone', () => {
      picker = picker === 'feedAll' ? null : 'feedAll';
      render();
    });
  if (g?.fetch) tile('🎾', 'Fetch', `Throw a toy for ${s.name}: drag it and let go`, () => act({ type: 'game', game: 'fetch' }));
  if (g?.hide) tile('🙈', 'Hide', `Hide and seek: ${s.name} hides, tap to find`, () => act({ type: 'game', game: 'hide' }));
  if (g?.laser) tile('🔴', 'Laser', 'Laser dot for the cat: move the pointer, hold still to make it pounce', () => act({ type: 'game', game: 'laser' }));
  if (g?.tug) tile('🪢', 'Tug', 'Tug of war: press and hold the toy by the dog', () => act({ type: 'game', game: 'tug' }));
  const out = [...heading('play'), tiles];
  // the picker opens right under the row of the tile that opened it (not below every tile, where it went unnoticed)
  const place = (p: HTMLElement, opener: string, title: string) => {
    p.prepend(el('div', 'picker-title', title));
    const all = [...tiles.children];
    const i = all.findIndex((t) => (t as HTMLElement).dataset.tile === opener);
    const end = i < 0 ? all.length - 1 : Math.min(all.length - 1, Math.floor(i / 6) * 6 + 5);
    all[end].after(p);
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
  }
  return out;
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
    const img = el('img');
    img.src = p.portraitUrl;
    img.alt = '';
    b.append(img, el('span', 'hname', p.name));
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
  add.disabled = !h.canAdd;
  add.title = h.addTip;
  add.setAttribute('aria-label', h.addTip);
  add.setAttribute('aria-pressed', String(adding));
  add.addEventListener('click', () => {
    adding = !adding;
    render();
  });
  // a disabled button shows no tooltip on hover in Chromium: wrap it so the reason still reads
  const wrap = el('span', 'add-wrap');
  wrap.title = h.addTip;
  wrap.append(add);
  row.append(wrap);
  return row;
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
    } else b.append(el('span', 'mono', p.name.slice(0, 2)));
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
  // two rows of pet faces read as one list: say what the second row does
  out.push(el('div', 'sublabel', adding ? 'Pick a pet to add' : `Change ${s.name} into`));
  out.push(av);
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
    const name = s.custom ? customLabel(s.custom) : (s.colors.find((c) => c.current)?.name ?? '');
    dots.append(el('span', 'dot-name', name));
    out.push(dots);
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
      out.push(picker2.el);
    }
  }
  return out;
}

function soundSection(s: MenuState): HTMLElement[] {
  const snd = s.sound;
  const quietOn = snd.quietUntil !== null;
  const status = el('span', `link-btn${quietOn ? ' on' : ''}`, snd.quietLabel);
  const out = [...heading('sound', status)];
  // Sounds: switch row with the volume slider inline under the title
  const row = switchRow(snd.on ? '🔊' : '🔇', 'Sounds', '', snd.on, (v) => act({ type: 'sounds', on: v }));
  const vol = el('div', 'volume');
  const range = el('input');
  range.type = 'range';
  range.min = '0';
  range.max = '100';
  range.step = '5';
  range.value = String(Math.round(snd.volume * 100));
  range.disabled = !snd.on;
  range.setAttribute('aria-label', 'Volume');
  const outp = el('output', '', `${Math.round(snd.volume * 100)}%`);
  range.addEventListener('pointerdown', () => (draggingVolume = true));
  range.addEventListener('pointerup', () => (draggingVolume = false));
  range.addEventListener('input', () => {
    outp.textContent = `${range.value}%`;
    act({ type: 'volume', value: Number(range.value) / 100 });
  });
  range.addEventListener('click', (e) => e.preventDefault()); // inside the <label>: never toggles the switch
  vol.append(range, outp);
  row.querySelector('.txt')!.append(vol);
  out.push(row);
  out.push(switchRow('🙈', 'Shy in meetings', snd.shyAvailable ? 'Hides while the camera is on' : 'Needs mic and camera alerts', snd.shy, (v) => act({ type: 'shy', on: v }), !snd.shyAvailable));
  const chips = el('div', 'chips');
  chips.setAttribute('role', 'group');
  chips.setAttribute('aria-label', 'Quiet');
  chips.append(
    el('span', 'chips-label', '🤫 Quiet'),
    chip('30m', false, () => act({ type: 'quiet', choice: '30m' }), 'Quiet for 30 minutes'),
    chip('1h', false, () => act({ type: 'quiet', choice: '1h' }), 'Quiet for an hour'),
    chip('Tomorrow', false, () => act({ type: 'quiet', choice: 'tomorrow' }), 'Quiet until 08:00 tomorrow'),
    chip('Off', !quietOn, () => act({ type: 'quiet', choice: 'off' }), 'Not quiet'),
  );
  out.push(chips);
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
    row.append(b, el('span', 'name', r.agent), el('span', 'where', r.where ? `· ${r.where}` : ''), el('span', `state ${r.state}`, r.state));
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

const BUILDERS: Record<MenuSectionId, (s: MenuState) => HTMLElement[]> = {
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
  $('den-key').textContent = s.platform === 'darwin' ? '⌘,' : 'Ctrl+,';
  const pause = $('pause');
  pause.textContent = s.paused ? '▶︎' : '⏸';
  pause.title = s.paused ? 'Resume' : 'Pause';
  pause.setAttribute('aria-label', pause.title);
  renderBanner(s);
  renderSupportCard(s);
  renderYearCard(s);

  // keep the volume slider / colour picker under the pointer while it is dragged or typed in
  if (draggingVolume || picker2?.busy()) return;
  const root = $('sections');
  const nodes: HTMLElement[] = [];
  for (const id of s.sections) {
    const sec = el('section', 'section');
    sec.dataset.section = id;
    sec.append(...BUILDERS[id](s));
    nodes.push(sec, el('div', 'divider'));
  }
  if (!s.sections.length) nodes.push(el('div', 'divider'));
  root.replaceChildren(...nodes);
}

$('den').addEventListener('click', () => act({ type: 'openDen' }));
$('web').addEventListener('click', () => act({ type: 'website' }));
$('support').addEventListener('click', () => act({ type: 'openDen', pane: 'support' }));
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
window.addEventListener('blur', () => {
  picker = null;
  adding = false;
  colorOpen = false;
  draggingVolume = false;
});

// main sizes the window to the content
const ro = new ResizeObserver(() => api.setHeight(Math.ceil($('root').getBoundingClientRect().height)));
ro.observe($('root'));

api.onState((s) => {
  state = s;
  render();
});

// capture harness hook (scripts/capture): open an ⓘ or a picker from outside
(window as unknown as { __perchMenu?: (o: { info?: MenuSectionId[]; picker?: 'feed' | 'trick' | null; color?: boolean }) => void }).__perchMenu = (o) => {
  if (o.info) for (const id of o.info) infoOpen.add(id);
  if (o.picker !== undefined) picker = o.picker;
  if (o.color !== undefined) colorOpen = o.color;
  render();
};
