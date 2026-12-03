import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The pet's canvas can overlap the break-offer bubble (the pet stands at its tail). A click on "Stretch" / "Not now"
// then had the canvas as its DOM target, so it counted as a tap on the bubble and the buttons never worked.
describe('break-offer buttons', () => {
  const main = readFileSync(join(__dirname, '../src/renderer/overlay/main.ts'), 'utf8');
  const css = readFileSync(join(__dirname, '../src/renderer/overlay/overlay.css'), 'utf8');

  it('finds the button under the pointer by position, not by the click target', () => {
    expect(main).toMatch(/const choice = choiceAt\(x, y\);/);
    expect(main).not.toMatch(/closest\?\.\('button\[data-choice\]'\)/);
  });

  it('draws the bubble above the pet', () => {
    const block = css.slice(css.indexOf('#thread {'), css.indexOf('#thread[hidden]'));
    expect(block).toMatch(/z-index:\s*5/);
  });
});
