/**
 * The "first five minutes" polish pass: a new user's walk through the Den and the menu-bar popover.
 * Pure helpers are tested directly; the renderer wiring (no DOM in this suite) is pinned by reading the source.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { dressingHelpText } from '../src/shared/album.js';
import { petMonogram } from '../src/shared/monogram.js';
import { galleryCardAction, galleryInstalledNote } from '../src/shared/pet-gallery.js';

const src = (rel: string) => readFileSync(path.join(__dirname, '..', rel), 'utf8');

describe('Den › Pet: the preview is not blank on the way in', () => {
  it('showPane restarts (or stops) the preview loop, which only runs on the Pet pane', () => {
    const main = src('src/renderer/settings/main.ts');
    const body = main.slice(main.indexOf('function showPane('), main.indexOf('async function refreshPrivacyStatus'));
    expect(body).toMatch(/resumePreview\(\);/);
    // the loop still gates itself on the pane, so nothing renders while another pane is up
    expect(main).toMatch(/function tick3d\(\)[\s\S]*?activePane !== 'pet'\) return;/);
  });
});

describe('Den › Gallery: after an install the new pet is on the desk, and the card says so', () => {
  it('names the card action from installed + current', () => {
    expect(galleryCardAction(false, false)).toEqual({ label: 'Install', kind: 'install' });
    expect(galleryCardAction(true, true)).toEqual({ label: 'On your desk', kind: 'current' });
    expect(galleryCardAction(true, false)).toEqual({ label: 'Use', kind: 'use' });
  });

  it('the note is short and says where to swap back', () => {
    const n = galleryInstalledNote('Comet the Reindeer');
    expect(n.title).toBe('Comet the Reindeer is on your desk now');
    expect(n.line).toBe('Swap pets any time in Pet.');
  });

  it('the card keeps Reinstall as its own button, and the note survives the re-render the install causes', () => {
    const g = src('src/renderer/settings/gallery.ts');
    expect(g).toMatch(/again\.textContent = 'Reinstall'/);
    expect(g).toMatch(/cards\.replaceChildren\(\.\.\.s\.packs\.map\(card\)\);\s*showNote\(\);/);
    expect(g).toMatch(/petId = snap\.settings\.petId;/);
  });
});

describe('pets with no portrait (gallery and imported) get a letter, not a broken image', () => {
  it('petMonogram: one capital letter, a paw for no name', () => {
    expect(petMonogram('Comet')).toBe('C');
    expect(petMonogram('  émile ')).toBe('É');
    expect(petMonogram('')).toBe('🐾');
    expect(petMonogram('🦌 Rudi')).toBe('🦌');
  });

  it('the popover never sets an empty portrait src, in the household row or the header', () => {
    const pop = src('src/renderer/popover/main.ts');
    const row = pop.slice(pop.indexOf('function householdRow('), pop.indexOf('function householdRow(') + 1200);
    expect(row).toMatch(/if \(p\.portraitUrl\) \{[\s\S]*?img\.src = p\.portraitUrl;[\s\S]*?\} else b\.append\(el\('span', 'hmono', petMonogram\(p\.name\)\)\);/);
    expect(pop).toMatch(/mono\.hidden = !!s\.portraitUrl;/);
    expect(src('src/renderer/popover/index.html')).toMatch(/id="portrait-mono"/);
  });

  it('the Den Pets row shows a letter and keeps the gallery pet in its species list', () => {
    const main = src('src/renderer/settings/main.ts');
    expect(main).toMatch(/img\.classList\.add\('hh-mono'\)/);
    expect(main).toMatch(/species\.prepend\(new Option\(pack\?\.manifest\.name \?\? p\.species, p\.species\)\)/);
  });
});

describe('Den › Wardrobe: the empty state says how things turn up', () => {
  const none = { found: [] as string[], supporter: false };
  it('nothing found and no supporter set: no "Tap an item" over a page of locked silhouettes', () => {
    expect(dressingHelpText('Mochi', 'procedural', none)).toBe('Nothing to wear yet. Mochi finds things on the days you spend together.');
    expect(dressingHelpText('Comet', 'gltf', none)).toMatch(/^Nothing to wear yet\./);
  });

  it('with something to wear it is the old line', () => {
    expect(dressingHelpText('Mochi', 'procedural', { found: ['party-hat'], supporter: false })).toBe('Tap an item to put it on Mochi.');
    expect(dressingHelpText('Mochi', 'procedural', { found: [], supporter: true })).toBe('Tap an item to put it on Mochi.');
    expect(dressingHelpText('Comet', 'gltf', { found: ['party-hat'], supporter: false })).toMatch(/maker gave it a spot/);
  });

  it('2D pets and no pet are unchanged', () => {
    expect(dressingHelpText('Pixel', 'sprite', none)).toBe('Accessories show on 3D pets only.');
    expect(dressingHelpText('Pixel', undefined, none)).toBe('');
  });
});

describe('Den › Feeding: the copy matches what Feed does', () => {
  it('Feed opens the treat list (popover/main.ts), so the Den no longer says "hold it"', () => {
    const html = src('src/renderer/settings/index.html');
    expect(html).not.toMatch(/hold it for other treats/);
    expect(html).toMatch(/Feed opens the treat list; the ⭐ one is their favourite\./);
    expect(src('src/renderer/popover/main.ts')).toMatch(/Feed always opens the food list/);
  });
});
