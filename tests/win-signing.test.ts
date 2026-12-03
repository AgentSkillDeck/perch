/** Optional Windows signing in release.yml (scripts/release/win-signing.mjs, docs/WINDOWS_SIGNING.md). */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { exportLines, winSigningPlan } from '../scripts/release/win-signing.mjs';

const AZURE = {
  PERCH_AZURE_TENANT_ID: 'tenant',
  PERCH_AZURE_CLIENT_ID: 'client',
  PERCH_AZURE_CLIENT_SECRET: 'shh',
  PERCH_AZURE_TRUSTED_SIGNING_ENDPOINT: 'https://eus.codesigning.azure.net/',
  PERCH_AZURE_TRUSTED_SIGNING_ACCOUNT: 'perch-signing',
  PERCH_AZURE_TRUSTED_SIGNING_PROFILE: 'perch-public',
  PERCH_AZURE_TRUSTED_SIGNING_PUBLISHER: 'Example Publisher Pty Ltd',
};

describe('winSigningPlan', () => {
  it('no secrets: unsigned, no args, no exports, no warnings', () => {
    expect(winSigningPlan({})).toEqual({ mode: 'none', args: [], exports: [], warnings: [] });
    // GitHub passes a missing secret as an empty string
    expect(winSigningPlan({ PERCH_WIN_CSC_LINK: '', PERCH_AZURE_CLIENT_SECRET: '  ' }).mode).toBe('none');
  });
  it('Azure Trusted Signing when everything is set', () => {
    const p = winSigningPlan(AZURE);
    expect(p.mode).toBe('azure');
    expect(p.args).toEqual([
      '-c.win.azureSignOptions.endpoint=https://eus.codesigning.azure.net/',
      '-c.win.azureSignOptions.codeSigningAccountName=perch-signing',
      '-c.win.azureSignOptions.certificateProfileName=perch-public',
      '-c.win.azureSignOptions.publisherName=Example Publisher Pty Ltd',
    ]);
    expect(p.exports).toEqual(['AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET']);
    // secrets never end up in the args
    expect(p.args.join(' ')).not.toContain('shh');
  });
  it('partial Azure config warns and falls back', () => {
    const { PERCH_AZURE_CLIENT_SECRET: _drop, ...partial } = AZURE;
    const p = winSigningPlan(partial);
    expect(p.mode).toBe('none');
    expect(p.warnings[0]).toContain('missing: AZURE_CLIENT_SECRET');
    expect(winSigningPlan({ ...partial, PERCH_WIN_CSC_LINK: 'base64', PERCH_WIN_CSC_KEY_PASSWORD: 'pw' }).mode).toBe('certificate');
  });
  it('a .pfx certificate', () => {
    expect(winSigningPlan({ PERCH_WIN_CSC_LINK: 'base64', PERCH_WIN_CSC_KEY_PASSWORD: 'pw' })).toEqual({
      mode: 'certificate',
      args: [],
      exports: ['WIN_CSC_LINK', 'WIN_CSC_KEY_PASSWORD'],
      warnings: [],
    });
    const noPw = winSigningPlan({ PERCH_WIN_CSC_LINK: 'base64' });
    expect(noPw.mode).toBe('certificate');
    expect(noPw.exports).toEqual(['WIN_CSC_LINK']);
    expect(noPw.warnings).toHaveLength(1);
    expect(winSigningPlan({ PERCH_WIN_CSC_KEY_PASSWORD: 'pw' }).mode).toBe('none');
  });
  it('Azure wins over a certificate', () => {
    expect(winSigningPlan({ ...AZURE, PERCH_WIN_CSC_LINK: 'base64' }).mode).toBe('azure');
  });
  it('export lines reference variables and never contain values', () => {
    expect(exportLines(['WIN_CSC_LINK'])).toEqual(['export WIN_CSC_LINK="$PERCH_WIN_CSC_LINK"']);
    expect(() => exportLines(['X; rm -rf /'])).toThrow();
  });
});

describe.skipIf(process.platform === 'win32')('win-signing.mjs CLI', () => {
  it('writes empty files and prints none without secrets', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'perch-sign-'));
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('PERCH_')));
    const out = execFileSync('node', ['scripts/release/win-signing.mjs', 'plan', '--args-file', `${dir}/a`, '--exports-file', `${dir}/e`], { encoding: 'utf8', env });
    expect(out.trim()).toBe('none');
    expect(readFileSync(`${dir}/a`, 'utf8')).toBe('');
    expect(readFileSync(`${dir}/e`, 'utf8')).toBe('');
  });
  it('sources cleanly in bash and exports the real names', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'perch-sign-'));
    const script = `node scripts/release/win-signing.mjs plan --args-file ${dir}/a --exports-file ${dir}/e >/dev/null && source ${dir}/e && A=(); while IFS= read -r l; do A+=("$l"); done < ${dir}/a; echo "$AZURE_CLIENT_SECRET|\${#A[@]}|\${A[3]}"`;
    const out = execFileSync('bash', ['-c', script], { encoding: 'utf8', env: { ...process.env, ...AZURE } });
    expect(out.trim()).toBe('shh|4|-c.win.azureSignOptions.publisherName=Example Publisher Pty Ltd');
    expect(readFileSync(`${dir}/e`, 'utf8')).not.toContain('shh');
  });
});
