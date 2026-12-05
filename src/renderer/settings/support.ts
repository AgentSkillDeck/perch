/**
 * The Den's Support Perch pane, the Supporters credits (Support and About) and the milestone thank-you card on Home.
 * Links are named by id only; main holds the URLs (src/main/support.ts).
 */
import type { SettingsApi, SettingsSnapshot } from '../../shared/ipc.js';
import { GITHUB_SPONSORS_ENABLED, type SupportCardView, type SupportLink } from '../../shared/support.js';
import { SUPPORTERS_EMPTY, parseSupporters } from '../../shared/supporters.js';
import supportersFile from '../../../resources/supporters.json';

const $ = (id: string) => document.getElementById(id)!;

/** Names from the bundled resources/supporters.json, cleaned. */
export const SUPPORTERS: readonly string[] = parseSupporters(supportersFile);

function renderSupporters(box: HTMLElement): void {
  if (!SUPPORTERS.length) {
    const r = document.createElement('div');
    r.className = 'row';
    r.dataset.k = 'supporters credits thanks names pet parents';
    r.innerHTML = '<div class="text"><span class="help"></span></div>';
    r.querySelector('.help')!.textContent = `${SUPPORTERS_EMPTY} 🐾`;
    box.replaceChildren(r);
    return;
  }
  const list = document.createElement('div');
  list.className = 'row row-stack';
  list.dataset.k = 'supporters credits thanks names pet parents';
  const names = document.createElement('ul');
  names.className = 'supporter-names';
  for (const n of SUPPORTERS) {
    const li = document.createElement('li');
    li.textContent = n; // plain text only
    names.append(li);
  }
  list.append(names);
  box.replaceChildren(list);
}

function burst(from: HTMLElement): void {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const hero = from.closest<HTMLElement>('.kofi-hero');
  if (!hero) return;
  const h = hero.getBoundingClientRect();
  const b = from.getBoundingClientRect();
  for (let i = 0; i < 8; i++) {
    const s = document.createElement('span');
    s.className = 'kofi-burst';
    s.textContent = '♥';
    const a = (i / 8) * Math.PI * 2;
    s.style.left = `${b.left - h.left + b.width / 2 - 6}px`;
    s.style.top = `${b.top - h.top + b.height / 2 - 8}px`;
    s.style.setProperty('--dx', `${Math.cos(a) * 60}px`);
    s.style.setProperty('--dy', `${Math.sin(a) * 40 - 20}px`);
    hero.append(s);
    window.setTimeout(() => s.remove(), 1000);
  }
}

export interface SupportPane {
  onSnapshot(snap: SettingsSnapshot): void;
}

/** The hero's pet carousel: one portrait at a time, a new pet every few seconds with a hop, spin, wiggle or flip. */
const TRICKS = ['trick-hop', 'trick-spin', 'trick-wiggle', 'trick-flip'] as const;
function petCarousel(img: HTMLImageElement): { set(urls: string[]): void } {
  let urls: string[] = [];
  let i = 0;
  let timer: number | null = null;
  const show = () => {
    if (!urls.length) return;
    img.classList.remove(...TRICKS, 'swap');
    void img.offsetWidth; // restart the animation
    img.src = urls[i % urls.length];
    img.classList.add('swap', TRICKS[i % TRICKS.length]);
  };
  const step = () => {
    // only while the Support pane is on screen
    if (img.offsetParent !== null && !document.hidden && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      i = (i + 1) % Math.max(1, urls.length);
      show();
    }
  };
  return {
    set(next) {
      if (next.join('|') === urls.join('|')) return;
      urls = next;
      i = 0;
      img.hidden = !urls.length;
      show();
      if (timer === null) timer = window.setInterval(step, 3200);
    },
  };
}

export function initSupport(api: SettingsApi): SupportPane {
  const carousel = petCarousel($('support-pet') as HTMLImageElement);
  const open = (link: SupportLink) => api.act({ type: 'supportLink', link });
  // a small burst of hearts from the button, then Ko-fi opens
  $('support-kofi').addEventListener('click', (e) => {
    burst(e.currentTarget as HTMLElement);
    open('kofi');
  });
  $('support-star').addEventListener('click', () => open('star'));
  // the Report button opens Den › Report a bug (the report with the user's description), not a bare GitHub page
  $('support-issues').addEventListener('click', () => (window as unknown as { __perchShowPane?: (id: string) => void }).__perchShowPane?.('report'));
  const sponsors = $('support-sponsors');
  sponsors.hidden = !GITHUB_SPONSORS_ENABLED;
  sponsors.addEventListener('click', () => open('sponsors'));

  let copiedTimer: number | null = null;
  $('support-share').addEventListener('click', () => {
    api.act({ type: 'supportCopy' });
    const help = $('support-share-help');
    help.textContent = 'Copied!';
    if (copiedTimer !== null) clearTimeout(copiedTimer);
    copiedTimer = window.setTimeout(() => (help.textContent = 'Share'), 2500);
  });

  const prompts = $('supportPrompts') as HTMLInputElement;
  prompts.addEventListener('change', () => void api.set({ supportPrompts: prompts.checked }));
  const hints = $('supportHints') as HTMLInputElement;
  hints.addEventListener('change', () => void api.set({ supportHints: hints.checked }));
  // Den › About: "Support Perch ☕" opens the support page in the browser
  $('about-support').addEventListener('click', () => open('page'));

  renderSupporters($('supporters'));
  renderSupporters($('aboutSupporters'));

  return {
    onSnapshot(snap) {
      const s = snap.settings;
      prompts.checked = s.supportPrompts;
      hints.checked = s.supportHints;
      // the hero: your pet first, then the others take turns, each with a little trick
      const withPortrait = snap.packs.filter((p) => p.portraitUrl);
      const mine = withPortrait.find((p) => p.manifest.id === s.petId);
      carousel.set([...(mine ? [mine] : []), ...withPortrait.filter((p) => p !== mine)].map((p) => p.portraitUrl));
    },
  };
}

/** The milestone card on the Den's Home pane (the popover draws its own). Hidden when there is none. */
export function renderSupportCard(box: HTMLElement, view: SupportCardView | undefined, api: SettingsApi, after: () => void): void {
  const key = view ? `${view.milestone}|${view.title}` : '';
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  if (!view) {
    box.hidden = true;
    box.replaceChildren();
    return;
  }
  const title = document.createElement('div');
  title.className = 'support-card-title';
  title.textContent = view.title;
  const body = document.createElement('div');
  body.className = 'support-card-body';
  body.textContent = view.body;
  const thanks = document.createElement('button');
  thanks.type = 'button';
  thanks.className = 'small';
  thanks.textContent = '♥ Say thanks';
  thanks.addEventListener('click', () => {
    api.act({ type: 'supportCard', answer: 'thanks' });
    after();
  });
  const later = document.createElement('button');
  later.type = 'button';
  later.className = 'secondary small';
  later.textContent = 'Not now';
  later.title = 'No more cards like this';
  later.addEventListener('click', () => {
    api.act({ type: 'supportCard', answer: 'notnow' });
    after();
  });
  const buttons = document.createElement('div');
  buttons.className = 'actions';
  buttons.append(later, thanks);
  const text = document.createElement('div');
  text.className = 'text';
  text.append(title, body);
  box.replaceChildren(text, buttons);
  box.hidden = false;
}
