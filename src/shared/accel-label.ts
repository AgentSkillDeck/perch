/**
 * An Electron accelerator ("Control+Alt+T") as people read it on their OS: "⌃⌥T" on macOS (as the menu bar and the
 * popover already show ⌃⌥P), "Ctrl+Alt+T" elsewhere.
 */
const MAC: Record<string, string> = { control: '⌃', ctrl: '⌃', alt: '⌥', option: '⌥', shift: '⇧', command: '⌘', cmd: '⌘', commandorcontrol: '⌘', cmdorctrl: '⌘', super: '⌘', meta: '⌘' };
const OTHER: Record<string, string> = { control: 'Ctrl', ctrl: 'Ctrl', alt: 'Alt', option: 'Alt', shift: 'Shift', command: 'Win', cmd: 'Win', commandorcontrol: 'Ctrl', cmdorctrl: 'Ctrl', super: 'Win', meta: 'Win' };

export function accelLabel(accel: string, platform: string): string {
  const parts = accel.split('+').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return '';
  const key = parts.pop()!;
  const keyLabel = key.length === 1 ? key.toUpperCase() : key;
  if (platform === 'darwin') return parts.map((m) => MAC[m.toLowerCase()] ?? m).join('') + keyLabel;
  return [...parts.map((m) => OTHER[m.toLowerCase()] ?? m), keyLabel].join('+');
}
