/**
 * Den › Pets: a pet's real days (src/shared/pet-dates.ts), a quiet line under each pet's row. Its birthday and the
 * day it came home (called "Came home day", or gotcha or adoption day if the owner prefers), each with a "Not sure of
 * the year" box. A pet that has died gets an optional day to remember them, and wording that promises a quiet day.
 */
import type { PetInstance } from '../../shared/settings.js';
import { CAME_HOME_LABELS, CAME_HOME_LABEL_TEXT, daysUntil, localDay, parseDay, type CameHomeLabel, type PetDates } from '../../shared/pet-dates.js';

type Act = (dates: PetDates | null) => void;

/** Rows whose panel is open survive a re-render (every change re-renders the Pets pane). */
const open = new Set<string>();

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

/** "12 Mar" (the day itself; the year is the owner's business). */
export function shortDay(v: string | undefined): string {
  const d = parseDay(v);
  return d ? `${d.d} ${MONTHS[d.m - 1]}` : '';
}

/** "today", "tomorrow", "in 12 days". */
function soon(v: string | undefined): string {
  const d = parseDay(v);
  if (!d) return '';
  const n = daysUntil(d, localDay(Date.now()));
  return n === 0 ? 'today' : n === 1 ? 'tomorrow' : n <= 60 ? `in ${n} days` : '';
}

function summary(p: PetInstance, memorial: boolean): string {
  const d = p.dates;
  const bits: string[] = [];
  if (d?.birthday) bits.push(`🎂 ${shortDay(d.birthday)}${soon(d.birthday) && !memorial ? ` (${soon(d.birthday)})` : ''}`);
  if (d?.cameHome) bits.push(`🏡 ${shortDay(d.cameHome)}${soon(d.cameHome) && !memorial ? ` (${soon(d.cameHome)})` : ''}`);
  if (memorial && d?.remembrance) bits.push(`🕯️ ${shortDay(d.remembrance)}`);
  if (bits.length) return bits.join(' · ');
  return memorial ? 'Their days…' : '🎂 Birthday and came home day…';
}

/** One date field with its "Not sure of the year" box; `get` returns '', 'YYYY-MM-DD' or '--MM-DD'. */
function dateField(label: string | HTMLElement, value: string | undefined, id: string): { row: HTMLElement; get(): string } {
  const row = el('div', 'hh-day');
  const input = el('input');
  input.type = 'date';
  input.id = id;
  const today = localDay(Date.now());
  input.max = `${today.y}-${String(today.m).padStart(2, '0')}-${String(today.d).padStart(2, '0')}`;
  input.min = '1970-01-01';
  const day = parseDay(value);
  const unsure = el('input');
  unsure.type = 'checkbox';
  unsure.id = `${id}-unsure`;
  // a day with no known year shows in a leap year, so 29 February fits
  if (day) input.value = `${day.y ?? 2024}-${String(day.m).padStart(2, '0')}-${String(day.d).padStart(2, '0')}`;
  unsure.checked = !!day && day.y === null;
  if (unsure.checked) input.removeAttribute('max');
  const unsureLabel = el('label', 'hh-day-unsure');
  unsureLabel.append(unsure, document.createTextNode(' Not sure of the year'));
  if (typeof label === 'string') {
    const l = el('label', 'hh-day-label', label);
    l.htmlFor = id;
    row.append(l);
  } else row.append(label);
  row.append(input, unsureLabel);
  return {
    row,
    get() {
      const v = input.value;
      if (!v) return '';
      return unsure.checked ? `--${v.slice(5)}` : v;
    },
  };
}

/**
 * The line under a pet's row: a summary button that opens the day fields. `memorial` = "They're no longer with us"
 * (the fields and words change, and nothing is called a party).
 */
export function petDaysLine(p: PetInstance, name: string, act: Act): HTMLElement {
  const memorial = p.profile?.memorial === true;
  const wrap = el('div', 'hh-days-wrap');
  const toggle = el('button', 'hh-days-toggle', summary(p, memorial));
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', String(open.has(p.id)));
  toggle.title = memorial ? 'Their birthday, the day they came home and a day to remember them' : `${name}'s birthday and the day they came home`;
  const panel = el('div', 'hh-days');
  panel.hidden = !open.has(p.id);
  toggle.addEventListener('click', () => {
    if (open.has(p.id)) open.delete(p.id);
    else open.add(p.id);
    panel.hidden = !open.has(p.id);
    toggle.setAttribute('aria-expanded', String(open.has(p.id)));
  });

  const d = p.dates ?? {};
  const birthday = dateField('Birthday', d.birthday, `hh-bday-${p.id}`);
  const label = el('select', 'hh-day-kind');
  label.setAttribute('aria-label', 'What you call the day they came home');
  for (const k of CAME_HOME_LABELS) label.append(new Option(CAME_HOME_LABEL_TEXT[k], k));
  label.value = d.cameHomeLabel ?? 'came-home';
  const cameHome = dateField(label, d.cameHome, `hh-home-${p.id}`);
  const fields = [birthday, cameHome];
  let remembrance: ReturnType<typeof dateField> | null = null;
  if (memorial) {
    remembrance = dateField('A day to remember them', d.remembrance, `hh-remember-${p.id}`);
    fields.push(remembrance);
  }
  const note = el(
    'p',
    'help hh-days-note',
    memorial
      ? "Only if you'd like. On their days we'll keep things quiet: a soft glow and a gentle line. No party, no sounds."
      : `When did ${name} come home? We'll save them a slice of cake. Until you set a day, they celebrate the day they joined Perch.`,
  );
  const save = () => {
    const out: PetDates = {};
    const b = birthday.get();
    const c = cameHome.get();
    const r = remembrance?.get() ?? '';
    if (b) out.birthday = b;
    if (c) out.cameHome = c;
    if (c && label.value !== 'came-home') out.cameHomeLabel = label.value as CameHomeLabel;
    if (r) out.remembrance = r;
    act(out.birthday || out.cameHome || out.remembrance ? out : null);
  };
  for (const f of fields) for (const input of f.row.querySelectorAll('input')) input.addEventListener('change', save);
  label.addEventListener('change', save);
  const clear = el('button', 'secondary hh-days-clear', 'Clear days');
  clear.type = 'button';
  clear.hidden = !p.dates;
  clear.addEventListener('click', () => act(null));
  panel.append(...fields.map((f) => f.row), note, clear);
  wrap.append(toggle, panel);
  return wrap;
}
