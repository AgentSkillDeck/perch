/**
 * Pre-build check: warn while resources/helplines.json has not been human-reviewed.
 * Never fails the build (safety.md §3: the data ships with only 988 + findahelpline verified).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const file = join(__dirname, '..', 'resources', 'helplines.json');

try {
  const data = JSON.parse(readFileSync(file, 'utf8')) as { reviewedBy?: string | null; reviewedAt?: string | null };
  if (!data.reviewedBy) {
    console.warn('WARNING: resources/helplines.json has not been human-reviewed (reviewedBy is null)');
  } else {
    console.log(`helplines.json reviewed by ${data.reviewedBy} at ${data.reviewedAt ?? 'unknown date'}`);
  }
} catch (err) {
  console.warn(`WARNING: could not read resources/helplines.json: ${(err as Error).message}`);
}
process.exitCode = 0;
