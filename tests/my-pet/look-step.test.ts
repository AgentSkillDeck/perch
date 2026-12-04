import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

describe('Make one like my pet: the Look step', () => {
  const ts = read('src/renderer/settings/my-pet.ts');
  const css = read('src/renderer/settings/settings.css');

  it("an unset colour dot does not use the class 'empty' (the Den's empty-state class adds a 60px margin)", () => {
    expect(ts).not.toMatch(/classList\.add\('empty'\)/);
    expect(css).toMatch(/\.mp-dot-empty\s*\{/);
    expect(css).not.toMatch(/\.mp-dot\.empty/);
  });

  it('drawing a photo refreshes the tap hint (no more "Choose a photo" once one is there)', () => {
    const body = ts.slice(ts.indexOf('function drawPhoto('), ts.indexOf('async function drawPhotoFrom('));
    expect(body).toContain('renderSwatches()');
  });

  it('a tiny photo is shown scaled up so it can be tapped, and the size resets with the photo', () => {
    const body = ts.slice(ts.indexOf('function drawPhoto('), ts.indexOf('async function drawPhotoFrom('));
    expect(body).toMatch(/photoCanvas\.style\.width = up > 1/);
    const clear = ts.slice(ts.indexOf('function clearPhoto('), ts.indexOf('function drawPhoto('));
    expect(clear).toContain("photoCanvas.style.width = ''");
  });
});
