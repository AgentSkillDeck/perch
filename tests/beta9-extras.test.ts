import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NAV_GROUPS, SETTINGS_PANES, navGroupOf } from '../src/shared/settings-panes.js';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('Den sidebar groups', () => {
  it('puts every pane in exactly one group', () => {
    const grouped = NAV_GROUPS.flatMap((g) => g.panes);
    expect(new Set(grouped).size).toBe(grouped.length);
    expect([...grouped].sort()).toEqual(SETTINGS_PANES.map((p) => p.id).sort());
    expect(navGroupOf('report')?.id).toBe('help');
  });
});

describe('overlay mouse-forwarding self-heal', () => {
  it('re-arms click-through-with-forwarding on a timer and on app (de)activation', () => {
    const src = read('src/main/overlay-manager.ts');
    expect(src).toMatch(/setInterval\(\(\) => this\.rearmForwarding\(\), REARM_FORWARDING_MS\)/);
    expect(src).toMatch(/'did-become-active'/);
    expect(src).toMatch(/o\.interactive \|\| !o\.shown\) continue;\s*o\.win\.setIgnoreMouseEvents\(true, \{ forward: true \}\)/);
  });
});

describe('pet sounds voice', () => {
  it('a talking pet plays its own call instead of the synth babble', () => {
    const src = read('src/renderer/overlay/main.ts');
    expect(src).not.toMatch(/gibberish\(/);
    expect(src).toMatch(/mode === 'gibberish'\) petVoice\(/);
    expect(read('src/renderer/settings/main.ts')).toContain("gibberish: 'Pet sounds'");
  });
});
