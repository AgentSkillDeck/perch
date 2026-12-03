import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MY_PET_CH } from '../../src/shared/my-pet/api.js';
import { ROW_ICONS } from '../../src/renderer/settings/row-icons.js';

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

describe('"Make one like my pet" in the Den', () => {
  it('the preload uses exactly the MY_PET_CH channels, and main checks the sender on each', () => {
    const preload = read('src/preload/settings.ts');
    const used = [...preload.matchAll(/ipcRenderer\.(?:on|send|invoke)\('(mypet:[^']+)'/g)].map((m) => m[1]).sort();
    expect(used).toEqual(Object.values(MY_PET_CH).sort());
    const main = read('src/main/my-pet.ts');
    const handlers = [...main.matchAll(/ipcMain\.handle\(MY_PET_CH\.(\w+), async \(e[^)]*\)[^{]*\{\s*if \(!fromSettings\(e\)/g)].map((m) => m[1]).sort();
    expect(handlers).toEqual(Object.keys(MY_PET_CH).sort());
  });

  it('search finds it by the words people use', () => {
    const html = read('src/renderer/settings/index.html');
    const keys = [...html.matchAll(/data-k="([^"]*)"/g)].map((m) => m[1]).join(' ');
    for (const w of ['memorial', 'remember', 'photo', 'real pet', 'my dog', 'my cat']) expect(keys, w).toContain(w);
  });

  it('every row heading in the sheet and the new rows has an icon', () => {
    const html = read('src/renderer/settings/index.html');
    const sheet = html.slice(html.indexOf('id="mp-sheet"'));
    const labels = [...sheet.matchAll(/<span class="label">([^<]+)<\/span>/g)].map((m) => m[1].replace(/&amp;/g, '&'));
    labels.push('Make one like my pet', 'Include the photo');
    expect(labels.length).toBeGreaterThan(10);
    for (const l of labels) expect(ROW_ICONS[l], l).toBeDefined();
  });

  it('the copy says where the memories go with Smart replies on, in one line, and uses colour/favourite spelling', () => {
    const html = read('src/renderer/settings/index.html');
    expect(html).toContain('With Smart replies on, they also go to your own AI account');
    const sheet = html.slice(html.indexOf('id="mp-sheet"'), html.indexOf('</footer>', html.indexOf('id="mp-sheet"')));
    expect(sheet).not.toMatch(/\b(favorite|color)\b/i);
    expect(sheet).toContain('Favourite toy');
  });
});
