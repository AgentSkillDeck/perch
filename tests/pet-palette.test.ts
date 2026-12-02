import { describe, expect, it } from 'vitest';
import {
  BODY_L_MAX, BODY_L_MIN, MAX_SAVED_COLORS, MIN_EYE_CONTRAST, MIN_SPREAD, addSavedColor, contrast, derivePalette, hexToHsl, hexToOklch, hslToHex,
  normalizeHex, oklchToHex, randomCustom, removeSavedColor, sanitizeColorChoice, sanitizeCustomColor, sanitizeSavedList,
} from '../src/shared/pet-colors.js';
import { defaultSettings, migrate, parseSettingsFile, pickIpcWritable, sanitizeSettings } from '../src/shared/settings.js';
import { parseMenuAction } from '../src/shared/popover.js';

const SPECIES = ['cat', 'dog', 'dragon', 'duck', 'penguin', 'frog', 'slime', 'bunny', 'hamster', 'guineapig'];
const SWEEP: string[] = [];
for (let h = 0; h < 360; h += 30) for (const l of [0, 12, 30, 50, 70, 88, 100]) for (const sat of [0, 40, 100]) SWEEP.push(hslToHex(h, sat, l));
const L = (hex: string) => hexToOklch(hex).L;

describe('colour math', () => {
  it('hex normalising and round trips', () => {
    expect(normalizeHex('#ABC')).toBe('#aabbcc');
    expect(normalizeHex('FF9446')).toBe('#ff9446');
    for (const bad of ['#12345', 'red', '#ggg000', 12, null, '#ff9446ff']) expect(normalizeHex(bad), String(bad)).toBeNull();
    for (const hex of ['#ff9446', '#0b0f17', '#ffffff', '#000000', '#5fd3a0']) {
      const c = hexToOklch(hex);
      const back = oklchToHex(c);
      const d = parseInt(back.slice(1), 16) - parseInt(hex.slice(1), 16);
      expect(Math.abs(d) < 0x020202 || back === hex, hex).toBe(true);
      const { h, s, l } = hexToHsl(hex);
      expect(Math.abs(L(hslToHex(h, s, l)) - L(hex)), hex).toBeLessThan(0.02);
    }
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 0);
  });
});

describe('palette derivation', () => {
  it('is deterministic and every value is a hex', () => {
    for (const sp of SPECIES) {
      const a = derivePalette(sp, { body: '#7a4fd0' });
      expect(derivePalette(sp, { body: '#7a4fd0' })).toEqual(a);
      for (const v of Object.values(a)) expect(v).toMatch(/^#[0-9a-f]{6}$/);
    }
  });
  it('clamps extremes: pure black and white still have shading with a minimum spread', () => {
    for (const body of ['#000000', '#ffffff', '#050505', '#fafafa']) {
      const p = derivePalette('cat', { body });
      expect(L(p.base), body).toBeGreaterThanOrEqual(BODY_L_MIN - 0.01);
      expect(L(p.base), body).toBeLessThanOrEqual(BODY_L_MAX + 0.01);
      expect(L(p.light) - L(p.dark), body).toBeGreaterThanOrEqual(MIN_SPREAD - 0.01);
      expect(p.light).not.toBe(p.dark);
    }
  });
  it('belly is lighter and less saturated, markings darker than the body', () => {
    for (const body of SWEEP) {
      const p = derivePalette('dog', { body });
      const b = hexToOklch(p.base);
      const belly = hexToOklch(p.belly);
      expect(belly.L, body).toBeGreaterThan(b.L);
      expect(belly.C, body).toBeLessThanOrEqual(b.C + 0.005);
      expect(L(p.markings), body).toBeLessThan(b.L);
    }
  });
  it('the eye always has 3:1 contrast against the body, for every species and body, and with a bad user choice', () => {
    for (const sp of SPECIES)
      for (const body of SWEEP) {
        const p = derivePalette(sp, { body });
        expect(contrast(p.eye, p.base), `${sp} ${body} ${p.eye}`).toBeGreaterThanOrEqual(MIN_EYE_CONTRAST);
      }
    const same = derivePalette('cat', { body: '#3a3740', eyes: '#3a3740' });
    expect(contrast(same.eye, same.base)).toBeGreaterThanOrEqual(MIN_EYE_CONTRAST);
    // a choice that already contrasts is kept
    expect(derivePalette('cat', { body: '#f0953c', eyes: '#0f3d20' }).eye).toBe('#0f3d20');
  });
  it('mammals get a pinkish nose; duck and penguin keep their beak and feet', () => {
    for (const sp of ['cat', 'dog', 'bunny', 'hamster', 'guineapig']) {
      const h = hexToOklch(derivePalette(sp, { body: '#556677' }).nose).h;
      expect(h < 40 || h > 330, sp).toBe(true);
    }
    expect(derivePalette('duck', { body: '#3355ff' })).toMatchObject({ beak: '#ff8a2a', feet: '#ff8a2a' });
    expect(derivePalette('penguin', { body: '#aa2244', markings: '#000000' })).toMatchObject({ beak: '#ff9a2e', feet: '#ff9a2e' });
    expect(derivePalette('cat', { body: '#3355ff' }).beak).toBeUndefined();
  });
  it('overrides win over derived parts', () => {
    const p = derivePalette('frog', { body: '#6cc24a', belly: '#ffffff', markings: '#112233' });
    expect(p.belly).toBe('#ffffff');
    expect(p.markings).toBe('#112233');
  });
  it('random colours are valid and repeatable with a seeded rng', () => {
    let x = 0.3;
    const rng = () => (x = (x * 9301 + 49297) % 233280 / 233280);
    const a = randomCustom(rng);
    expect(a.body).toMatch(/^#[0-9a-f]{6}$/);
    x = 0.3;
    expect(randomCustom(rng)).toEqual(a);
  });
});

describe('settings: custom colours', () => {
  it('validation: hex only, unknown keys dropped, bad entries removed', () => {
    expect(sanitizeCustomColor({ body: '#ABC', belly: 'nope', eyes: '#00ff00', extra: 'x' })).toEqual({ body: '#aabbcc', eyes: '#00ff00' });
    expect(sanitizeCustomColor({ belly: '#ffffff' })).toBeNull();
    expect(sanitizeColorChoice('orange')).toBe('orange');
    expect(sanitizeColorChoice('Not A Preset!')).toBeNull();
    expect(sanitizeColorChoice({ custom: { body: 'javascript:alert(1)' } })).toBeNull();
    const s = sanitizeSettings({ petColors: { cat: { custom: { body: '#123456', markings: '#ABCDEF' } }, dog: 'tricolor', duck: { custom: {} }, 'Bad Id': 'x' } });
    expect(s.petColors).toEqual({ cat: { custom: { body: '#123456', markings: '#abcdef' } }, dog: 'tricolor' });
  });
  it('v6 files keep their preset ids and get empty saved swatches', () => {
    const s = migrate({ version: 6, petColors: { cat: 'grey', dog: 'tricolor' } });
    expect(s.petColors).toEqual({ cat: 'grey', dog: 'tricolor' });
    expect(s.savedColors).toEqual({});
    expect(defaultSettings().savedColors).toEqual({});
  });
  it('a custom colour and saved swatches round-trip through the file, and pages may write them', () => {
    const text = JSON.stringify({ ...defaultSettings(), petColors: { cat: { custom: { body: '#7a4fd0' } } }, savedColors: { cat: [{ body: '#7a4fd0' }, { body: '#112233', eyes: '#ffcc00' }] } });
    const s = parseSettingsFile(text);
    expect(s.petColors.cat).toEqual({ custom: { body: '#7a4fd0' } });
    expect(s.savedColors.cat).toHaveLength(2);
    expect(Object.keys(pickIpcWritable({ petColors: {}, savedColors: {} })).sort()).toEqual(['petColors', 'savedColors']);
  });
  it('saved swatches are capped at 6, newest first, no duplicates', () => {
    let list: { body: string }[] = [];
    for (let i = 0; i < 10; i++) list = addSavedColor(list, { body: `#00000${i}` });
    expect(list).toHaveLength(MAX_SAVED_COLORS);
    expect(list[0].body).toBe('#000009');
    expect(addSavedColor(list, { body: '#000007' })).toHaveLength(MAX_SAVED_COLORS);
    expect(addSavedColor(list, { body: '#000007' })[0].body).toBe('#000007');
    expect(removeSavedColor(list, 0)[0].body).toBe('#000008');
    const many = Array.from({ length: 12 }, (_, i) => ({ body: `#0000${(10 + i).toString(16).padStart(2, '0')}` }));
    expect(sanitizeSavedList(many)).toHaveLength(MAX_SAVED_COLORS);
    expect(sanitizeSettings({ savedColors: { cat: many } }).savedColors.cat).toHaveLength(MAX_SAVED_COLORS);
  });
  it('popover colour actions are validated', () => {
    expect(parseMenuAction({ type: 'customColor', custom: { body: '#ABCDEF' } })).toEqual({ type: 'customColor', custom: { body: '#abcdef' } });
    expect(parseMenuAction({ type: 'customColor', custom: { body: 'red' } })).toBeNull();
    expect(parseMenuAction({ type: 'saveColor', custom: { body: '#123456', eyes: '#000000' } })).not.toBeNull();
    expect(parseMenuAction({ type: 'removeSaved', index: 2 })).toEqual({ type: 'removeSaved', index: 2 });
    for (const i of [-1, 6, 1.5, '1']) expect(parseMenuAction({ type: 'removeSaved', index: i }), String(i)).toBeNull();
  });
});

describe('rigs paint a custom palette through one generic path', () => {
  it('every procedural rig has applyPalette, and it recolours the body without throwing', async () => {
    const { getRig } = await import('../src/renderer/overlay/pets/index.js');
    for (const sp of SPECIES) {
      const def = getRig(sp)!;
      const rig = def.create();
      rig.setColor(def.defaultColor);
      expect(typeof rig.applyPalette, sp).toBe('function');
      const p = derivePalette(sp, { body: '#7a4fd0' });
      rig.applyPalette!(p);
      // the body colour shows up on some mesh material
      const want = p.base.slice(1);
      let found = false;
      rig.root.traverse((o) => {
        const m = (o as { material?: { color?: { getHexString(cs?: string): string } } }).material;
        if (m?.color && m.color.getHexString('srgb') === want) found = true;
      });
      expect(found, sp).toBe(true);
      rig.dispose();
    }
  });
});
