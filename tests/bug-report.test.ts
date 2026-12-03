import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUG_REPORT_CH, MAX_ISSUE_URL, buildReport, issueLink, issueTitle, redact, safeSettings, type ReportFacts } from '../src/shared/bug-report.js';
import { paneForDeepLink, isSettingsPane } from '../src/shared/settings-panes.js';

const facts = (over: Partial<ReportFacts> = {}): ReportFacts => ({
  version: '0.1.0-beta.9',
  os: 'macOS 26.1',
  arch: 'arm64',
  electron: '45.5.0',
  locale: 'en-AU',
  displays: [{ width: 1470, height: 956, scale: 2 }],
  pets: ['cat', 'guineapig'],
  uptimeMin: 42,
  settings: { sounds: true, volume: 0.6 },
  log: ['10:00:00 log main [perch] started'],
  ...over,
});

describe('bug report', () => {
  it('keeps only switches, numbers and plain choices from the settings', () => {
    const out = safeSettings({
      sounds: true,
      volume: 0.6,
      petId: 'cat',
      petNames: { cat: 'Sir Fluff' },
      apiKey: 'sk-123',
      brainPath: '/Users/me/bin/claude',
      customName: 'Mochi',
      quips: 'hello there',
      voiceMode: 'off',
    });
    expect(out).toEqual({ petId: 'cat', sounds: true, voiceMode: 'off', volume: 0.6 });
  });

  it('hides the home folder, emails, keys, long ids and URL queries in log lines', () => {
    const line = redact('opened /Users/alex/Library/x for alex@example.com key sk-abcdefghijklmnop https://a.b/c?token=zz id 0123456789abcdef0123456789abcdef', '/Users/alex');
    expect(line).not.toMatch(/alex/);
    expect(line).toContain('~/Library/x');
    expect(line).toContain('<email>');
    expect(line).toContain('<key>');
    expect(line).toContain('https://a.b/c?…');
    expect(line).toContain('<long-id>');
    expect(redact('/home/sam/x', '')).toBe('/home/~/x');
  });

  it('builds a readable report with the description first', () => {
    const r = buildReport(facts(), 'The Stretch button did nothing');
    expect(r.indexOf('The Stretch button did nothing')).toBeLessThan(r.indexOf('### System'));
    expect(r).toContain('- Perch: 0.1.0-beta.9');
    expect(r).toContain('1470×956@2x');
    expect(r).toContain('sounds=true');
    expect(r).toContain('[perch] started');
    expect(issueTitle('')).toBe('Bug: something went wrong');
    expect(issueTitle('x'.repeat(100))).toHaveLength(76);
  });

  it('trims the log to fit the GitHub link, newest lines kept', () => {
    const log = Array.from({ length: 300 }, (_, i) => `line ${i} ${'w'.repeat(60)}`);
    const { url, clipboard } = issueLink(facts({ log }), 'broken');
    expect(url.length).toBeLessThanOrEqual(MAX_ISSUE_URL);
    expect(clipboard).toBe(false);
    const body = decodeURIComponent(url.split('&body=')[1]);
    expect(body).toContain('line 299');
    expect(body).not.toContain('line 0 ');
  });

  it('moves the log to the clipboard when even a short one does not fit', () => {
    const log = Array.from({ length: 20 }, () => '€'.repeat(400));
    const r = issueLink(facts({ log }), 'broken');
    expect(r.clipboard).toBe(true);
    expect(r.url.length).toBeLessThanOrEqual(MAX_ISSUE_URL);
    expect(decodeURIComponent(r.url.split('&body=')[1])).toContain('clipboard');
  });

  it('has a Den pane, deep links and a panel button', () => {
    expect(isSettingsPane('report')).toBe(true);
    expect(paneForDeepLink('bug')).toBe('report');
    const html = readFileSync(join(__dirname, '../src/renderer/popover/index.html'), 'utf8');
    expect(html).toContain('id="report-bug"');
    const pop = readFileSync(join(__dirname, '../src/renderer/popover/main.ts'), 'utf8');
    expect(pop).toContain("act({ type: 'openDen', pane: 'report' })");
  });

  it('keeps the preload channel names in step', () => {
    const pre = readFileSync(join(__dirname, '../src/preload/settings.ts'), 'utf8');
    for (const ch of Object.values(BUG_REPORT_CH)) expect(pre).toContain(`'${ch}'`);
  });
});
