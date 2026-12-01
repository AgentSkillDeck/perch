#!/usr/bin/env node
// Perch brand generator. Writes every SVG, PNG, ICO and ICNS in assets/brand/.
// Run from the repo root:  node assets/brand/source/build.js
// Needs: sharp (already in node_modules), macOS `iconutil` for icon.icns (skipped if missing),
// and Google Chrome for og-image.png (falls back to sharp if Chrome is missing).
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');
const { createRequire } = require('module');

const OUT = path.resolve(__dirname, '..');
const ROOT = path.resolve(OUT, '..', '..');
const sharp = createRequire(path.join(ROOT, 'package.json'))('sharp');

// ---------------------------------------------------------------------------
// Palette
const C = {
  ink: '#0B0F17', // house ink (agentskilldeck.github.io --ink)
  paper: '#F3F4F6', // house card / light text
  apricot: '#FF9446', // the pet
  apricotLight: '#FFD3A1',
  apricotDeep: '#E2672B',
  cream: '#FFF1DE', // the ledge
  creamDeep: '#E9BE8E',
  blush: '#FF8296',
  dusk1: '#4B3A8F', // tile gradient
  dusk2: '#2A1F61',
  dusk3: '#150F37',
  spark: '#FFB224', // house spark
  suit: '#BE3455', // Perch suit / accent on light (rose)
  suitDark: '#FF8FA6', // Perch accent on dark
  eye: '#24140C',
};

// ---------------------------------------------------------------------------
// Geometry, 64-unit grid. Even numbers on purpose: at 32 px every straight edge lands on a pixel.
const G = {
  body: 'M16 46 C15.6 36 18 29 22 25.2 L20.6 12.4 Q20.5 10.2 22.3 11.4 L29.2 16.8 Q32 16.1 34.8 16.8 L41.7 11.4 Q43.5 10.2 43.4 12.4 L42 25.2 C46 29 48.4 36 48 46 Z',
  eyeHoles: 'M24 33 a2 3 0 1 0 4 0 a2 3 0 1 0 -4 0 Z M36 33 a2 3 0 1 0 4 0 a2 3 0 1 0 -4 0 Z',
  // icon-only body: same outline with a rounded base that settles onto the ledge
  bodyIcon: 'M16 44.6 C15.7 35.6 18 29 22 25.2 L20.6 12.4 Q20.5 10.2 22.3 11.4 L29.2 16.8 Q32 16.1 34.8 16.8 L41.7 11.4 Q43.5 10.2 43.4 12.4 L42 25.2 C46 29 48.3 35.6 48 44.6 C47.9 46.6 46.6 47.4 44.2 47.4 L19.8 47.4 C17.4 47.4 16.1 46.6 16 44.6 Z',
  tail: 'M46.4 40 C52.6 39.6 55 43.5 55 48.5 C55 53 56.4 55.6 59.4 55.2',
  ledge: { x: 4, y: 46, w: 44, h: 6, r: 3 },
};
// 16 px master, drawn on the 16 grid: 1 px eyes, 2 px ledge, 1 px tail, 2 px gap between ledge and tail.
const G16 = {
  body: 'M3 12 C3 9.6 3.4 8 4.3 7 L3.9 3.1 Q3.85 2.4 4.4 2.8 L6.4 4.4 Q7 4.25 7.6 4.4 L9.6 2.8 Q10.15 2.4 10.1 3.1 L9.7 7 C10.6 8 11 9.6 11 12 Z',
  eyeHoles: 'M5 8 h1 v2 h-1 Z M8 8 h1 v2 h-1 Z',
  tail: 'M10.8 9.5 C12.8 9.5 13.5 10.4 13.5 12 V13.6 C13.5 14.4 14 14.5 15 14.5',
  tailShort: 'M10.8 9.5 C12.8 9.5 13.5 10.4 13.5 12 V13.8',
};

// 24 px master (also cropped 1:1 to 22 px): 2x3 px eyes, 2 px ledge, 2 px tail, 2 px gap.
const G24 = {
  body: 'M6 17.6 C5.85 13.5 6.75 10.9 8.25 9.45 L7.75 4.65 Q7.7 3.8 8.35 4.25 L10.95 6.3 Q12 6.05 13.05 6.3 L15.65 4.25 Q16.3 3.8 16.25 4.65 L15.75 9.45 C17.25 10.9 18.15 13.5 18 17.6 Z',
  eyeHoles: 'M9 11 h2 v3 h-2 Z M13 11 h2 v3 h-2 Z',
  tail: 'M17 14.6 C19.6 14.5 21 15.5 21 17.5 V19.4 C21 20.4 21.4 21 22.2 21',
};

const svg = (vb, body, extra = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}"${extra}>\n${body}\n</svg>\n`;

// One-colour silhouette (eyes are real holes). Used for the tray icons and mark-mono.svg.
const mono64 = (fill) => svg('0 0 64 64', `  <path fill="${fill}" fill-rule="evenodd" d="${G.body.replace('M16 46', 'M16 48').replace('48 46 Z', '48 48 Z')} ${G.eyeHoles}"/>
  <path d="${G.tail}" fill="none" stroke="${fill}" stroke-width="3.6" stroke-linecap="round"/>
  <rect x="${G.ledge.x}" y="${G.ledge.y}" width="${G.ledge.w}" height="${G.ledge.h}" rx="${G.ledge.r}" fill="${fill}"/>`);
const mono24 = (fill, vb = '0 0 24 24') => svg(vb, `  <path fill="${fill}" fill-rule="evenodd" d="${G24.body} ${G24.eyeHoles}"/>
  <rect x="1" y="17" width="17" height="2" rx="1" fill="${fill}"/>
  <path d="${G24.tail}" fill="none" stroke="${fill}" stroke-width="2" stroke-linecap="round"/>`);
const mono16 = (fill) => svg('0 0 16 16', `  <path fill="${fill}" fill-rule="evenodd" d="${G16.body} ${G16.eyeHoles}"/>
  <rect x="0" y="12" width="12" height="2" rx="1" fill="${fill}"/>
  <path d="${G16.tail}" fill="none" stroke="${fill}" stroke-width="1" stroke-linecap="round"/>`);

// Flat colour mark: apricot pet, ink eyes, ledge in ink (light bg) or paper (dark bg).
const markGroup = (ledge, id) => `  <g>
    <path d="${G.tail}" fill="none" stroke="${C.apricotDeep}" stroke-width="3.6" stroke-linecap="round"/>
    <path d="${G.body}" fill="${C.apricot}"/>
    <path d="M20.6 12.4 L29.2 16.8 L22 25.2 Z M43.4 12.4 L34.8 16.8 L42 25.2 Z" fill="${C.apricot}"/>
    <path d="${G.eyeHoles}" fill="${C.ink}"/>
    <ellipse cx="21.6" cy="37.4" rx="2.4" ry="1.4" fill="${C.blush}" opacity="0.7"/>
    <ellipse cx="42.4" cy="37.4" rx="2.4" ry="1.4" fill="${C.blush}" opacity="0.7"/>
    <rect x="${G.ledge.x}" y="${G.ledge.y}" width="${G.ledge.w}" height="${G.ledge.h}" rx="${G.ledge.r}" fill="${ledge}"/>
  </g>`;
const markSvg = (ledge, label = true) =>
  svg('0 0 64 64', `  <!-- Perch mark: a round pet perched on a ledge, tail hanging off the end. Original artwork. -->\n${markGroup(ledge)}`,
    label ? ' width="64" height="64" role="img" aria-label="Perch"' : '');

// ---------------------------------------------------------------------------
// App icon, 1024 canvas. The pet is the 64-grid geometry scaled x11 at (116,156).
function iconSvg({ id = 'i', shadow = true, viewBox = '0 0 1024 1024' } = {}) {
  const p = (n) => `${n}${id}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="1024" height="1024">
  <!-- Perch app icon. Original artwork. A toy-like pet perched on a ledge at dusk. -->
  <defs>
    <linearGradient id="${p('tile')}" x1="0.2" y1="0" x2="0.8" y2="1">
      <stop offset="0" stop-color="${C.dusk1}"/>
      <stop offset="0.55" stop-color="${C.dusk2}"/>
      <stop offset="1" stop-color="${C.dusk3}"/>
    </linearGradient>
    <radialGradient id="${p('glow')}" cx="0.45" cy="0.47" r="0.5">
      <stop offset="0" stop-color="${C.spark}" stop-opacity="0.42"/>
      <stop offset="0.55" stop-color="#FF7A45" stop-opacity="0.12"/>
      <stop offset="1" stop-color="#FF7A45" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="${p('fur')}" cx="0.36" cy="0.3" r="0.8">
      <stop offset="0" stop-color="#FFE2BF"/>
      <stop offset="0.3" stop-color="#FFAE68"/>
      <stop offset="0.72" stop-color="${C.apricot}"/>
      <stop offset="1" stop-color="${C.apricotDeep}"/>
    </radialGradient>
    <linearGradient id="${p('bounce')}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0.6" stop-color="#FFF1DE" stop-opacity="0"/>
      <stop offset="1" stop-color="#FFF1DE" stop-opacity="0.35"/>
    </linearGradient>
    <linearGradient id="${p('ear')}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#FF9DB0"/>
      <stop offset="1" stop-color="#FF7F95"/>
    </linearGradient>
    <linearGradient id="${p('tailg')}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#F98A44"/>
      <stop offset="1" stop-color="#D95E26"/>
    </linearGradient>
    <linearGradient id="${p('top')}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#FFF8EE"/>
      <stop offset="1" stop-color="#F7DDBA"/>
    </linearGradient>
    <linearGradient id="${p('front')}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#E8B47E"/>
      <stop offset="1" stop-color="#C47D46"/>
    </linearGradient>
    <clipPath id="${p('tileClip')}"><rect x="100" y="100" width="824" height="824" rx="186"/></clipPath>
    <clipPath id="${p('bodyClip')}"><path d="${G.bodyIcon}"/></clipPath>
    <radialGradient id="${p('sparkGlow')}"><stop offset="0" stop-color="${C.spark}" stop-opacity="0.35"/><stop offset="1" stop-color="${C.spark}" stop-opacity="0"/></radialGradient>
    <filter id="${p('blur18')}" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="18"/></filter>
    <filter id="${p('blur10')}" x="-30%" y="-60%" width="160%" height="220%"><feGaussianBlur stdDeviation="10"/></filter>
    <filter id="${p('soft')}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="0.9"/></filter>
    <filter id="${p('soft2')}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="0.35"/></filter>
  </defs>
${shadow ? `
  <!-- drop shadow under the tile -->
  <rect x="112" y="124" width="800" height="800" rx="180" fill="#000" opacity="0.32" filter="url(#${p('blur18')})"/>` : ''}

  <!-- tile -->
  <rect x="100" y="100" width="824" height="824" rx="186" fill="url(#${p('tile')})"/>
  <rect x="100" y="100" width="824" height="824" rx="186" fill="url(#${p('glow')})"/>

  <!-- sparks (the AgentSkillDeck spark, twice) -->
  <path d="M780 232 L789 263 L820 272 L789 281 L780 312 L771 281 L740 272 L771 263 Z" fill="#FFD27A"/>
  <circle cx="780" cy="272" r="64" fill="url(#${p('sparkGlow')})"/>
  <path d="M706 186 L710.5 200.5 L725 205 L710.5 209.5 L706 224 L701.5 209.5 L687 205 L701.5 200.5 Z" fill="#FFE3A8" opacity="0.85"/>

  <g clip-path="url(#${p('tileClip')})">
    <!-- ledge: shadow, front face, top face -->
    <rect x="40" y="700" width="660" height="70" rx="30" fill="#05030F" opacity="0.55" filter="url(#${p('blur18')})"/>
    <rect x="40" y="650" width="634" height="86" rx="28" fill="url(#${p('front')})"/>
    <rect x="40" y="640" width="634" height="48" rx="24" fill="url(#${p('top')})"/>
    <rect x="40" y="684" width="634" height="4" fill="#FFFFFF" opacity="0.35"/>
  </g>

  <!-- contact shadow -->
  <ellipse cx="468" cy="676" rx="178" ry="14" fill="#6B3A1C" opacity="0.55" filter="url(#${p('blur10')})"/>

  <g transform="translate(116 156) scale(11)">
    <!-- tail, behind the body -->
    <path d="${G.tail}" fill="none" stroke="url(#${p('tailg')})" stroke-width="3.6" stroke-linecap="round"/>
    <!-- body -->
    <path d="${G.bodyIcon}" fill="url(#${p('fur')})"/>
    <path d="${G.bodyIcon}" fill="url(#${p('bounce')})"/>
    <g clip-path="url(#${p('bodyClip')})">
      <!-- inner ears -->
      <path d="M22.3 14.6 L27.6 18.1 L23.2 22.8 Z" fill="url(#${p('ear')})" stroke="url(#${p('ear')})" stroke-width="0.8" stroke-linejoin="round"/>
      <path d="M41.7 14.6 L36.4 18.1 L40.8 22.8 Z" fill="url(#${p('ear')})" stroke="url(#${p('ear')})" stroke-width="0.8" stroke-linejoin="round"/>
      <!-- belly -->
      <ellipse cx="32" cy="44" rx="9.5" ry="6.5" fill="#FFE6C8" opacity="0.75" filter="url(#${p('soft')})"/>
      <!-- rim shade on the right flank -->
      <path d="M44 26 C49 32 50 40 49 47 L45 47 C46 39 45 32 42 27 Z" fill="#C4511C" opacity="0.28" filter="url(#${p('soft')})"/>
      <!-- specular highlight -->
      <ellipse cx="25" cy="24.5" rx="4.4" ry="2.4" transform="rotate(-28 25 24.5)" fill="#FFFFFF" opacity="0.55" filter="url(#${p('soft')})"/>
    </g>
    <!-- face -->
    <ellipse cx="21.8" cy="37.2" rx="2.6" ry="1.5" fill="${C.blush}" opacity="0.6" filter="url(#${p('soft2')})"/>
    <ellipse cx="42.2" cy="37.2" rx="2.6" ry="1.5" fill="${C.blush}" opacity="0.6" filter="url(#${p('soft2')})"/>
    <path d="${G.eyeHoles}" fill="${C.eye}"/>
    <circle cx="26.7" cy="31.6" r="0.85" fill="#FFFFFF"/>
    <circle cx="38.7" cy="31.6" r="0.85" fill="#FFFFFF"/>
    <circle cx="25.4" cy="34.6" r="0.35" fill="#FFFFFF" opacity="0.7"/>
    <circle cx="37.4" cy="34.6" r="0.35" fill="#FFFFFF" opacity="0.7"/>
    <path d="M30.4 36.4 q0.8 1.1 1.6 0 q0.8 1.1 1.6 0" fill="none" stroke="${C.eye}" stroke-width="0.55" stroke-linecap="round" stroke-linejoin="round"/>
  </g>

  <!-- tile edge -->
  <rect x="101.5" y="101.5" width="821" height="821" rx="184.5" fill="none" stroke="#FFFFFF" stroke-opacity="0.1" stroke-width="3"/>
</svg>
`;
}

// Small app icon (16-48 px): full-bleed tile, flat colours, pixel-snapped mark.
function smallIconSvg(grid) {
  const tile = `<defs><linearGradient id="st" x1="0.2" y1="0" x2="0.8" y2="1"><stop offset="0" stop-color="${C.dusk1}"/><stop offset="1" stop-color="${C.dusk3}"/></linearGradient><clipPath id="sc"><rect width="${grid}" height="${grid}" rx="${grid === 16 ? 3.5 : 14}"/></clipPath></defs>`;
  if (grid === 16) {
    return svg('0 0 16 16', `  ${tile}
  <rect width="16" height="16" rx="3.5" fill="url(#st)"/>
  <g clip-path="url(#sc)">
    <rect x="-2" y="12" width="14" height="2" rx="1" fill="${C.cream}"/>
    <path d="${G16.tailShort}" fill="none" stroke="${C.apricotDeep}" stroke-width="1" stroke-linecap="round"/>
    <path fill="${C.apricot}" d="${G16.body}"/>
    <path fill="#1B1240" d="${G16.eyeHoles}"/>
  </g>`);
  }
  // 64 grid, everything moved up 4 units, ledge runs off the left edge like the big icon.
  return svg('0 0 64 64', `  ${tile}
  <rect width="64" height="64" rx="14" fill="url(#st)"/>
  <clipPath id="sc2"><rect y="4" width="64" height="64" rx="14"/></clipPath>
  <g transform="translate(0 -4)" clip-path="url(#sc2)">
    <rect x="-4" y="46" width="52" height="6" rx="3" fill="${C.cream}"/>
    <path d="${G.tail}" fill="none" stroke="${C.apricotDeep}" stroke-width="3.6" stroke-linecap="round"/>
    <path fill="${C.apricot}" d="${G.body}"/>
    <path fill="#1B1240" d="${G.eyeHoles}"/>
  </g>`);
}

// ---------------------------------------------------------------------------
// Logo: same construction as Keepwatch (1180x300, mark in a 300 box, text at x=300 y=188, 124/700/-3).
const FONT = `-apple-system, BlinkMacSystemFont, 'SF Pro Display', Inter, 'Segoe UI', Helvetica, Arial, sans-serif`;
function logoSvg(dark) {
  const ledge = dark ? C.paper : C.ink;
  const text = dark ? C.paper : C.ink;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 300" width="760" height="300" role="img" aria-label="Perch">
  <!-- Perch wordmark. Original artwork. Self-contained so GitHub can show it as an image. -->
  <svg x="20" y="22" width="256" height="256" viewBox="0 0 64 64">
${markGroup(ledge)}
  </svg>
  <text x="300" y="188" font-family="${FONT}"
        font-size="124" font-weight="700" letter-spacing="-3" fill="${text}">Perch</text>
</svg>
`;
}

// ---------------------------------------------------------------------------
// OG image 1200x630
function ogHtml(iconDataUri) {
  const mark = `<svg viewBox="0 0 64 64" width="120" height="120">${markGroup(C.paper)}</svg>`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  html,body{margin:0;width:1200px;height:630px;overflow:hidden}
  body{background:${C.ink};font-family:${FONT};color:${C.paper};position:relative}
  .glow{position:absolute;left:-140px;top:-80px;width:840px;height:790px;background:radial-gradient(closest-side,rgba(255,178,36,.20),rgba(255,122,69,.07) 55%,rgba(255,122,69,0) 100%)}
  .grid{position:absolute;inset:0;background-image:linear-gradient(rgba(255,255,255,.035) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.035) 1px,transparent 1px);background-size:48px 48px;mask-image:linear-gradient(90deg,transparent,#000 40%,#000 70%,transparent)}
  .icon{position:absolute;left:40px;top:75px;width:480px;height:480px}
  .copy{position:absolute;left:540px;top:112px;right:48px}
  .kicker{font:600 19px ui-monospace,'SF Mono',Menlo,monospace;letter-spacing:.16em;text-transform:uppercase;color:${C.spark};margin:0 0 18px 6px}
  .lockup{display:flex;align-items:flex-end;gap:14px;margin-left:-8px}
  .lockup svg{flex:none;margin-bottom:-6px}
  h1{margin:0;font-size:136px;font-weight:700;letter-spacing:-4px;line-height:.86}
  p{margin:34px 0 0 4px;font-size:40px;line-height:1.2;font-weight:500;color:#D6DAE3;letter-spacing:-.4px}
  .pets{position:absolute;left:544px;bottom:66px;font:500 17px ui-monospace,'SF Mono',Menlo,monospace;color:#8B93A7;white-space:nowrap}
  .pets i{font-style:normal;color:${C.suitDark};padding:0 .35em}
  </style></head><body>
  <div class="glow"></div><div class="grid"></div>
  <img class="icon" src="${iconDataUri}">
  <div class="copy"><div class="kicker">AgentSkillDeck</div>
    <div class="lockup">${mark}<h1>Perch</h1></div>
    <p>A tiny 3D pet that lives<br>on your screen</p></div>
  <div class="pets">${['cat', 'corgi', 'baby dragon', 'duck', 'penguin', 'frog', 'slime', 'bunny', 'hamster'].join('<i>·</i>')}</div>
  </body></html>`;
}

// ---------------------------------------------------------------------------
// Helpers
const w = (rel, data) => {
  const f = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, data);
  return f;
};
function vbWidth(s) {
  return +s.match(/viewBox="[-\d.]+ [-\d.]+ ([\d.]+)/)[1];
}
async function render(svgText, size) {
  const density = (72 * size) / vbWidth(svgText);
  return sharp(Buffer.from(svgText), { density }).resize(size, size).png().toBuffer();
}
// Force template images to pure black: RGB = 0, keep alpha.
async function toPureBlack(buf) {
  const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let i = 0; i < data.length; i += 4) { data[i] = data[i + 1] = data[i + 2] = 0; }
  return sharp(data, { raw: info }).png().toBuffer();
}
async function recolour(buf, hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let i = 0; i < data.length; i += 4) { data[i] = r; data[i + 1] = g; data[i + 2] = b; }
  return sharp(data, { raw: info }).png().toBuffer();
}
// ICO with PNG payloads (Windows Vista+).
async function ico(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(entries.length, 4);
  const dir = Buffer.alloc(16 * entries.length);
  let offset = 6 + dir.length;
  entries.forEach(({ size, png }, i) => {
    const o = i * 16;
    dir.writeUInt8(size >= 256 ? 0 : size, o);
    dir.writeUInt8(size >= 256 ? 0 : size, o + 1);
    dir.writeUInt8(0, o + 2); dir.writeUInt8(0, o + 3);
    dir.writeUInt16LE(1, o + 4); dir.writeUInt16LE(32, o + 6);
    dir.writeUInt32LE(png.length, o + 8); dir.writeUInt32LE(offset, o + 12);
    offset += png.length;
  });
  return Buffer.concat([header, dir, ...entries.map((e) => e.png)]);
}

// ---------------------------------------------------------------------------
(async () => {
  // SVG sources
  w('logo.svg', logoSvg(false));
  w('logo-dark.svg', logoSvg(true));
  w('mark.svg', markSvg(C.ink));
  w('mark-dark.svg', markSvg(C.paper));
  w('mark-mono.svg', mono64('#000000'));
  w('icon.svg', iconSvg());
  w('source/mark-16.svg', mono16('#000000'));
  w('source/mark-24.svg', mono24('#000000'));
  w('source/icon-small-16.svg', smallIconSvg(16));
  w('source/icon-small.svg', smallIconSvg(64));

  // App icon renders
  const mac = iconSvg();
  const full = iconSvg({ id: 'f', shadow: false, viewBox: '72 72 880 880' }); // Windows/Linux: tile fills ~94%
  const icon1024 = await render(mac, 1024);
  w('icon-1024.png', icon1024);
  const small16 = await render(smallIconSvg(16), 16);
  const smallAt = (s) => render(smallIconSvg(64), s);
  const fullAt = (s) => render(full, s);
  const appPng = async (s) => (s === 16 ? small16 : s <= 48 ? smallAt(s) : fullAt(s));

  // Linux
  for (const s of [16, 32, 48, 64, 128, 256, 512]) w(`linux/${s}x${s}.png`, await appPng(s));

  // Windows
  const winSizes = [16, 24, 32, 48, 64, 256];
  w('icon.ico', await ico(await Promise.all(winSizes.map(async (s) => ({ size: s, png: await appPng(s) })))));

  // macOS icns
  try {
    execFileSync('which', ['iconutil'], { stdio: 'ignore' });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'perch-'));
    const set = path.join(dir, 'Perch.iconset');
    fs.mkdirSync(set);
    const macAt = (s) => sharp(icon1024).resize(s, s, { kernel: 'lanczos3' }).png().toBuffer();
    // 16/32 slots: the flat small icon inside the macOS grid margin (tile ~ 80% of the canvas).
    const macSmall = (s) => render(smallIconSvg(64).replace('viewBox="0 0 64 64"', 'viewBox="-7.5 -7.5 79 79"'), s);
    const slots = [
      ['icon_16x16.png', async () => small16], ['icon_16x16@2x.png', () => macSmall(32)],
      ['icon_32x32.png', () => macSmall(32)], ['icon_32x32@2x.png', () => macAt(64)],
      ['icon_128x128.png', () => macAt(128)], ['icon_128x128@2x.png', () => macAt(256)],
      ['icon_256x256.png', () => macAt(256)], ['icon_256x256@2x.png', () => macAt(512)],
      ['icon_512x512.png', () => macAt(512)], ['icon_512x512@2x.png', async () => icon1024],
    ];
    for (const [n, f] of slots) fs.writeFileSync(path.join(set, n), await f());
    execFileSync('iconutil', ['-c', 'icns', set, '-o', path.join(OUT, 'icon.icns')]);
    fs.rmSync(dir, { recursive: true, force: true });
  } catch (e) {
    console.warn('icon.icns skipped:', e.message);
  }

  // Tray: macOS template (pure black + alpha)
  w('tray/trayTemplate.png', await toPureBlack(await render(mono16('#000000'), 16)));
  w('tray/trayTemplate@2x.png', await toPureBlack(await render(mono64('#000000'), 32)));
  // Tray: Linux and Windows, white (for dark panels) and dark (for light panels)
  const trayAt = async (s) =>
    s === 16 ? render(mono16('#000000'), 16)
    : s === 24 ? render(mono24('#000000'), 24)
    : s <= 22 ? render(mono24('#000000', '1 1 22 22'), s)
    : render(mono64('#000000'), s);
  const WHITE = '#FFFFFF';
  const DARK = '#1A1D24';
  for (const s of [22, 24]) {
    w(`tray/tray-linux-${s}.png`, await recolour(await trayAt(s), WHITE));
    w(`tray/tray-linux-dark-${s}.png`, await recolour(await trayAt(s), DARK));
  }
  w('tray/tray-linux.png', await recolour(await trayAt(24), WHITE));
  w('tray/tray-linux-dark.png', await recolour(await trayAt(24), DARK));
  const trayIco = async (hex) => ico(await Promise.all([16, 20, 24, 32, 48].map(async (s) => ({ size: s, png: await recolour(await trayAt(s), hex) }))));
  w('tray/tray-win.ico', await trayIco(WHITE));
  w('tray/tray-win-dark.ico', await trayIco(DARK));

  // OG image (Chrome for real system fonts; sharp fallback)
  const html = ogHtml('data:image/png;base64,' + (await sharp(icon1024).resize(928, 928).png().toBuffer()).toString('base64'));
  const tmpHtml = path.join(os.tmpdir(), 'perch-og.html');
  fs.writeFileSync(tmpHtml, html);
  const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const og = path.join(OUT, 'og-image.png');
  if (fs.existsSync(chrome)) {
    execFileSync(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
      '--window-size=1200,630', `--screenshot=${og}`, `file://${tmpHtml}`], { stdio: 'ignore' });
  } else {
    console.warn('Chrome not found: og-image.png not rendered');
  }
  console.log('done');
})();
