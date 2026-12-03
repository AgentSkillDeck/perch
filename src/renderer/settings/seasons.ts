/**
 * The Den's "Seasonal events" rows (Behaviour pane): the on/off switch, the hemisphere choice and a short note on
 * what is on today. Uses the same pure logic as main (src/shared/seasons/events.ts), so the note always matches.
 */
import type { Settings } from '../../shared/settings.js';
import { EVENTS, HEMISPHERE_LABELS, HEMISPHERE_SETTINGS, hemisphereFromTimeZone, resolveHemisphere, seasonView, type HemisphereSetting } from '../../shared/seasons/events.js';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
let bound = false;

function timeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

/** The help line under Hemisphere: what Auto picked, and what is on today (pure, tested). */
export function hemisphereHelp(s: Pick<Settings, 'seasonalEvents' | 'hemisphere'>, tz: string | undefined, now: Date): string {
  const auto = hemisphereFromTimeZone(tz) === 'south' ? 'South' : 'North';
  const base = s.hemisphere === 'auto' ? `Auto follows your time zone (${auto}). ` : '';
  const south = resolveHemisphere(s.hemisphere, tz) === 'south';
  const note = south ? 'December is summer: lights, not snow.' : 'Winter brings snow from December to February.';
  if (!s.seasonalEvents) return `${base}${note}`;
  const view = seasonView(now, { enabled: true, hemisphere: south ? 'south' : 'north' });
  const on = view ? EVENTS.find((e) => e.id === view.events[0])?.label : null;
  return `${base}${note}${on ? ` On now: ${on}.` : ''}`;
}

export function renderSeasons(s: Settings, set: (partial: Partial<Settings>) => void): void {
  const sw = $<HTMLInputElement>('seasonalEvents');
  if (!bound) {
    bound = true;
    sw.addEventListener('change', () => set({ seasonalEvents: sw.checked }));
  }
  sw.checked = s.seasonalEvents;
  const seg = $('hemisphere');
  seg.replaceChildren(
    ...HEMISPHERE_SETTINGS.map((v: HemisphereSetting) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.role = 'radio';
      b.setAttribute('aria-checked', String(v === s.hemisphere));
      b.textContent = HEMISPHERE_LABELS[v];
      b.disabled = !s.seasonalEvents;
      b.addEventListener('click', () => {
        if (v !== s.hemisphere) set({ hemisphere: v });
      });
      return b;
    }),
  );
  $('hemisphereHelp').textContent = hemisphereHelp(s, timeZone(), new Date());
}
