/**
 * Den › Wardrobe (src/shared/wardrobe.ts, src/shared/album.ts): pick a pet, tap a found item to put it on or take it
 * off (one per slot). The album shows every slot page by page (Everyday, Festive season, Halloween): finds in colour,
 * the rest as soft silhouettes with a hint. Then the honour-system supporter set.
 */
import type { SettingsSnapshot } from '../../shared/ipc.js';
import type { PetInstance } from '../../shared/settings.js';
import { getSpecies } from '../../shared/species/index.js';
import { defaultWardrobe, equip, FOUND_ACCESSORIES, isWearable, RARITY_LABELS, rarityOf, SUPPORTER_ACCESSORIES, SUPPORTER_THANKS, unequip, type Accessory, type WardrobeState } from '../../shared/wardrobe.js';
import { albumPages, nextGiftText, pityText } from '../../shared/album.js';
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
  // an imported or gallery pet has no species entry: its pet.json name ("Comet"), not its id
  return p.name || getSpecies(p.species)?.defaultName || last?.packs.find((pk) => pk.manifest.id === p.species)?.manifest.name || p.species;
}

const RARITY_MARK: Record<string, string> = { rare: '★', veryRare: '★★' };

function tile(a: Accessory, w: WardrobeState, pet: PetInstance | undefined, locked: boolean, lockedTitle: string, hint = ''): HTMLButtonElement {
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
  slot.textContent = locked && hint ? hint : worn ? `Wearing · ${SLOT_LABEL[a.slot]}` : SLOT_LABEL[a.slot];
  b.append(name, slot);
  const mark = a.set === 'found' ? RARITY_MARK[rarityOf(a)] : undefined;
  if (mark) {
    const r = document.createElement('span');
    r.className = 'wd-rarity';
    r.textContent = mark;
    r.setAttribute('aria-hidden', 'true');
    b.append(r);
  }
  b.title = locked ? lockedTitle : worn ? `Take off the ${a.name.toLowerCase()}` : `Put on the ${a.name.toLowerCase()}`;
  const rare = a.set === 'found' && rarityOf(a) !== 'common' ? `, ${RARITY_LABELS[rarityOf(a)].toLowerCase()}` : '';
  b.setAttribute('aria-label', locked ? `Not found yet (${SLOT_LABEL[a.slot]}${hint ? `, ${hint.toLowerCase()}` : ''})` : `${a.name}, ${SLOT_LABEL[a.slot]}${rare}${worn ? ', wearing' : ''}`);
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
  const type = next.packs.find((pk) => pk.manifest.id === pet?.species)?.manifest.type;
  $('wd-who-help').textContent = !pet
    ? ''
    : type === 'procedural'
      ? `Tap an item to put it on ${petLabel(pet)}.`
      : type === 'gltf'
        ? `Tap an item to put it on ${petLabel(pet)}. It shows if its maker gave it a spot for one.`
        : 'Accessories show on 3D pets only.';
  $('wd-next').textContent = nextGiftText(w);

  // the album: a page per season; finds in the order they came, then the rest as silhouettes with a hint
  const found = FOUND_ACCESSORIES.filter((a) => w.found.includes(a.id));
  $('wd-count').textContent = `${found.length} of ${FOUND_ACCESSORIES.length} found`;
  $('wd-pity').textContent = pityText(w);
  $('wd-pity').hidden = !$('wd-pity').textContent;
  $('wd-album').replaceChildren(
    ...albumPages(w, { seasonalEvents: s.seasonalEvents }).flatMap((page) => {
      const head = document.createElement('div');
      head.className = 'wd-page-head';
      const title = document.createElement('span');
      title.textContent = page.label;
      const count = document.createElement('span');
      count.className = 'muted';
      count.textContent = `${page.found} of ${page.slots.length}`;
      head.append(title, count);
      const grid = document.createElement('div');
      grid.className = 'wd-grid';
      grid.dataset.page = page.page;
      grid.append(...page.slots.map((sl) => tile(sl.item, w, pet, !sl.found, `Not found yet. ${sl.hint}.`, sl.hint)));
      return [head, grid];
    }),
  );

  // supporter set (honour system)
  const box = $<HTMLInputElement>('wd-supporter');
  box.checked = w.supporter;
  $('wd-thanks').hidden = !w.supporter;
  $('wd-thanks').textContent = SUPPORTER_THANKS;
  $('wd-kofi-help').textContent = 'Opens Ko-fi; every item is yours either way.';
  $('wd-supporter-grid').replaceChildren(...SUPPORTER_ACCESSORIES.map((a) => tile(a, w, pet, !w.supporter, 'Tick "I\'ve supported Perch" above to unlock')));
}
