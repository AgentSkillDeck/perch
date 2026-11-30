// Resolve the repository root from the script location (not from cwd).
// Works whether tsx/tsc treat these files as CommonJS (__dirname defined)
// or ESM (fall back to the invoked script path in process.argv[1]).

import { dirname, resolve } from 'node:path';

export function repoRoot(): string {
  if (typeof __dirname !== 'undefined') {
    // this file lives at <root>/scripts/lib/paths.ts
    return resolve(__dirname, '..', '..');
  }
  const script = process.argv[1];
  if (!script) throw new Error('repoRoot: cannot determine script location');
  // scripts are invoked as <root>/scripts/<name>.ts
  return resolve(dirname(script), '..');
}
