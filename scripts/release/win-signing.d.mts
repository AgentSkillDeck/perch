// Types for tests/win-signing.test.ts (the script itself is plain ESM for `node`).
export const AZURE_SECRETS: string[];
export const AZURE_OPTIONS: Record<string, string>;
export const CERT_SECRETS: string[];
export function winSigningPlan(env: Record<string, string | undefined>): {
  mode: 'azure' | 'certificate' | 'none';
  args: string[];
  exports: string[];
  warnings: string[];
};
export function exportLines(names: string[]): string[];
