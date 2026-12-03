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

export interface SupportPane {
  onSnapshot(snap: SettingsSnapshot): void;
}

export function initSupport(api: SettingsApi): SupportPane {
  const open = (link: SupportLink) => api.act({ type: 'supportLink', link });
  $('support-kofi').addEventListener('click', () => open('kofi'));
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
    help.textContent = 'Copied. Paste it wherever you like.';
    if (copiedTimer !== null) clearTimeout(copiedTimer);
    copiedTimer = window.setTimeout(() => (help.textContent = 'Copies the Perch website link, ready to paste.'), 4000);
  });

  const prompts = $('supportPrompts') as HTMLInputElement;
  prompts.addEventListener('change', () => void api.set({ supportPrompts: prompts.checked }));

  renderSupporters($('supporters'));
  renderSupporters($('aboutSupporters'));

  return {
    onSnapshot(snap) {
      const s = snap.settings;
      prompts.checked = s.supportPrompts;
      $('support-note').textContent = 'Opens Ko-fi in your browser. Any amount, once, whenever you like.';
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
