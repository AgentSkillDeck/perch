/**
 * A small icon badge before each Den row heading, so a pane is easy to scan. Icons are matched by the heading's text,
 * so rows built later by the panes' scripts get one too (a MutationObserver). Rows without a match stay plain.
 */
export const ROW_ICONS: Readonly<Record<string, string>> = {
  'A line about them': '✏️',
  'A little halo': '😇',
  'Add a pet': '🐣',
  'Answer Claude Code from the bubble': '🙋',
  'At most': '🔢',
  Attention: '👀',
  Background: '🖼️',
  Banter: '💬',
  'Break reminders': '🧘',
  'Bring back': '↩️',
  'By asking': '🙋',
  Celebrate: '🎉',
  Channel: '📺',
  'Chase the cursor': '🖱️',
  'Chat commands': '⌨️',
  'Check for updates automatically': '🔄',
  Colour: '🎨',
  Cheeky: '😜',
  'Closest kind of pet': '🐾',
  'Copy a link': '🔗',
  Cuddly: '🤗',
  Energy: '⚡',
  'Favourite food': '🍗',
  'Favourite spot': '🛋️',
  'Favourite toy': '🧸',
  'Import a Codex pet': '📦',
  'Include the photo': '🖼️',
  'Keep a small copy of the photo': '📷',
  'Make one like my pet': '💛',
  'Their name': '🏷️',
  "They're no longer with us": '🌟',
  'Things they did': '📝',
  'Where they go': '🏡',
  'Community pets': '🌍',
  'Conversation mode': '🗣️',
  'Download updates automatically': '⬇️',
  Dressing: '🎩',
  Every: '⏱️',
  'Fall asleep after': '😴',
  From: '🕘',
  'From the menu bar': '📌',
  'Gentle mode': '🪶',
  Hemisphere: '🌏',
  'How often': '⏱️',
  "I've supported Perch ♥": '💖',
  'Keep a diary': '📔',
  'Kid-safe replies': '🧒',
  'Launch at login': '🚀',
  'Let the lyrebird copy your voice': '🪶',
  'Let the cockatoo copy your voice': '🦜',
  'Mic and camera alerts': '🎙️',
  Microphone: '🎤',
  Mischief: '😼',
  'Moderators only': '🛡️',
  'Guest pets': '🐣',
  'Guests on stream': '👋',
  Motion: '🌀',
  Name: '🏷️',
  'Notify me when an update is ready': '🔔',
  'Open a pet card': '📂',
  'Open chat with': '💬',
  'Other gestures': '👆',
  Paused: '⏸️',
  Perch: '🐾',
  Personality: '🎭',
  'Perch on windows (beta)': '🪟',
  'Pets folder': '📁',
  'Play together': '🤝',
  Provider: '🧠',
  Quality: '✨',
  'Quiet hours': '🌙',
  'Quiet mode': '🤫',
  'React to coding agents': '🤖',
  'Recording light': '🔴',
  Screen: '💻',
  'Seasonal events': '🎄',
  'Share my pet card': '💌',
  'Share your pet': '📤',
  Shimeji: '🧸',
  Shortcut: '⌘',
  'Show over full-screen apps': '🖥️',
  'Show support hints': '💬',
  'Shy in meetings': '🙈',
  Size: '📏',
  'Sleep when idle': '💤',
  'Smart replies': '💡',
  Sounds: '🔊',
  'Speech bubbles': '💭',
  'Speech model': '🗣️',
  Speed: '🏃',
  Status: '📶',
  'Streamer mode': '🎥',
  'Support Perch on Ko-fi': '☕',
  'System notification': '🔔',
  'System notifications': '🔔',
  'Tap does': '👆',
  'Thank-you card at milestones': '💝',
  'The pet’s voice': '🐤',
  'The window': '🪟',
  'To talk': '🎙️',
  'Too much': '🫨',
  'Get early test versions (beta)': '🧪',
  Updates: '🔄',
  Volume: '🎚️',
  'Walk around': '🚶',
  'What happened?': '🐞',
  Workday: '💼',
  'Your own pets': '🐾',
  'Your quips': '📝',
};

function decorate(label: HTMLElement): void {
  if (label.dataset.iconDone) return;
  const text = (label.firstChild?.nodeType === Node.TEXT_NODE ? label.firstChild.textContent : label.textContent)?.trim() ?? '';
  const icon = ROW_ICONS[text];
  label.dataset.iconDone = '1';
  if (!icon) return;
  const badge = document.createElement('span');
  badge.className = 'row-icon';
  badge.setAttribute('aria-hidden', 'true');
  badge.textContent = icon;
  label.prepend(badge);
}

/** Decorate the row headings under `root` now (the "Make one like my pet" sheet lives outside the panes). */
export function decorateRowLabels(root: ParentNode): void {
  root.querySelectorAll<HTMLElement>('.row .label').forEach(decorate);
}

export function installRowIcons(root: ParentNode = document): void {
  const sweep = (n: ParentNode) => n.querySelectorAll<HTMLElement>('.pane .row .label').forEach(decorate);
  sweep(root);
  const panes = document.getElementById('panes');
  if (!panes) return;
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      sweep(panes);
    });
  }).observe(panes, { childList: true, subtree: true });
}
