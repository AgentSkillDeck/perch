/**
 * The popover's folds (src/renderer/popover/folds.ts): "Change look", "Change <pet> into" and the lyrebird's
 * "Phrases" start folded on every open of the panel, and the lyrebird's card is two tidy rows.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FOLD_IDS, Folds, OLD_LOOK_PREF } from '../src/renderer/popover/folds.js';

const src = (rel: string) => readFileSync(path.join(__dirname, '..', rel), 'utf8');
const main = src('src/renderer/popover/main.ts');

describe('popover folds', () => {
  it('start folded', () => {
    const f = new Folds();
    for (const id of FOLD_IDS) expect(f.isOpen(id)).toBe(false);
  });

  it('toggle each one; folding "Change look" folds "Change <pet> into" inside it', () => {
    const f = new Folds();
    expect(f.toggle('look')).toBe(true);
    expect(f.toggle('into')).toBe(true);
    expect(f.toggle('phrases')).toBe(true);
    f.set('look', false);
    expect(f.isOpen('into')).toBe(false);
    expect(f.isOpen('phrases')).toBe(true);
  });

  it('closing and reopening the panel folds everything again', () => {
    const f = new Folds();
    for (const id of FOLD_IDS) f.set(id, true);
    expect(f.reset()).toBe(true);
    for (const id of FOLD_IDS) expect(f.isOpen(id)).toBe(false);
    expect(f.reset()).toBe(false);
  });

  it('the page folds them when the panel closes (blur, or hidden by Esc / a tray click), and redraws while hidden', () => {
    const fn = main.slice(main.indexOf('function resetForNextOpen(): void {'));
    const body = fn.slice(0, fn.indexOf('\n}\n'));
    expect(body).toMatch(/folds\.reset\(\);/);
    expect(body).toMatch(/render\(\);/);
    expect(body).toMatch(/colorOpen = false;/);
    expect(main).toMatch(/window\.addEventListener\('blur', resetForNextOpen\);/);
    expect(main).toMatch(/document\.addEventListener\('visibilitychange', \(\) => \{\n {2}if \(document\.hidden\) resetForNextOpen\(\);/);
  });

  it('"Change look" no longer remembers being open across opens', () => {
    expect(main).not.toMatch(/pref\(PREF_LOOK\)|lookOpen/);
    expect(main).toMatch(/localStorage\.removeItem\(OLD_LOOK_PREF\)/);
    expect(OLD_LOOK_PREF).toBe('perch.popover.lookOpen');
    // Play "More" is still the owner's choice
    expect(main).toMatch(/let moreOpen = pref\(PREF_MORE\);/);
  });

  it('"Change <pet> into" is its own fold, and adding a pet still shows the faces straight away', () => {
    expect(main).toMatch(/disclosure\(`Change \$\{s\.name\} into`/);
    expect(main).toMatch(/if \(intoOpen\) look\.append/);
    expect(main).toMatch(/'Pick a pet to add'\), av\)/);
  });

  it('the lyrebird card: one "Copy my voice" row (off opens the Den setting), and a folded "Phrases" row with a count', () => {
    expect(main).toMatch(/disclosure\('Copy my voice', 'Off'/);
    expect(main).toMatch(/act\(\{ type: 'openDen', pane: 'chat' \}\)/);
    expect(main).not.toMatch(/Turn on in the Den'/);
    expect(main).toMatch(/disclosure\('Phrases', n \? String\(n\) : 'None yet', open/);
    expect(main).toMatch(/if \(!open\) return box;/);
    // the Den pane named really holds the setting
    const den = src('src/renderer/settings/index.html');
    const pane = den.slice(den.lastIndexOf('data-pane=', den.indexOf('id="lyreCopyVoice"')));
    expect(pane.startsWith('data-pane="chat"')).toBe(true);
  });
});
