/**
 * The third polish pass: the popover's volume no longer shows three times, the Pets name field looks like a name,
 * the speech bubble's tail sits above the head, Option-click on a Mac, and clearer copy for Answer from Perch and
 * Import a Codex pet.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { showStatusChip } from '../src/shared/popover.js';
import { ROW_ICONS } from '../src/renderer/settings/row-icons.js';

const src = (rel: string) => readFileSync(path.join(__dirname, '..', rel), 'utf8');

describe('popover header: the volume chip only when the Sound & quiet slider is hidden', () => {
  it('a plain volume repeats the slider, so it hides while the section shows', () => {
    expect(showStatusChip('🔊 60%', ['play', 'pet', 'sound'])).toBe(false);
    expect(showStatusChip('🔊 60%', ['play', 'pet'])).toBe(true);
  });

  it('muted and quiet are worth a glance, so they always show', () => {
    expect(showStatusChip('🔇 off', ['sound'])).toBe(true);
    expect(showStatusChip('🤫 until 14:30', ['sound'])).toBe(true);
    expect(showStatusChip('🤫 quiet hours', ['sound'])).toBe(true);
    expect(showStatusChip('', [])).toBe(false);
  });

  it('the popover wires it, and a hidden chip really hides (it is display: flex)', () => {
    expect(src('src/renderer/popover/main.ts')).toMatch(/\$\('chip'\)\.hidden = !showStatusChip\(s\.status\.chip, s\.sections\);/);
    expect(src('src/renderer/popover/popover.css')).toMatch(/\.chip-status\[hidden\] \{\s*display: none;/);
  });
});

describe('Den › Pets: the name field reads as a name you can edit', () => {
  it('the default name (a placeholder) is full colour, with a dotted underline and a Rename tooltip', () => {
    const css = src('src/renderer/settings/settings.css');
    expect(css).toMatch(/\.row \.hh-name::placeholder \{\s*color: var\(--fg\);\s*opacity: 1;/);
    expect(css).toMatch(/border-bottom: 1px dashed var\(--line-strong\);/);
    expect(src('src/renderer/settings/main.ts')).toMatch(/name\.title = 'Click to rename';/);
  });
});

describe('speech bubble: the tail points above the head, not into it', () => {
  it('the bubble uses a lifted anchor (head top, ears and hat included), measured once and cached', () => {
    const p3 = src('src/renderer/overlay/pet3d.ts');
    expect(p3).toMatch(/bubbleAnchor\(\): \{ x: number; y: number \} \{/);
    expect(p3).toMatch(/this\.bubbleLift = top \? Math\.max\(0, a\.y - top\.y\) : 0;/);
    // re-measured only on a rig, size, pixel-ratio or wear change; never per frame
    expect((p3.match(/this\.bubbleLift = null;/g) ?? []).length).toBe(2);
    expect(p3).toMatch(/private applyCanvasSize\(\): void \{\s*this\.bubbleLift = null;/);
    const main = src('src/renderer/overlay/main.ts');
    const pos = main.slice(main.indexOf('function positionThread('), main.indexOf('function presentThread('));
    expect(pos).toMatch(/const head = bubbleAnchor\(\);/);
  });
});

describe('Mac wording', () => {
  it('"Alt-click" reads "Option-click" on macOS', () => {
    expect(src('src/renderer/settings/index.html')).toMatch(/<span data-mac="Option-click">Alt-click<\/span> the pet\./);
    expect(src('src/renderer/settings/main.ts')).toMatch(/next\.platform === 'darwin'\) for \(const el of document\.querySelectorAll<HTMLElement>\('\[data-mac\]'\)\) el\.textContent = el\.dataset\.mac!;/);
  });
});

describe('new features: shorter, clearer Den copy', () => {
  const html = src('src/renderer/settings/index.html');

  it('Answer from Perch: one line of help, three sentences of fine print that still say what matters', () => {
    expect(html).toMatch(/Allow or Deny its permission requests right from your pet's bubble\./);
    const about = html.match(/<p class="hint" id="agentHooksAbout">([\s\S]*?)<\/p>/)![1].replace(/<[^>]+>/g, '');
    expect(about.split(/\.\s/).length).toBeLessThanOrEqual(3);
    for (const must of [/backs up/, /never your prompts/, /never says yes on its own/, /terminal prompt still works/, /removes the hooks/]) expect(about).toMatch(must);
  });

  it('Import a Codex pet: one sentence of help and a row icon like its neighbours', () => {
    expect(html).toMatch(/Paste a codexpet\.top link or choose a pet's folder or \.zip; only pets whose licence allows a copy\./);
    expect(ROW_ICONS['Import a Codex pet']).toBeTruthy();
  });
});
