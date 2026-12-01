/**
 * Watch module types (privacy alerts + "btw" infos). Pure; shared by main and tests.
 *
 * Everything here is read locally: process names, registry keys, pactl output,
 * keepwatch output. Nothing leaves the machine.
 */

export type WatchPlatform = 'darwin' | 'win32' | 'linux';

/** One app holding a device. `id` is the raw bundle id / registry key / process name. */
export interface DeviceUser {
  id: string;
  /** Friendly name (Chrome, Zoom, Teams…). Falls back to a cleaned-up id. */
  name: string;
}

export interface PrivacyState {
  micInUse: boolean;
  cameraInUse: boolean;
  micUsers: DeviceUser[];
  cameraUsers: DeviceUser[];
  /** null when the platform cannot tell. */
  micMuted: boolean | null;
  /** Sampled at (ms epoch). */
  at: number;
}

export type PrivacyAvailability =
  | { kind: 'ok' }
  | { kind: 'unavailable'; reason: 'no-keepwatch' | 'no-pactl' | 'no-reg' | 'unsupported' | 'error'; detail?: string };

export interface BatteryInfo {
  /** 0..100, or null when unknown (desktops). */
  percent: number | null;
  charging: boolean | null;
  onBattery: boolean | null;
  thermal: 'nominal' | 'fair' | 'serious' | 'critical' | 'unknown';
}

export interface AgentSession {
  agent: string;
  pid: number;
  activity: 'working' | 'idle';
  folder?: string;
  title?: string;
  /** ISO date */
  started?: string;
}

export interface SecurityCheck {
  check: string;
  ok: boolean;
  state: string;
}

export const BTW_KINDS = ['battery', 'longSession', 'agentRecap', 'security', 'facts', 'timeOfDay'] as const;
export type BtwKind = (typeof BTW_KINDS)[number];

export const BTW_FREQUENCIES = ['off', 'rare', 'normal'] as const;
export type BtwFrequency = (typeof BTW_FREQUENCIES)[number];

/**
 * Trigger ids used by design/watch/seed-lines.json. These are deliberately not
 * added to the behaviour vocabulary's `Trigger` union: the watch keeps its own
 * small pool and picker (see lines.ts), so the species seed packs stay untouched.
 */
export const WATCH_TRIGGERS = [
  'micOn',
  'micOff',
  'cameraOn',
  'cameraOnKid',
  'screenShare',
  'battery20',
  'battery10',
  'batteryFull',
  'thermal',
  'longSession',
  'agentRecap',
  'securityFirewall',
  'securityFileVault',
  'morning',
  'wrapUp',
  'perchTip',
  'fact',
  'keepwatchTip',
] as const;
export type WatchTrigger = (typeof WATCH_TRIGGERS)[number];

export interface WatchLine {
  id: string;
  trigger: WatchTrigger;
  /** species id or 'any' */
  species: string;
  say: string;
  /** optional rig anim / trick hint for the controller */
  action?: string;
  emoji?: string[];
}

/** A pet-facing message: the controller feeds `text` to its bubble. */
export interface PetMessage {
  text: string;
  action?: string;
  emoji?: string[];
}

export type WatchEvent =
  | { type: 'privacyStatus'; availability: PrivacyAvailability; platform: WatchPlatform }
  | { type: 'micOn'; app: string; apps: DeviceUser[]; message: PetMessage; notify: NotifyPayload | null }
  | { type: 'micOff' }
  | { type: 'cameraOn'; app: string; apps: DeviceUser[]; message: PetMessage; notify: NotifyPayload | null }
  | { type: 'cameraOff' }
  | { type: 'screenShareLikely'; on: boolean; app: string | null }
  /** Tiny red dot while the mic or camera stays on (recording-light setting). */
  | { type: 'recordingLight'; on: boolean }
  /** Shy mode: hide (walk off-screen, no sounds, no bubbles) or come back. */
  | { type: 'shy'; on: boolean; reason: 'camera' | 'screenShare' | null }
  /** One-time tip when Keepwatch is missing on macOS. */
  | { type: 'tip'; id: 'installKeepwatch'; message: PetMessage; url: string }
  | { type: 'btw'; kind: BtwKind; trigger: WatchTrigger; message: PetMessage; url?: string; dismissible: true }
  | { type: 'error'; scope: string; message: string };

export type WatchEventType = WatchEvent['type'];

export interface NotifyPayload {
  title: string;
  body: string;
  /** Deep link to the OS privacy settings page for this device. */
  settingsUrl: string;
  actionLabel: 'Open privacy settings';
}

/** Minimal shape of the shell runner. Always execFile-style: a binary and an args array, no shell. */
export interface ExecResult {
  stdout: string;
  stderr: string;
  /** exit code; null when the tool is missing or the run was killed (see `timedOut`) */
  code: number | null;
  /** the run hit its timeout and was killed: a slow tool, not a missing one (review M20) */
  timedOut?: boolean;
}
export type Exec = (cmd: string, args: string[], opts: { timeoutMs: number; env?: Record<string, string | undefined> }) => Promise<ExecResult>;
