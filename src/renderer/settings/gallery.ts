/**
 * Den › Gallery (window.perchGallery → src/main/pet-gallery-ipc.ts) and the Pet pane's "Import Shimeji…" button.
 * Nothing is fetched until "Browse pets" is clicked; main does every network call, the grown-up check and the
 * install. Previews arrive as data: URLs (the Den's CSP allows no remote images).
 */
import type { SettingsApi } from '../../shared/ipc.js';
import type { GalleryApi, GalleryPackView, GalleryStatus } from '../../shared/pet-gallery.js';

export function initGallery(api: SettingsApi, gallery: GalleryApi | undefined): void {
  const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  const browse = $<HTMLButtonElement>('galleryBrowse');
  const status = $('galleryStatus');
  const cards = $('galleryCards');
  const kidNote = $('galleryKidNote');
  const shimeji = $<HTMLButtonElement>('import-shimeji');
  if (!gallery) {
    browse.disabled = true;
    shimeji.disabled = true;
    return;
  }
  const previews = new Map<string, string | null>();
  let kidMode = true;
  let last: GalleryStatus = { state: 'idle' };

  const say = (title: string, line: string, link = false): void => {
    status.hidden = false;
    status.replaceChildren();
    const t = document.createElement('p');
    t.className = 'gallery-title';
    t.textContent = title;
    const l = document.createElement('p');
    l.textContent = line;
    status.append(t, l);
    if (link) {
      const b = document.createElement('button');
      b.className = 'secondary small';
      b.textContent = 'How to share a pet';
      b.addEventListener('click', () => void gallery.openRepo());
      status.append(b);
    }
  };

  const card = (p: GalleryPackView): HTMLElement => {
    const el = document.createElement('div');
    el.className = 'card gallery-card';
    el.dataset.id = p.id;
    const thumb = document.createElement('div');
    thumb.className = 'thumb';
    const img = document.createElement('img');
    img.alt = '';
    img.hidden = true;
    thumb.append(img);
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = p.name;
    name.title = p.name;
    const by = document.createElement(p.hasAuthorUrl ? 'a' : 'div');
    by.className = 'species';
    by.textContent = `by ${p.author}`;
    if (p.hasAuthorUrl) {
      (by as HTMLAnchorElement).href = '#';
      by.addEventListener('click', (e) => {
        e.preventDefault();
        void gallery.openAuthor(p.id);
      });
    }
    const meta = document.createElement('div');
    meta.className = 'species';
    meta.textContent = `${p.type === 'gltf' ? '3D' : '2D'} · ${p.licence} · ${p.sizeLabel}`;
    el.append(thumb, name, by, meta);
    if (p.description) {
      const d = document.createElement('div');
      d.className = 'gallery-desc';
      d.textContent = p.description;
      el.append(d);
    }
    const btn = document.createElement('button');
    btn.className = p.installed ? 'secondary small' : 'small';
    btn.textContent = p.installed ? 'Reinstall' : 'Install';
    btn.addEventListener('click', () => {
      btn.disabled = true;
      btn.textContent = 'Installing…';
      void gallery.install(p.id).then((r) => {
        btn.disabled = false;
        if (r.ok) {
          btn.className = 'secondary small';
          btn.textContent = 'Installed';
          el.title = '';
        } else {
          btn.textContent = p.installed ? 'Reinstall' : 'Install';
          if (r.error) {
            el.title = r.error;
            say('That pet was not installed', r.error);
          }
        }
      });
    });
    el.append(btn);
    // previews load one by one in main; cached for the window's life
    const show = (url: string | null) => {
      if (!url) return;
      img.src = url;
      img.hidden = false;
    };
    if (previews.has(p.id)) show(previews.get(p.id) ?? null);
    else
      void gallery.preview(p.id).then((url) => {
        previews.set(p.id, url);
        show(url);
      });
    return el;
  };

  const render = (s: GalleryStatus | null): void => {
    if (!s) return;
    last = s;
    status.hidden = true;
    browse.disabled = s.state === 'loading';
    browse.textContent = s.state === 'idle' ? 'Browse pets' : s.state === 'ready' ? 'Refresh' : 'Try again';
    kidNote.hidden = !kidMode;
    kidNote.textContent = 'Kid-safe mode is on: a grown-up confirms before browsing or installing, and only pets marked kid-safe are shown.';
    if (s.state !== 'ready') cards.replaceChildren();
    switch (s.state) {
      case 'idle':
        return;
      case 'loading':
        say('Fetching the gallery…', 'One small file from GitHub.');
        return;
      case 'coming-soon':
        say('Gallery coming soon', 'The community gallery is not open yet. You can still import pets from a file, or be the first to share one.', true);
        return;
      case 'error':
        say('The gallery could not be loaded', s.message);
        return;
      case 'ready': {
        if (kidMode && s.hiddenForKids > 0) {
          kidNote.textContent += ` ${s.hiddenForKids} ${s.hiddenForKids === 1 ? 'pet is' : 'pets are'} hidden.`;
        }
        if (!s.packs.length) {
          say('No pets yet', kidMode && s.hiddenForKids ? 'No kid-safe pets yet. Check back soon.' : 'Nobody has shared a pet yet. Yours could be the first.', true);
        }
        cards.replaceChildren(...s.packs.map(card));
      }
    }
  };

  browse.addEventListener('click', () => {
    browse.disabled = true;
    render({ state: 'loading' });
    void gallery.browse().then((s) => render(s ?? last));
  });
  $('galleryRepo').addEventListener('click', () => void gallery.openRepo());
  shimeji.addEventListener('click', () => void gallery.importShimeji());

  void api.get().then((snap) => {
    kidMode = snap?.settings.kidMode ?? true;
    void gallery.view().then(render);
  });
  // installs and kid-mode changes: re-read the (cached) list, never refetch
  api.onChanged((snap) => {
    kidMode = snap.settings.kidMode;
    if (last.state === 'ready' || last.state === 'idle') void gallery.view().then(render);
  });
}
