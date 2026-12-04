/**
 * The Den's "Desk friends" group (Pets pane; design/desk-friends.md): save a pet card, open or drop one, and the
 * visitor on the desk now. Main does the work (src/main/friends.ts); this only sends the clicks and shows the line
 * that comes back.
 */
import type { FriendResult, SettingsApi, SettingsSnapshot } from '../../shared/ipc.js';
import { CARD_EXT, CARD_MAX_BYTES, CARD_ERROR_COPY } from '../../shared/friends/card.js';
import { getSpecies } from '../../shared/species/index.js';

const DEFAULT_HELP = 'Or drop a .perchpet file here; visitors stay a few minutes.';

const el = <T extends HTMLElement>(id: string): T | null => document.getElementById(id) as T | null;

function say(id: string, r: FriendResult | null, fallback: string): void {
  const help = el(id);
  if (!help || !r || 'cancelled' in r) return;
  help.textContent = r.message || fallback;
  help.classList.toggle('friends-error', !r.ok);
}

export function initFriends(api: SettingsApi): void {
  const save = el<HTMLButtonElement>('card-save');
  const open = el<HTMLButtonElement>('card-open');
  const bye = el<HTMLButtonElement>('visitor-bye');
  if (!save || !open || !bye) return;
  save.addEventListener('click', async () => {
    save.disabled = true;
    const pet = el<HTMLSelectElement>('card-pet')?.value ?? '';
    const bio = el<HTMLInputElement>('card-bio')?.value ?? '';
    const photo = el<HTMLInputElement>('card-photo');
    const includePhoto = !!photo && !el('card-photo-row')?.hidden && photo.checked;
    say('card-save-help', await api.exportCard(pet, bio, includePhoto), '');
    save.disabled = false;
  });
  const link = el<HTMLButtonElement>('card-link');
  link?.addEventListener('click', async () => {
    link.disabled = true;
    const pet = el<HTMLSelectElement>('card-pet')?.value ?? '';
    const bio = el<HTMLInputElement>('card-bio')?.value ?? '';
    say('card-link-help', await api.copyCardLink(pet, bio), '');
    link.disabled = false;
  });
  open.addEventListener('click', async () => {
    say('card-help', await api.openCard(), DEFAULT_HELP);
  });
  bye.addEventListener('click', () => void api.sendVisitorHome());

  // drop a card anywhere on the Den
  const isCard = (e: DragEvent) => [...(e.dataTransfer?.items ?? [])].some((i) => i.kind === 'file');
  window.addEventListener('dragover', (e) => {
    if (!isCard(e)) return;
    e.preventDefault();
    document.body.classList.add('friends-drop');
  });
  window.addEventListener('dragleave', (e) => {
    if (e.relatedTarget === null) document.body.classList.remove('friends-drop');
  });
  window.addEventListener('drop', async (e) => {
    document.body.classList.remove('friends-drop');
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    e.preventDefault();
    if (!file.name.toLowerCase().endsWith(`.${CARD_EXT}`)) {
      say('card-help', { ok: false, message: 'That is not a pet card. Pet cards end in .perchpet.' }, DEFAULT_HELP);
      return;
    }
    if (file.size > CARD_MAX_BYTES) {
      say('card-help', { ok: false, message: CARD_ERROR_COPY['too-big'] }, DEFAULT_HELP);
      return;
    }
    say('card-help', await api.importCardText(await file.text()), DEFAULT_HELP);
  });
}

export function renderFriends(next: SettingsSnapshot): void {
  const s = next.settings;
  const sel = el<HTMLSelectElement>('card-pet');
  if (sel) {
    const want = s.pets.map((p) => `${p.id}:${p.name}:${p.species}`).join('|');
    if (sel.dataset.pets !== want) {
      const cur = sel.value;
      sel.replaceChildren(...s.pets.map((p) => new Option(p.name || getSpecies(p.species)?.defaultName || p.species, p.id)));
      if (s.pets.some((p) => p.id === cur)) sel.value = cur;
      sel.dataset.pets = want;
    }
    sel.hidden = s.pets.length < 2;
  }
  const v = next.visitor ?? null;
  const row = el('visitor-row');
  if (!row) return;
  row.hidden = !v;
  if (!v) return;
  const kind = getSpecies(v.species)?.name ?? v.species;
  el('visitor-label')!.textContent = v.leaving ? `${v.name} is heading home` : `Visiting now: ${v.name}`;
  el('visitor-help')!.textContent = `${v.bio ? `“${v.bio}” · ` : ''}A ${kind.toLowerCase()} from a pet card. Nothing about them is saved.`;
  el<HTMLButtonElement>('visitor-bye')!.disabled = v.leaving;
}
