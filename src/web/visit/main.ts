/**
 * The web visit page (agentskilldeck.github.io/perch/visit/): a pet card from a link, shown to anyone, as an
 * invitation to get Perch. Built by `npm run build:visit` into out/visit and copied to the website.
 *
 * The card is read from the URL fragment only (#card=…), which browsers never send to a server, and checked by the
 * same codec and parseCard the app uses (src/shared/friends/card-link.ts), in kid-safe mode because anyone may open
 * it. Text goes in with textContent only. The photo is never shown (a link never carries one) and the live pet is
 * drawn by Perch's own rigs, lazy-loaded after the words are up (scene.ts).
 *
 * The page's markup lives on the website; this script fills the elements marked data-visit="…".
 */
import { decodeCardLink, LINK_ERROR_COPY } from '../../shared/friends/card-link.js';
import { cardFileName, serializeCard, type PetCard } from '../../shared/friends/card.js';
import { getSpecies } from '../../shared/species/index.js';
import type { MountedPet } from './scene.js';

const $ = <T extends HTMLElement = HTMLElement>(k: string): T | null => document.querySelector<T>(`[data-visit="${k}"]`);

function speciesWord(card: PetCard): string {
  return (getSpecies(card.species)?.name ?? card.species).toLowerCase();
}

export function petName(card: PetCard): string {
  return card.name || getSpecies(card.species)?.defaultName || 'A pet';
}

function hasWebGL(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

let mounted: MountedPet | null = null;
let blobUrl = '';

function showCard(card: PetCard): void {
  const name = petName(card);
  document.body.dataset.state = 'card';
  document.title = `${name} wants to visit your desk! · Perch`;
  const title = $('title');
  if (title) title.textContent = `${name} wants to visit your desk!`;
  const bio = $('bio');
  if (bio) {
    bio.textContent = card.bio ? `“${card.bio}”` : `A ${speciesWord(card)} from a friend's Perch.`;
    bio.hidden = false;
  }
  const poster = $<HTMLImageElement>('poster');
  if (poster) {
    poster.src = `../img/pet-${card.species}.webp`;
    poster.alt = `${name}, a ${speciesWord(card)}`;
    poster.hidden = false;
  }
  const err = $('error');
  if (err) err.hidden = true;

  // "Open the card": the same .perchpet file the app saves (no portrait, no photo); Perch opens it with a double-click
  const open = $<HTMLAnchorElement>('open');
  if (open) {
    if (blobUrl) URL.revokeObjectURL(blobUrl);
    blobUrl = URL.createObjectURL(new Blob([serializeCard(card)], { type: 'application/octet-stream' }));
    open.href = blobUrl;
    open.download = cardFileName(card);
    open.hidden = false;
  }
  const openHelp = $('open-help');
  if (openHelp) openHelp.hidden = false;

  mounted?.dispose();
  mounted = null;
  const stage = $('stage');
  if (!stage || !hasWebGL()) return;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  void import('./scene.js')
    .then(({ mountPet }) => {
      mounted = mountPet(stage, card, reduce);
      stage.dataset.live = '1';
      stage.onclick = () => mounted?.cheer();
    })
    .catch(() => undefined); // the picture stays; the invitation still works
}

function showError(reason: keyof typeof LINK_ERROR_COPY): void {
  mounted?.dispose();
  mounted = null;
  document.body.dataset.state = 'bad';
  const title = $('title');
  if (title) title.textContent = reason === 'no-card' ? 'Meet Perch, a pet for your desk' : 'This pet card did not come through';
  const err = $('error');
  if (err) {
    err.textContent = LINK_ERROR_COPY[reason];
    err.hidden = false;
  }
  for (const k of ['bio', 'open', 'open-help']) {
    const e = $(k);
    if (e) e.hidden = true;
  }
  const poster = $<HTMLImageElement>('poster');
  if (poster) {
    poster.src = '../img/pet-cat.webp';
    poster.alt = 'A Perch cat';
    poster.hidden = false;
  }
  const stage = $('stage');
  if (stage) delete stage.dataset.live;
}

function render(): void {
  const r = decodeCardLink(location.hash, { kidMode: true });
  if (r.ok) showCard(r.card);
  else showError(r.reason);
}

addEventListener('hashchange', render);
render();
