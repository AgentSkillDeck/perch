import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AT_CAP_TOOLTIP } from '../src/shared/household/pets-actions.js';

const ROOT = join(__dirname, '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

describe('the three-pet limit says it the same way everywhere', () => {
  it('"Three pets is the most for now", in words, in the tooltip, the panel hint and the sheet', () => {
    expect(AT_CAP_TOOLTIP.startsWith('Three pets is the most for now.')).toBe(true);
    expect(read('src/main/my-pet.ts')).toContain("'Three pets is the most for now.");
    expect(read('src/renderer/popover/main.ts')).toContain("${n === 3 ? 'Three' : n} pets is the most for now.");
    for (const f of ['src/shared/household/pets-actions.ts', 'src/main/my-pet.ts', 'src/renderer/popover/main.ts', 'src/renderer/settings/main.ts', 'src/renderer/settings/my-pet.ts', 'src/renderer/settings/index.html']) {
      expect(read(f), f).not.toMatch(/\b4 pets is the most/);
    }
  });
});
