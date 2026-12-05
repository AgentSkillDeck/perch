/**
 * The parts of the menu-bar popover (Keepwatch's MenuSection, ported). The user picks which ones show in the Den's
 * "Menu bar" pane; the order is fixed so the popover always reads the same way. An empty choice is valid (a
 * status-only popover). Pure.
 */
export const MENU_SECTION_IDS = ['focus', 'play', 'pet', 'sound', 'replies', 'agents', 'privacy'] as const;
export type MenuSectionId = (typeof MENU_SECTION_IDS)[number];

export interface MenuSectionDef {
  id: MenuSectionId;
  /** small-caps eyebrow in the popover */
  title: string;
  /** the label in the Den's Menu bar pane */
  label: string;
  /** one line of help behind the ⓘ toggle */
  info: string;
  defaultOn: boolean;
}

export const MENU_SECTIONS: readonly MenuSectionDef[] = [
  // opt-in (off by default): nothing about focus shows until it is turned on in the Den's Menu bar pane
  { id: 'focus', title: 'Focus together', label: 'Focus together', info: 'Your pet works quietly beside you, then cheers when you finish.', defaultOn: false },
  { id: 'play', title: 'Play', label: 'Play', info: 'Talk, feed, tricks and more.', defaultOn: true },
  { id: 'pet', title: 'Pet', label: 'Pet and colour', info: 'Switch pets and colours.', defaultOn: true },
  { id: 'sound', title: 'Sound & quiet', label: 'Sound and quiet', info: 'Pet sounds and Quiet mode.', defaultOn: true },
  { id: 'replies', title: 'Smart replies', label: 'Smart replies', info: 'Replies from your own AI tool.', defaultOn: false },
  { id: 'agents', title: 'Coding agents', label: 'Coding agents', info: 'Coding agent status; nothing leaves this computer.', defaultOn: false },
  { id: 'privacy', title: 'Privacy', label: 'Privacy (mic and camera)', info: 'Shows when the mic or camera is live.', defaultOn: false },
];

export const DEFAULT_MENU_SECTIONS: readonly MenuSectionId[] = MENU_SECTIONS.filter((s) => s.defaultOn).map((s) => s.id);

export function isMenuSectionId(v: unknown): v is MenuSectionId {
  return typeof v === 'string' && (MENU_SECTION_IDS as readonly string[]).includes(v);
}

/**
 * The saved choice: known ids only, no repeats, canonical order. A missing value (never chosen) means the defaults;
 * an empty list is kept.
 */
export function menuSelection(saved: unknown): MenuSectionId[] {
  if (!Array.isArray(saved)) return [...DEFAULT_MENU_SECTIONS];
  const chosen = new Set(saved.filter(isMenuSectionId));
  return MENU_SECTION_IDS.filter((id) => chosen.has(id));
}

export function toggleMenuSection(id: MenuSectionId, selection: readonly MenuSectionId[]): MenuSectionId[] {
  const chosen = new Set(selection);
  if (chosen.has(id)) chosen.delete(id);
  else chosen.add(id);
  return MENU_SECTION_IDS.filter((x) => chosen.has(x));
}
