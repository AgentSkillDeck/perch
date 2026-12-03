/**
 * Flat 48×48 icons for the Den's Wardrobe grid, one per accessory (src/shared/wardrobe.ts). Static markup only (no
 * user data), so innerHTML is safe. Not-yet-found items reuse the same icon as a silhouette (CSS in settings.css).
 */
const BOW = (main: string, knot: string) =>
  `<path d="M24 24 L7 13 Q4 24 7 35 Z" fill="${main}"/><path d="M24 24 L41 13 Q44 24 41 35 Z" fill="${main}"/><circle cx="24" cy="24" r="5" fill="${knot}"/>`;

const HEART = (cx: number, cy: number, s: number, fill: string) =>
  `<path d="M${cx} ${cy + 7 * s} C ${cx - 11 * s} ${cy}, ${cx - 7 * s} ${cy - 8 * s}, ${cx} ${cy - 3 * s} C ${cx + 7 * s} ${cy - 8 * s}, ${cx + 11 * s} ${cy}, ${cx} ${cy + 7 * s} Z" fill="${fill}"/>`;

export const WARDROBE_ICONS: Readonly<Record<string, string>> = {
  'party-hat': `<path d="M24 7 L37 40 H11 Z" fill="#6fc3f7"/><path d="M17.5 25 H30.5 L31.8 28.5 H16.2 Z" fill="#ff8fb1"/><rect x="10" y="38" width="28" height="4" rx="2" fill="#ffd54f"/><circle cx="24" cy="7" r="4" fill="#ff8fb1"/>`,
  bandana: `<rect x="6" y="11" width="36" height="5" rx="2.5" fill="#d9443f"/><path d="M10 15 H38 L24 40 Z" fill="#d9443f"/><circle cx="20" cy="21" r="1.6" fill="#fff"/><circle cx="28" cy="21" r="1.6" fill="#fff"/><circle cx="24" cy="28" r="1.6" fill="#fff"/>`,
  sunglasses: `<rect x="5" y="17" width="16" height="13" rx="6" fill="#1c1d22" stroke="#7b8190" stroke-width="1.2"/><rect x="27" y="17" width="16" height="13" rx="6" fill="#1c1d22" stroke="#7b8190" stroke-width="1.2"/><rect x="20" y="19" width="8" height="3" fill="#1c1d22"/><path d="M8 20 L12 20" stroke="#6a6f7c" stroke-width="2" stroke-linecap="round"/><path d="M30 20 L34 20" stroke="#6a6f7c" stroke-width="2" stroke-linecap="round"/>`,
  bow: BOW('#ff7aa8', '#e0577f'),
  beanie: `<path d="M8 33 Q8 9 24 9 Q40 9 40 33 Z" fill="#5b8def"/><rect x="6" y="31" width="36" height="8" rx="4" fill="#3f6fd0"/><circle cx="24" cy="8" r="5" fill="#fff4e0" stroke="#e0d3bd" stroke-width="1"/>`,
  scarf: `<rect x="6" y="12" width="36" height="10" rx="5" fill="#e8574a"/><path d="M27 20 H35 L33 42 H25 Z" fill="#e8574a"/><rect x="25.6" y="34" width="8" height="3" fill="#fff1e0"/>`,
  'flower-crown': `<path d="M5 30 Q24 20 43 30" fill="none" stroke="#5aa64b" stroke-width="3" stroke-linecap="round"/><circle cx="10" cy="27" r="5" fill="#ff8fb1"/><circle cx="19" cy="23.5" r="5" fill="#ffd54f"/><circle cx="29" cy="23.5" r="5" fill="#b79cff"/><circle cx="38" cy="27" r="5" fill="#ff8fb1"/><circle cx="10" cy="27" r="1.8" fill="#ffb300"/><circle cx="19" cy="23.5" r="1.8" fill="#ff8a00"/><circle cx="29" cy="23.5" r="1.8" fill="#ffb300"/><circle cx="38" cy="27" r="1.8" fill="#ffb300"/>`,
  'round-specs': `<circle cx="14" cy="25" r="8" fill="#dff3ff" fill-opacity="0.5" stroke="#8a5a2b" stroke-width="2.6"/><circle cx="34" cy="25" r="8" fill="#dff3ff" fill-opacity="0.5" stroke="#8a5a2b" stroke-width="2.6"/><path d="M21 23 Q24 20 27 23" fill="none" stroke="#8a5a2b" stroke-width="2.4"/>`,
  'bell-collar': `<rect x="5" y="13" width="38" height="6" rx="3" fill="#d2344b"/><circle cx="24" cy="27" r="8" fill="#f2c14e"/><rect x="18.5" y="29" width="11" height="2" rx="1" fill="#5a4010"/><circle cx="24" cy="18.5" r="2.4" fill="none" stroke="#f2c14e" stroke-width="1.6"/>`,
  'chef-hat': `<rect x="13" y="28" width="22" height="12" rx="2" fill="#fafafa" stroke="#c9ccd3" stroke-width="1.2"/><circle cx="15" cy="21" r="7" fill="#fafafa" stroke="#c9ccd3" stroke-width="1.2"/><circle cx="33" cy="21" r="7" fill="#fafafa" stroke="#c9ccd3" stroke-width="1.2"/><circle cx="24" cy="16" r="9" fill="#fafafa" stroke="#c9ccd3" stroke-width="1.2"/><rect x="14" y="22" width="20" height="8" fill="#fafafa"/>`,
  headphones: `<path d="M9 30 V24 Q9 9 24 9 Q39 9 39 24 V30" fill="none" stroke="#2f3440" stroke-width="3.4" stroke-linecap="round"/><rect x="5" y="25" width="9" height="15" rx="4" fill="#ff7a59"/><rect x="34" y="25" width="9" height="15" rx="4" fill="#ff7a59"/>`,
  'tiny-crown': `<path d="M8 36 L6 16 L16 25 L24 11 L32 25 L42 16 L40 36 Z" fill="#f5c542"/><rect x="8" y="34" width="32" height="5" rx="1.5" fill="#e0a92a"/><circle cx="16" cy="31" r="2" fill="#e53950"/><circle cx="24" cy="31" r="2" fill="#3fa7f5"/><circle cx="32" cy="31" r="2" fill="#52c46b"/>`,
  'wizard-hat': `<path d="M14 38 L22 9 Q25 4 31 8 L27 12 L32 38 Z" fill="#3b3f8f"/><ellipse cx="23" cy="38.5" rx="18" ry="4" fill="#3b3f8f"/><path d="M22 22 l1.2 2.6 2.8 .3 -2.1 1.9 .6 2.8 -2.5 -1.4 -2.5 1.4 .6 -2.8 -2.1 -1.9 2.8 -.3 Z" fill="#ffd54f"/>`,
  'heart-pin': `<rect x="5" y="11" width="38" height="3.4" rx="1.7" fill="#ff9ab8"/>${HEART(24, 26, 1.45, '#e63e62')}`,
  'golden-bow': BOW('#f2c14e', '#ffe08a'),
  'kofi-cup-hat': `<path d="M11 15 H35 L32 40 H14 Z" fill="#fdfaf3" stroke="#c9ccd3" stroke-width="1.2"/><path d="M12.2 22 H33.8 L33 29 H13 Z" fill="#29abe0"/><path d="M35 19 Q42 19 41 25 Q40 31 33.5 30" fill="none" stroke="#c9ccd3" stroke-width="2.6"/><ellipse cx="23" cy="15" rx="12" ry="2.6" fill="#6b3f22"/>${HEART(23, 25.5, 0.45, '#ffffff')}`,
  halo: `<ellipse cx="24" cy="24" rx="16" ry="6" fill="none" stroke="#f5d56b" stroke-width="3.4"/><path d="M24 9 l1.6 3.4 3.7 .4 -2.8 2.5 .8 3.7 -3.3 -1.9 -3.3 1.9 .8 -3.7 -2.8 -2.5 3.7 -.4 Z" fill="#ffe9a3"/>`,
};

export function wardrobeIcon(id: string): string {
  return `<svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true">${WARDROBE_ICONS[id] ?? ''}</svg>`;
}
