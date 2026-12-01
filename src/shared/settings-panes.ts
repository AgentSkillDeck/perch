/** The Settings window's sidebar (System Settings style): one pane at a time. Shared by the renderer, the tray's deep links and main. */
export interface SettingsPane {
  id: string;
  label: string;
  /** a short line under the pane title */
  blurb: string;
}

export const SETTINGS_PANES: readonly SettingsPane[] = [
  { id: 'pet', label: 'Pet', blurb: 'Who sits on your desktop, in which colour, and what it is called.' },
  { id: 'tricks', label: 'Tricks & Tap', blurb: 'What a tap does, and which tricks the random pick can choose.' },
  { id: 'relief', label: 'Stress relief', blurb: 'How rough the play gets, reminders to stretch, and motion.' },
  { id: 'feeding', label: 'Feeding', blurb: 'Treats, favourites and the food coma.' },
  { id: 'chat', label: 'Chat & Voice', blurb: 'Talking to the pet by keyboard or microphone, and how it talks back.' },
  { id: 'brain', label: 'AI brain', blurb: 'Smart replies through an AI tool already on this computer.' },
  { id: 'agents', label: 'Coding agents', blurb: 'Reactions to Claude Code, Codex, Gemini and friends working in a terminal.' },
  { id: 'privacy', label: 'Privacy & btw', blurb: 'Mic and camera alerts, shy mode in meetings, and the odd useful aside.' },
  { id: 'sounds', label: 'Sounds', blurb: 'Recorded animal clips and synthesised effects.' },
  { id: 'behaviour', label: 'Behaviour & Quiet hours', blurb: 'Walking, sleeping, size and speed, and when to stay quiet.' },
  { id: 'about', label: 'About', blurb: 'Version, launch at login and where things live on disk.' },
];

export const DEFAULT_PANE = 'pet';

export function isSettingsPane(id: unknown): id is string {
  return typeof id === 'string' && SETTINGS_PANES.some((p) => p.id === id);
}
