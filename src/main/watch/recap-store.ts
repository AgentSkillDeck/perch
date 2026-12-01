/**
 * Tiny daily JSON for the agent recap (userData/watch-agents.json). Atomic
 * write via a temp file. One day's totals only; nothing is sent anywhere.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { sanitizeDailyStats, type DailyAgentStats } from '../../shared/watch/agent-recap.js';

export class RecapStore {
  private lastJson = '';
  constructor(private readonly file: string) {}

  load(): DailyAgentStats | null {
    if (!existsSync(this.file)) return null;
    try {
      return sanitizeDailyStats(JSON.parse(readFileSync(this.file, 'utf8')));
    } catch {
      return null;
    }
  }

  save(stats: DailyAgentStats): void {
    const json = JSON.stringify(stats);
    if (json === this.lastJson) return;
    try {
      mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, json, 'utf8');
      renameSync(tmp, this.file);
      this.lastJson = json;
    } catch (err) {
      console.warn('[perch:watch] recap not saved:', (err as Error).message);
    }
  }
}
