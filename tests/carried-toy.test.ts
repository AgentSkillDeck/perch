import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mouthFrom } from '../src/renderer/overlay/mouth.js';

describe('a carried fetch ball sits at the pet’s mouth', () => {
  it('is in front of and just below the head, on the side the pet faces', () => {
    expect(mouthFrom({ x: 100, y: 50 }, 1, 100)).toEqual({ x: 120, y: 62 });
    expect(mouthFrom({ x: 100, y: 50 }, -1, 100)).toEqual({ x: 80, y: 62 });
  });
  it('main says who carries the toy and the overlay draws it at that pet’s mouth', () => {
    expect(readFileSync(join(__dirname, '../src/main/household.ts'), 'utf8')).toContain('carriedBy: toy.carriedBy ?? null');
    const overlay = readFileSync(join(__dirname, '../src/renderer/overlay/main.ts'), 'utf8');
    expect(overlay).toContain('const carrier = toy.carriedBy ? carrierMouth(toy.carriedBy) : null;');
  });
});
