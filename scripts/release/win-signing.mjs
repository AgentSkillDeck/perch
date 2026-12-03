#!/usr/bin/env node
// Optional Windows code signing for .github/workflows/release.yml (docs/WINDOWS_SIGNING.md).
//
// The workflow maps its secrets and variables into PERCH_* env vars on the package step. This script decides which
// signer to use and writes two files:
//   --args-file  electron-builder -c flags, one per line (non-secret: Azure endpoint, account, profile, publisher)
//   --exports-file bash `export NAME="$PERCH_NAME"` lines that the step sources. They name variables; they never
//                contain a secret value, so nothing secret is written to disk or to the log.
// It prints the mode (azure | certificate | none) on stdout. With nothing configured the mode is "none", the files are
// empty and the build stays unsigned, exactly as before.
//
//   node scripts/release/win-signing.mjs plan --args-file <file> --exports-file <file>
import { realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Azure Trusted Signing: Entra app credentials (secrets) plus the account details (variables). */
export const AZURE_SECRETS = ['AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET'];
export const AZURE_OPTIONS = {
  AZURE_TRUSTED_SIGNING_ENDPOINT: 'endpoint',
  AZURE_TRUSTED_SIGNING_ACCOUNT: 'codeSigningAccountName',
  AZURE_TRUSTED_SIGNING_PROFILE: 'certificateProfileName',
  AZURE_TRUSTED_SIGNING_PUBLISHER: 'publisherName',
};
/** A standard .pfx certificate: WIN_CSC_LINK (base64 or https URL) and its password. */
export const CERT_SECRETS = ['WIN_CSC_LINK', 'WIN_CSC_KEY_PASSWORD'];

const has = (env, name) => typeof env[`PERCH_${name}`] === 'string' && env[`PERCH_${name}`].trim() !== '';

/**
 * @param {Record<string, string | undefined>} env the step's environment (reads PERCH_<NAME> only)
 * @returns {{ mode: 'azure' | 'certificate' | 'none', args: string[], exports: string[], warnings: string[] }}
 */
export function winSigningPlan(env) {
  const warnings = [];
  const azureNames = [...AZURE_SECRETS, ...Object.keys(AZURE_OPTIONS)];
  const azureSet = azureNames.filter((n) => has(env, n));
  if (azureSet.length === azureNames.length) {
    const args = Object.entries(AZURE_OPTIONS).map(([name, key]) => `-c.win.azureSignOptions.${key}=${env[`PERCH_${name}`].trim()}`);
    return { mode: 'azure', args, exports: [...AZURE_SECRETS], warnings };
  }
  if (azureSet.length > 0) {
    const missing = azureNames.filter((n) => !has(env, n));
    warnings.push(`Azure Trusted Signing is only partly configured (missing: ${missing.join(', ')}); not using it.`);
  }
  if (has(env, 'WIN_CSC_LINK')) {
    if (!has(env, 'WIN_CSC_KEY_PASSWORD')) warnings.push('WIN_CSC_LINK is set without WIN_CSC_KEY_PASSWORD; signing with an empty password.');
    return { mode: 'certificate', args: [], exports: CERT_SECRETS.filter((n) => has(env, n)), warnings };
  }
  if (has(env, 'WIN_CSC_KEY_PASSWORD')) warnings.push('WIN_CSC_KEY_PASSWORD is set without WIN_CSC_LINK; not signing.');
  return { mode: 'none', args: [], exports: [], warnings };
}

/** bash lines that copy PERCH_<NAME> into <NAME> (values stay in the environment, never in the file). */
export function exportLines(names) {
  return names.map((n) => {
    if (!/^[A-Z][A-Z0-9_]*$/.test(n)) throw new Error(`bad variable name: ${n}`);
    return `export ${n}="$PERCH_${n}"`;
  });
}

function main(argv) {
  const [cmd, ...rest] = argv;
  if (cmd !== 'plan') {
    console.error('usage: win-signing.mjs plan --args-file <file> --exports-file <file>');
    process.exit(2);
  }
  const opt = (flag) => {
    const i = rest.indexOf(flag);
    if (i < 0 || !rest[i + 1]) {
      console.error(`missing ${flag}`);
      process.exit(2);
    }
    return rest[i + 1];
  };
  const plan = winSigningPlan(process.env);
  writeFileSync(opt('--args-file'), plan.args.map((a) => a + '\n').join(''));
  writeFileSync(opt('--exports-file'), exportLines(plan.exports).map((l) => l + '\n').join(''));
  for (const w of plan.warnings) console.error(`::warning::${w}`);
  console.log(plan.mode);
}

const realOrSelf = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};
if (process.argv[1] && realOrSelf(process.argv[1]) === realOrSelf(fileURLToPath(import.meta.url))) main(process.argv.slice(2));
