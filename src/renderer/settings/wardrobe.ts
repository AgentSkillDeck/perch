/**
 * Den › Wardrobe (src/shared/wardrobe.ts): pick a pet, tap a found item to put it on or take it off (one per slot),
 * see what is still to come as silhouettes, and the honour-system supporter set.
 */
import type { SettingsSnapshot } from '../../shared/ipc.js';
import type { PetInstance } from '../../shared/settings.js';
import { getSpecies } from '../../shared/species/index.js';
import { daysUntilNextGift, defaultWardrobe, equip, FOUND_ACCESSORIES, isWearable, SUPPORTER_ACCESSORIES, SUPPORTER_THANKS, unequip, type Accessory, type WardrobeState } from '../../shared/wardrobe.js';
import { wardrobeIcon } from './wardrobe-icons.js';

const SLOT_LABEL: Record<Accessory['slot'], string> = { head: 'Head', face: 'Face', neck: 'Neck' };

export interface WardrobeDeps {
  petsAct: (type: string, payload: Record<string, unknown>) => Promise<void>;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

let selected: string | null = null;
let last: SettingsSnapshot | null = null;
let deps: WardrobeDeps | null = null;

function petLabel(p: PetInstance): string {
  return p.name || getSpecies(p.species)?.defaultName || p.species;
}

function nextGiftText(w: WardrobeState): string {
  const d = daysUntilNextGift(w);
  if (d === null) return 'Everything has been found. What a collection.';
  if (d === 0) return 'A gift is on its way. Keep an eye on your pet.';
  return d === 1 ? 'Your pet finds something new about every 3 days you spend together. Next one: tomorrow-ish.' : `Your pet finds something new about every 3 days you spend together. Next one in about ${d} days.`;
}

function tile(a: Accessory, w: WardrobeState, pet: PetInstance | undefined, locked: boolean, lockedTitle: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'wd-tile';
  const worn = !!pet && pet.wear?.[a.slot] === a.id && isWearable(w, a.id);
  b.classList.toggle('locked', locked);
  b.classList.toggle('worn', worn);
  b.setAttribute('aria-pressed', String(worn));
  b.disabled = locked || !pet;
  b.innerHTML = wardrobeIcon(a.id);
  const name = document.createElement('span');
  name.className = 'wd-name';
  name.textContent = locked ? '???' : a.name;
  const slot = document.createElement('span');
  slot.className = 'wd-slot';
  slot.textContent = worn ? `Wearing · ${SLOT_LABEL[a.slot]}` : SLOT_LABEL[a.slot];
  b.append(name, slot);
  b.title = locked ? lockedTitle : worn ? `Take off the ${a.name.toLowerCase()}` : `Put on the ${a.name.toLowerCase()}`;
  b.setAttribute('aria-label', locked ? `Not found yet (${SLOT_LABEL[a.slot]})` : `${a.name}, ${SLOT_LABEL[a.slot]}${worn ? ', wearing' : ''}`);
  b.addEventListener('click', () => {
    if (!pet || !deps) return;
    // keep only what is wearable now, then toggle this item
    const base = Object.fromEntries(Object.entries(pet.wear ?? {}).filter(([, id]) => id && isWearable(w, id)));
    const wear = worn ? unequip(base, a.slot) : equip(base, a.id);
    void deps.petsAct('pets:update', { id: pet.id, wear });
  });
  return b;
}

export function initWardrobe(d: WardrobeDeps): void {
  deps = d;
  $<HTMLInputElement>('wd-supporter').addEventListener('change', (e) => {
    const on = (e.target as HTMLInputElement).checked;
    $('wd-thanks').hidden = !on;
    void window.perchWardrobe?.setSupporter(on);
  });
  $('wd-kofi').addEventListener('click', () => void window.perchWardrobe?.openKofi());
}

export function renderWardrobe(next: SettingsSnapshot): void {
  last = next;
  const s = next.settings;
  const w = s.wardrobe ?? defaultWardrobe();
  if (!selected || !s.pets.some((p) => p.id === selected)) selected = s.pets[0]?.id ?? null;
  const pet = s.pets.find((p) => p.id === selected);

  // who is dressing
  const who = $('wd-pets');
  who.replaceChildren(
    ...s.pets.map((p) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.role = 'radio';
      b.setAttribute('aria-checked', String(p.id === selected));
      b.textContent = petLabel(p);
      b.addEventListener('click', () => {
        selected = p.id;
        if (last) renderWardrobe(last);
      });
      return b;
    }),
  );
  const procedural = next.packs.find((pk) => pk.manifest.id === pet?.species)?.manifest.type === 'procedural';
  $('wd-who-help').textContent = !pet ? '' : procedural ? `Tap an item to put it on ${petLabel(pet)}. One for the head, one for the face, one for the neck.` : 'Accessories show on the built-in 3D pets.';
  $('wd-next').textContent = nextGiftText(w);

  // found together, in gift order; not-yet-found as silhouettes
  const found = FOUND_ACCESSORIES.filter((a) => w.found.includes(a.id));
  const toCome = FOUND_ACCESSORIES.filter((a) => !w.found.includes(a.id));
  $('wd-count').textContent = `${found.length} of ${FOUND_ACCESSORIES.length} found`;
  $('wd-found').replaceChildren(...found.map((a) => tile(a, w, pet, false, '')), ...toCome.map((a) => tile(a, w, pet, true, 'Not found yet. Spend a little more time together.')));

  // supporter set (honour system)
  const box = $<HTMLInputElement>('wd-supporter');
  box.checked = w.supporter;
  $('wd-thanks').hidden = !w.supporter;
  $('wd-thanks').textContent = SUPPORTER_THANKS;
  $('wd-kofi-help').textContent = s.kidMode ? 'Opens Ko-fi in your browser. Kid-safe mode is on, so a grown-up says yes first.' : 'Opens Ko-fi in your browser. Every item here is yours either way.';
  $('wd-supporter-grid').replaceChildren(...SUPPORTER_ACCESSORIES.map((a) => tile(a, w, pet, !w.supporter, 'Tick "I\'ve supported Perch" above to unlock')));
}
