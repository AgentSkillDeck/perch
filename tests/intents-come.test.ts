import { describe, expect, it } from 'vitest';
import { parseIntent } from '../src/shared/intents.js';

describe('come intent', () => {
  it('does not fire on ordinary chat containing "over here"', () => {
    expect(parseIntent("I'm over here working on stuff")?.kind ?? null).not.toBe('come');
  });
  it('still fires on clear commands', () => {
    for (const t of ['come here', 'come over here!', 'over here', 'come to me please']) expect(JSON.stringify(parseIntent(t))).toContain('come');
  });
});
