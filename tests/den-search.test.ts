import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { rowMatches, SEARCH_SYNONYMS } from '../src/shared/den-search.js';

const html = readFileSync(join(__dirname, '..', 'src/renderer/settings/index.html'), 'utf8');

/** Each searchable row of the Den: its data-k keywords plus its label/help text, the way main.ts reads it. */
const rows: { label: string; text: string }[] = [];
for (const m of html.matchAll(/<(div|label) class="(?:row|row-plain)[^"]*"[^>]*?data-k="([^"]*)"[^>]*>([\s\S]*?)<\/\1>/g)) {
  const label = /<span class="label">([^<]*)<\/span>/.exec(m[3])?.[1] ?? '';
  const text = `${m[2]} ${m[3].replace(/<[^>]+>/g, ' ')}`.replace(/&amp;/g, '&').replace(/\s+/g, ' ').toLowerCase();
  rows.push({ label, text });
}
const find = (q: string) => rows.filter((r) => rowMatches(r.text, q)).map((r) => r.label);

describe('Den search', () => {
  it('reads plenty of rows from the Den', () => {
    expect(rows.length).toBeGreaterThan(60);
  });

  it('a multi-word synonym is a phrase: "login" and "startup" find Launch at login only, not every "at…" word', () => {
    // (Chat commands says "no login", a real match)
    expect(find('login')).toEqual(['Chat commands', 'Launch at login']);
    expect(find('startup')).toEqual(['Launch at login']);
  });

  it('"delete" finds sending a pet home, not everything that mentions home', () => {
    const hits = find('delete');
    expect(hits.length).toBeLessThanOrEqual(4);
    expect(rowMatches('send home a pet', 'delete')).toBe(true);
    expect(rowMatches('the home pane shows your pet', 'delete')).toBe(false);
  });

  it('finds the everyday words people type', () => {
    expect(find('favorite').length).toBeGreaterThan(0);
    expect(find('kids')).toContain('Kid-safe replies');
    expect(find('bigger')).toContain('Size');
    expect(find('color')).toEqual(find('colour'));
    for (const w of ['died', 'dead', 'deceased']) expect(find(w), w).toContain('Make one like my pet');
  });

  it('a word still has to start a word ("hat" is not "what")', () => {
    expect(rowMatches('what that', 'hat')).toBe(false);
    expect(rowMatches('hats and things', 'hat')).toBe(true);
  });

  it('every synonym finds at least one row (no dead synonyms)', () => {
    for (const q of Object.keys(SEARCH_SYNONYMS)) expect(find(q).length, q).toBeGreaterThan(0);
  });
});
