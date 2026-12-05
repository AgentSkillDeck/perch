/**
 * Den › Gallery (window.perchGallery → src/main/pet-gallery-ipc.ts) and the Pet pane's "Import Shimeji…" button.
 * Nothing is fetched until "Browse pets" is clicked; main does every network call, the kid-safe filter and the
 * install. Previews arrive as data: URLs (the Den's CSP allows no remote images).
 */
import type { SettingsApi } from '../../shared/ipc.js';
import { galleryCardAction, galleryInstalledNote, type CodexImportReply, type GalleryApi, type GalleryPackView, type GalleryStatus } from '../../shared/pet-gallery.js';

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
    $<HTMLButtonElement>('codexFile').disabled = true;
    return;
  }
  const previews = new Map<string, string | null>();
  let kidMode = true;
  let petId = '';
  let last: GalleryStatus = { state: 'idle' };
  // the "<name> is on your desk now" note: kept across the re-render that the install itself triggers
  let note: { title: string; line: string } | null = null;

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
    const action = galleryCardAction(p.installed, p.id === petId);
    const btn = document.createElement('button');
    btn.className = action.kind === 'current' ? 'secondary small on-desk' : 'small';
    btn.textContent = action.label;
    btn.disabled = action.kind === 'current';
    const install = (b: HTMLButtonElement, label: string): void => {
      b.disabled = true;
      b.textContent = 'Installing…';
      note = null;
      void gallery.install(p.id).then((r) => {
        if (r.ok) {
          b.textContent = 'Installed';
          el.title = '';
          note = galleryInstalledNote(r.name || p.name);
          showNote();
          return; // main puts the pet out and pushes settings:changed, which redraws this card
        }
        b.disabled = false;
        b.textContent = label;
        if (r.error) {
          el.title = r.error;
          say('That pet was not installed', r.error);
        }
      });
    };
    btn.addEventListener('click', () => {
      if (action.kind === 'install') install(btn, action.label);
      else if (action.kind === 'use') {
        note = null;
        void api.set({ petId: p.id });
      }
    });
    const actions = document.createElement('div');
    actions.className = 'gallery-actions';
    actions.append(btn);
    if (p.installed) {
      const again = document.createElement('button');
      again.className = 'secondary small';
      again.textContent = 'Reinstall';
      again.addEventListener('click', () => install(again, 'Reinstall'));
      actions.append(again);
    }
    el.append(actions);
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

  const showNote = (): void => {
    if (note) say(note.title, note.line);
  };

  const render = (s: GalleryStatus | null): void => {
    if (!s) return;
    last = s;
    status.hidden = true;
    browse.disabled = s.state === 'loading';
    browse.textContent = s.state === 'idle' ? 'Browse pets' : s.state === 'ready' ? 'Refresh' : 'Try again';
    kidNote.hidden = !kidMode;
    kidNote.textContent = 'Kid-safe mode is on: only pets marked kid-safe are shown.';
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
        showNote();
      }
    }
  };

  // Import a Codex pet: a link (fetched in main from raw.githubusercontent.com only) or a file the user picks
  const codexLink = $<HTMLInputElement>('codexLink');
  const codexImport = $<HTMLButtonElement>('codexImport');
  const codexFile = $<HTMLButtonElement>('codexFile');
  const codexStatus = $('codexStatus');
  const codexSay = (text: string, bad = false): void => {
    codexStatus.hidden = !text;
    codexStatus.textContent = text;
    codexStatus.classList.toggle('bad', bad);
  };
  const codexBusy = (busy: boolean): void => {
    codexImport.disabled = busy || !codexLink.value.trim();
    codexFile.disabled = busy;
    codexImport.textContent = busy ? 'Importing…' : 'Import';
  };
  const codexDone = (r: CodexImportReply): void => {
    codexBusy(false);
    if (r.ok) {
      codexLink.value = '';
      codexImport.disabled = true;
      codexSay(`${r.name} by ${r.author} (${r.licence}) is on your desk now.`);
    } else if (r.error) codexSay(r.error, true);
    else codexSay('');
  };
  codexLink.addEventListener('input', () => {
    codexImport.disabled = !codexLink.value.trim();
  });
  const importLink = (): void => {
    const link = codexLink.value.trim();
    if (!link) return;
    codexBusy(true);
    codexSay('Fetching the pet from GitHub…');
    void gallery.importCodexLink(link).then(codexDone);
  };
  codexImport.addEventListener('click', importLink);
  codexLink.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      importLink();
    }
  });
  codexFile.addEventListener('click', () => {
    codexBusy(true);
    codexSay('');
    void gallery.importCodexFile().then(codexDone);
  });

  browse.addEventListener('click', () => {
    browse.disabled = true;
    note = null;
    render({ state: 'loading' });
    void gallery.browse().then((s) => render(s ?? last));
  });
  $('galleryRepo').addEventListener('click', () => void gallery.openRepo());
  shimeji.addEventListener('click', () => void gallery.importShimeji());

  void api.get().then((snap) => {
    kidMode = snap?.settings.kidMode ?? true;
    petId = snap?.settings.petId ?? '';
    void gallery.view().then(render);
  });
  // installs and kid-mode changes: re-read the (cached) list, never refetch
  api.onChanged((snap) => {
    kidMode = snap.settings.kidMode;
    petId = snap.settings.petId;
    if (last.state === 'ready' || last.state === 'idle') void gallery.view().then(render);
  });
}
