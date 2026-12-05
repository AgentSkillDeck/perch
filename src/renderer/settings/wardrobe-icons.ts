/**
 * Flat 48×48 icons for the Den's Wardrobe grid, one per accessory (src/shared/wardrobe.ts). Static markup only (no
 * user data), so innerHTML is safe. Not-yet-found items reuse the same icon as a silhouette (CSS in settings.css).
 */
const BOW = (main: string, knot: string) =>
  `<path d="M24 24 L7 13 Q4 24 7 35 Z" fill="${main}"/><path d="M24 24 L41 13 Q44 24 41 35 Z" fill="${main}"/><circle cx="24" cy="24" r="5" fill="${knot}"/>`;

const HEART = (cx: number, cy: number, s: number, fill: string) =>
  `<path d="M${cx} ${cy + 7 * s} C ${cx - 11 * s} ${cy}, ${cx - 7 * s} ${cy - 8 * s}, ${cx} ${cy - 3 * s} C ${cx + 7 * s} ${cy - 8 * s}, ${cx + 11 * s} ${cy}, ${cx} ${cy + 7 * s} Z" fill="${fill}"/>`;

/** A five-pointed star's path, centred on (cx, cy), outer radius r. */
function star(cx: number, cy: number, r: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i / 10) * Math.PI * 2;
    const rr = i % 2 === 0 ? r : r * 0.48;
    pts.push(`${(cx + Math.cos(a) * rr).toFixed(1)} ${(cy + Math.sin(a) * rr).toFixed(1)}`);
  }
  return `M${pts.join(' L')} Z`;
}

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
  'bucket-hat': `<path d="M14 30 Q14 12 24 12 Q34 12 34 30 Z" fill="#e9c46a"/><path d="M5 31 Q24 24 43 31 Q42 37 24 37 Q6 37 5 31 Z" fill="#d4a943"/><rect x="14" y="25.5" width="20" height="3.5" fill="#2a9d8f"/>`,
  'gum-leaf': `<path d="M24 30 Q10 26 8 12 Q20 14 24 30 Z" fill="#7fa38a"/><path d="M24 30 Q38 28 41 14 Q28 15 24 30 Z" fill="#9bbfa4"/><path d="M24 30 L24 35" stroke="#6e4a2f" stroke-width="2"/><circle cx="24" cy="38" r="4.5" fill="#b07b4f"/><rect x="20.5" y="33" width="7" height="3" rx="1.2" fill="#6e4a2f"/>`,
  'heart-specs': `${HEART(14, 25, 1.3, '#ff6f9c')}${HEART(34, 25, 1.3, '#ff6f9c')}${HEART(14, 25, 0.85, '#ffd1e0')}${HEART(34, 25, 0.85, '#ffd1e0')}<path d="M21 21 Q24 18 27 21" fill="none" stroke="#ff6f9c" stroke-width="2.4"/>`,
  'bow-tie': `<rect x="5" y="11" width="38" height="3.4" rx="1.7" fill="#2b2d42"/><path d="M24 27 L9 18 V36 Z" fill="#c1121f"/><path d="M24 27 L39 18 V36 Z" fill="#c1121f"/><rect x="20.5" y="22.5" width="7" height="9" rx="2.5" fill="#8d0e18"/>`,
  'pilot-goggles': `<rect x="3" y="21" width="42" height="5" rx="2.5" fill="#6b4226"/><circle cx="15" cy="24" r="8.5" fill="#b8860b"/><circle cx="33" cy="24" r="8.5" fill="#b8860b"/><circle cx="15" cy="24" r="6" fill="#9ad1e8"/><circle cx="33" cy="24" r="6" fill="#9ad1e8"/><path d="M12 21 l3 -1.2" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/><path d="M30 21 l3 -1.2" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/>`,
  'opal-tiara': `<path d="M6 37 Q24 29 42 37" fill="none" stroke="#c9d1dc" stroke-width="3.4" stroke-linecap="round"/><path d="M11 34 L14 24 L19 31 L24 14 L29 31 L34 24 L37 34" fill="none" stroke="#c9d1dc" stroke-width="2.4" stroke-linejoin="round"/><ellipse cx="24" cy="24" rx="5" ry="6.5" fill="#7fd6e6"/><ellipse cx="23" cy="22.5" rx="3" ry="3.4" fill="#e7a3f0"/><circle cx="25.6" cy="26" r="1.8" fill="#8ee08a"/><circle cx="22" cy="25.5" r="1.2" fill="#ffd36b"/>`,
  'santa-hat': `<path d="M9 34 Q13 11 30 9 Q40 11 40 21 L35 20 Q31 16 28 18 L38 34 Z" fill="#d62828"/><rect x="6" y="32" width="36" height="8" rx="4" fill="#fafafa"/><circle cx="40" cy="22" r="4.5" fill="#fafafa"/>`,
  'pumpkin-hat': `<ellipse cx="24" cy="29" rx="17" ry="12" fill="#f28c28"/><path d="M24 17.5 Q19 29 24 40.5 M24 17.5 Q29 29 24 40.5" fill="none" stroke="#d26f12" stroke-width="1.6"/><path d="M14 20 Q10 29 14 38.5" fill="none" stroke="#d26f12" stroke-width="1.4"/><path d="M34 20 Q38 29 34 38.5" fill="none" stroke="#d26f12" stroke-width="1.4"/><rect x="22" y="9" width="4" height="9" rx="1.5" fill="#5b7a2e"/><path d="M26 12 Q33 8 35 13 Q30 15 26 13 Z" fill="#7fb04a"/>`,
  'acorn-cap': `<path d="M8 30 Q8 12 24 12 Q40 12 40 30 Z" fill="#8a5a2b"/><path d="M12 22 h4 M20 18 h4 M28 22 h4 M16 26 h4 M24 26 h4 M32 26 h4" stroke="#6e4320" stroke-width="1.8" stroke-linecap="round"/><rect x="6" y="28" width="36" height="6" rx="3" fill="#6e4320"/><path d="M24 12 Q25 6 29 5" fill="none" stroke="#5a3818" stroke-width="2.4" stroke-linecap="round"/>`,
  'daisy-chain': `<path d="M5 14 Q24 26 43 14" fill="none" stroke="#5aa64b" stroke-width="2.2"/>${[[11, 19], [24, 23], [37, 19]].map(([x, y]) => `<g transform="translate(${x} ${y})"><ellipse rx="2.6" ry="5.2" fill="#fff" stroke="#d8dde3" stroke-width=".6"/><ellipse rx="2.6" ry="5.2" fill="#fff" stroke="#d8dde3" stroke-width=".6" transform="rotate(60)"/><ellipse rx="2.6" ry="5.2" fill="#fff" stroke="#d8dde3" stroke-width=".6" transform="rotate(120)"/><circle r="2.4" fill="#f2b705"/></g>`).join('')}`,
  'starry-specs': `${[14, 34].map((cx) => `<path d="${star(cx, 25, 10)}" fill="#f5c542"/><path d="${star(cx, 25, 6.4)}" fill="#bfe3ff"/>`).join('')}<path d="M21 23 Q24 20 27 23" fill="none" stroke="#f5c542" stroke-width="2.4"/><path d="M39 13 l1 2.4 2.4 1 -2.4 1 -1 2.4 -1 -2.4 -2.4 -1 2.4 -1 Z" fill="#fff4b0"/>`,
  'heart-pin': `<rect x="5" y="11" width="38" height="3.4" rx="1.7" fill="#ff9ab8"/>${HEART(24, 26, 1.45, '#e63e62')}`,
  'golden-bow': BOW('#f2c14e', '#ffe08a'),
  'kofi-cup-hat': `<path d="M11 15 H35 L32 40 H14 Z" fill="#fdfaf3" stroke="#c9ccd3" stroke-width="1.2"/><path d="M12.2 22 H33.8 L33 29 H13 Z" fill="#29abe0"/><path d="M35 19 Q42 19 41 25 Q40 31 33.5 30" fill="none" stroke="#c9ccd3" stroke-width="2.6"/><ellipse cx="23" cy="15" rx="12" ry="2.6" fill="#6b3f22"/>${HEART(23, 25.5, 0.45, '#ffffff')}`,
  halo: `<ellipse cx="24" cy="24" rx="16" ry="6" fill="none" stroke="#f5d56b" stroke-width="3.4"/><path d="M24 9 l1.6 3.4 3.7 .4 -2.8 2.5 .8 3.7 -3.3 -1.9 -3.3 1.9 .8 -3.7 -2.8 -2.5 3.7 -.4 Z" fill="#ffe9a3"/>`,
};

export function wardrobeIcon(id: string): string {
  return `<svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true">${WARDROBE_ICONS[id] ?? ''}</svg>`;
}
