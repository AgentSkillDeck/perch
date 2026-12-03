/**
 * The Den's sidebar (System Settings style): one pane at a time. The Den replaced the Settings window; the pane ids
 * stayed the same so old deep links keep working. Shared by the renderer, the tray's deep links and main.
 */
export interface SettingsPane {
  id: string;
  label: string;
  /** a short line under the pane title */
  blurb: string;
}

export const SETTINGS_PANES: readonly SettingsPane[] = [
  { id: 'home', label: 'Home', blurb: 'How your pet is doing today.' },
  { id: 'scrapbook', label: 'Scrapbook', blurb: 'Photos, clips and little milestones, and your year together on one card.' },
  { id: 'pet', label: 'Pet', blurb: 'Who sits on your desktop, in which colour, and what it is called.' },
  { id: 'gallery', label: 'Gallery', blurb: 'Pets made by the Perch community. Nothing is downloaded until you ask.' },
  { id: 'pets', label: 'Pets', blurb: 'Everyone in the household: add a second pet, rename, resize, send one home or bring it back.' },
  { id: 'wardrobe', label: 'Wardrobe', blurb: 'Hats and little things your pets find for you as you spend time together.' },
  { id: 'tricks', label: 'Tricks & Tap', blurb: 'What a tap does, and which tricks the random pick can choose.' },
  { id: 'relief', label: 'Stress relief', blurb: 'How rough the play gets, reminders to stretch, and motion.' },
  { id: 'feeding', label: 'Feeding', blurb: 'Treats, favourites and the food coma.' },
  { id: 'chat', label: 'Chat & Voice', blurb: 'Talking to the pet by keyboard or microphone, and how it talks back.' },
  { id: 'brain', label: 'AI brain', blurb: 'Smart replies through an AI tool already on this computer.' },
  { id: 'agents', label: 'Coding agents', blurb: 'Reactions to Claude Code, Codex, Gemini and friends working in a terminal.' },
  { id: 'privacy', label: 'Privacy & btw', blurb: 'Mic and camera alerts, shy mode in meetings, and the odd useful aside.' },
  { id: 'stream', label: 'Streaming', blurb: 'Put your pet on stream with OBS, and let Twitch chat send treats.' },
  { id: 'sounds', label: 'Sounds', blurb: 'Recorded animal clips and synthesised effects.' },
  { id: 'behaviour', label: 'Behaviour & Quiet hours', blurb: 'Walking, sleeping, size and speed, and when to stay quiet.' },
  { id: 'menubar', label: 'Menu bar', blurb: 'What the menu-bar popover shows. The order stays the same.' },
  { id: 'report', label: 'Report a bug', blurb: 'Something wrong? Tell us what happened. You see everything before it is sent.' },
  { id: 'support', label: 'Support Perch', blurb: 'Thank you for being here.' },
  { id: 'about', label: 'About', blurb: 'Version, updates, launch at login and where things live on disk.' },
];

export const DEFAULT_PANE = 'home';

/** The sidebar's collapsible groups. Every pane is in exactly one (a test checks this). */
export interface NavGroup {
  id: string;
  label: string;
  panes: readonly string[];
  /** open on first run */
  open: boolean;
}
export const NAV_GROUPS: readonly NavGroup[] = [
  { id: 'pet', label: 'Your pet', panes: ['home', 'scrapbook', 'pet', 'pets', 'wardrobe', 'gallery'], open: true },
  { id: 'play', label: 'Play & care', panes: ['tricks', 'relief', 'feeding'], open: false },
  { id: 'talk', label: 'Talk & smarts', panes: ['chat', 'brain', 'agents'], open: false },
  { id: 'settings', label: 'Settings', panes: ['behaviour', 'sounds', 'privacy', 'stream', 'menubar'], open: false },
  { id: 'help', label: 'Help & thanks', panes: ['report', 'support', 'about'], open: true },
];

export function navGroupOf(pane: string): NavGroup | undefined {
  return NAV_GROUPS.find((g) => g.panes.includes(pane));
}

export function isSettingsPane(id: unknown): id is string {
  return typeof id === 'string' && SETTINGS_PANES.some((p) => p.id === id);
}

/**
 * Old and alternative names used by deep links (tray submenus, the overlay's mic note, docs, other agents) for a Den
 * pane. Pane ids map to themselves.
 */
export const DEEP_LINK_ALIASES: Readonly<Record<string, string>> = {
  settings: 'home',
  den: 'home',
  general: 'home',
  size: 'behaviour',
  speed: 'behaviour',
  quality: 'behaviour',
  quiet: 'behaviour',
  tap: 'tricks',
  feed: 'feeding',
  voice: 'chat',
  mic: 'chat',
  watch: 'privacy',
  btw: 'privacy',
  streaming: 'stream',
  streamer: 'stream',
  obs: 'stream',
  twitch: 'stream',
  menu: 'menubar',
  popover: 'menubar',
  updates: 'about',
  photos: 'scrapbook',
  year: 'scrapbook',
  shimeji: 'pet',
  community: 'gallery',
  login: 'about',
  bug: 'report',
  bugs: 'report',
  feedback: 'report',
  donate: 'support',
  kofi: 'support',
  thanks: 'support',
  hats: 'wardrobe',
  accessories: 'wardrobe',
};

/** The pane a deep link opens: a pane id, a known alias, or null for no / unknown link (the last used pane). */
export function paneForDeepLink(link: unknown): string | null {
  if (typeof link !== 'string') return null;
  const id = link.trim().toLowerCase();
  if (isSettingsPane(id)) return id;
  return DEEP_LINK_ALIASES[id] ?? null;
}
