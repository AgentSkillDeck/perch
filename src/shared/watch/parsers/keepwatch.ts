/**
 * Parsers for the Keepwatch CLI JSON (`keepwatch status|privacy|security|agents --json`).
 * Tolerant: missing fields degrade to "unknown", never throw on shape.
 */
import { dedupeUsers } from '../app-names.js';
import type { AgentSession, BatteryInfo, PrivacyState, SecurityCheck } from '../types.js';

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [];
}
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export interface KeepwatchStatus {
  privacy: PrivacyState | null;
  battery: BatteryInfo | null;
  agents: string[];
  /** false when the JSON has no `agents` array (an older Keepwatch): "no agents" is then unknown, not empty */
  agentsKnown: boolean;
  /** macOS Low Power Mode (`power.lowPowerMode`), null when not reported */
  lowPowerMode: boolean | null;
  appRunning: boolean | null;
  version: string | null;
}

/** `keepwatch privacy --json` or the `privacy` object of `status`. */
export function parseKeepwatchPrivacy(input: string | unknown, now: number): PrivacyState | null {
  const d = typeof input === 'string' ? parseJson(input) : input;
  if (!isRecord(d)) return null;
  if (typeof d.micInUse !== 'boolean' && typeof d.cameraInUse !== 'boolean') return null;
  const micUsers = dedupeUsers(strings(d.micUsers));
  // Keepwatch reports camera use but not (yet) which app; `cameraUsers` may be added later.
  const cameraUsers = dedupeUsers(strings(d.cameraUsers));
  return {
    micInUse: d.micInUse === true,
    cameraInUse: d.cameraInUse === true,
    micUsers,
    cameraUsers,
    micMuted: typeof d.micMuted === 'boolean' ? d.micMuted : null,
    at: now,
  };
}

const THERMALS = new Set(['nominal', 'fair', 'serious', 'critical']);

export function parseKeepwatchPower(input: unknown): BatteryInfo | null {
  if (!isRecord(input)) return null;
  const thermal = typeof input.thermal === 'string' && THERMALS.has(input.thermal) ? (input.thermal as BatteryInfo['thermal']) : 'unknown';
  const percent = typeof input.batteryPercent === 'number' && Number.isFinite(input.batteryPercent) ? Math.max(0, Math.min(100, Math.round(input.batteryPercent))) : null;
  return {
    percent,
    charging: typeof input.charging === 'boolean' ? input.charging : null,
    onBattery: typeof input.onBattery === 'boolean' ? input.onBattery : null,
    thermal,
  };
}

/** `keepwatch status --json`. */
export function parseKeepwatchStatus(text: string, now: number): KeepwatchStatus | null {
  const d = parseJson(text);
  if (!isRecord(d)) return null;
  return {
    privacy: parseKeepwatchPrivacy(d.privacy, now),
    battery: parseKeepwatchPower(d.power),
    agents: strings(d.agents),
    agentsKnown: Array.isArray(d.agents),
    lowPowerMode: isRecord(d.power) && typeof d.power.lowPowerMode === 'boolean' ? d.power.lowPowerMode : null,
    appRunning: typeof d.appRunning === 'boolean' ? d.appRunning : null,
    version: typeof d.version === 'string' ? d.version : null,
  };
}

/** `keepwatch security --json`: an array of {check, ok, state}. */
export function parseKeepwatchSecurity(text: string): SecurityCheck[] {
  const d = parseJson(text);
  if (!Array.isArray(d)) return [];
  const out: SecurityCheck[] = [];
  for (const item of d) {
    if (!isRecord(item) || typeof item.check !== 'string' || typeof item.ok !== 'boolean') continue;
    out.push({ check: item.check, ok: item.ok, state: typeof item.state === 'string' ? item.state : '' });
  }
  return out;
}

/** `keepwatch agents --json`: an array of sessions. */
export function parseKeepwatchAgents(text: string): AgentSession[] {
  const d = parseJson(text);
  if (!Array.isArray(d)) return [];
  const out: AgentSession[] = [];
  for (const item of d) {
    if (!isRecord(item) || typeof item.agent !== 'string' || typeof item.pid !== 'number') continue;
    const s: AgentSession = { agent: item.agent, pid: item.pid, activity: item.activity === 'working' ? 'working' : 'idle' };
    if (typeof item.folder === 'string') s.folder = item.folder;
    if (typeof item.title === 'string') s.title = item.title;
    if (typeof item.started === 'string') s.started = item.started;
    out.push(s);
  }
  return out;
}
