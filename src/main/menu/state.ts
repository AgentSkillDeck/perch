/**
 * Builds the popover's MenuState and the Den's HomeState from live objects. Called only when the popover is about
 * to show or is visible, and when the Den's Home pane asks: nothing here runs on a timer.
 */
import type { MenuUpdate } from '../../shared/updates.js';
import { app } from 'electron';
import { shortenPath, type AgentSession } from '../../shared/agents.js';
import { providerUsable, type ProviderStatus } from '../../shared/brain-types.js';
import { favouriteFor, foodsFor } from '../../shared/food.js';
import { menuSelection } from '../../shared/menu-sections.js';
import { PET_COLORS } from '../../shared/pet-colors.js';
import { isCustomChoice } from '../../shared/pet-palette.js';
import { needBars, statusText, type DayStats, type HomeState, type MenuState } from '../../shared/popover.js';
import { getSpecies, defaultPetName } from '../../shared/species/index.js';
import { TRICKS } from '../../shared/tricks/index.js';
import type { Settings } from '../../shared/settings.js';
import type { LoadedPack, PackManager } from '../packs.js';
import type { PetController } from '../pet-controller.js';

const PROVIDER_LABELS: Record<string, string> = { auto: 'Auto', claude: 'Claude Code', codex: 'Codex CLI', gemini: 'Gemini CLI', ollama: 'Ollama', local: 'Built-in lines' };

export interface StateDeps {
  settings(): Settings;
  packs: PackManager;
  pet: PetController;
  brainStatuses(): ProviderStatus[];
  /** privacy watch: mic / camera live, availability note */
  privacy(): { mic: boolean; camera: boolean; note: string; keepwatch: boolean };
  stats(): DayStats;
  /** the update banner, if any (Updater.menuUpdate) */
  update?(): MenuUpdate | undefined;
}

/** A swatch colour for a preset: the species body colour, else a hue from the id. */
export function swatchFor(species: string, colorId: string): string {
  const c = getSpecies(species)?.colors?.find((x) => x.id === colorId) as { body?: string } | undefined;
  if (c?.body) return c.body;
  let h = 0;
  for (const ch of colorId) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `hsl(${h} 55% 55%)`;
}

const PET_ORDER = ['cat', 'dog', 'dragon', 'duck', 'penguin', 'frog', 'slime', 'bunny', 'hamster', 'guineapig'];
const order = (p: LoadedPack) => {
  const i = PET_ORDER.indexOf(p.manifest.id);
  return i < 0 ? PET_ORDER.length : i;
};

function speciesOf(p: LoadedPack): string {
  const m = p.manifest;
  return m.type === 'procedural' ? (m.model ?? m.id) : m.id;
}

/** Which provider smart replies would use, for the one-line label. */
function providerName(s: Settings, statuses: ProviderStatus[]): string {
  if (s.brainProvider !== 'auto') return PROVIDER_LABELS[s.brainProvider] ?? s.brainProvider;
  const first = ['claude', 'codex', 'gemini', 'ollama'].find((id) => providerUsable(statuses.find((x) => x.id === id), s.brainModels[id]));
  return first ? `Auto · ${PROVIDER_LABELS[first]}` : 'Auto · built-in lines';
}

export function buildMenuState(d: StateDeps, now = Date.now()): MenuState {
  const s = d.settings();
  const update = d.update?.();
  const pet = d.pet;
  const pack = pet.currentPack;
  const species = pet.species();
  const name = pet.petName();
  const sessions: AgentSession[] = s.agentsEnabled ? pet.agents() : [];
  const working = sessions.filter((x) => x.state === 'working');
  const home = app.getPath('home');
  const status = statusText({
    name,
    mode: pet.mode(),
    mood: pet.mood(),
    paused: s.paused,
    shy: pet.isShy(),
    quietUntil: s.dndUntil,
    quietHours: pet.quietHours(now),
    sounds: s.sounds,
    volume: s.soundVolume,
    workingAgent: working[0] ? { agent: working[0].agent, where: working[0].cwd ? shortenPath(working[0].cwd, home) : undefined } : null,
    agentCount: working.length,
    now,
  });
  const fav = favouriteFor(species);
  const colours = pack.manifest.type === 'procedural' ? (PET_COLORS[species] ?? []) : [];
  const choice = s.petColors[pack.manifest.id];
  const currentColor = typeof choice === 'string' ? choice : choice === undefined ? colours[0]?.id : undefined;
  const privacy = d.privacy();
  const quietOn = s.dndUntil !== null && s.dndUntil > now;
  return {
    platform: process.platform,
    name,
    species,
    portraitUrl: d.packs.portraitUrl(pack),
    status,
    ring: needBars(pet.needsView()).energy,
    sections: menuSelection(s.menuSections),
    paused: s.paused,
    play: {
      favourite: { id: fav.id, emoji: fav.emoji, name: fav.name },
      foods: foodsFor(species).map((f) => ({ id: f.id, emoji: f.emoji, name: f.name, kind: f.kind })),
      tricks: TRICKS.map((t) => ({ id: t.id, name: t.name })),
    },
    pets: d.packs
      .list()
      // round portraits only (the 2D sprite pets have none); the current pet always shows
      .filter((p) => p.manifest.id === pack.manifest.id || (p.builtIn && d.packs.portraitUrl(p)))
      .sort((a, b) => order(a) - order(b))
      .slice(0, 10)
      .map((p) => ({
        id: p.manifest.id,
        name: s.petNames[p.manifest.id] ?? defaultPetName(speciesOf(p)),
        portraitUrl: d.packs.portraitUrl(p),
        current: p.manifest.id === pack.manifest.id,
      })),
    colors: colours.length > 1 || pack.manifest.type === 'procedural' ? colours.map((c) => ({ id: c.id, name: c.name, swatch: swatchFor(species, c.id), current: c.id === currentColor })) : [],
    customAllowed: pack.manifest.type === 'procedural',
    custom: isCustomChoice(choice) ? choice.custom : null,
    saved: s.savedColors[pack.manifest.id] ?? [],
    sound: {
      on: s.sounds,
      volume: s.soundVolume,
      shy: s.watch.shyInMeetings,
      shyAvailable: s.watch.privacy,
      quietUntil: quietOn ? s.dndUntil : null,
      quietLabel: quietOn ? `Quiet until ${new Date(s.dndUntil!).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'Not quiet',
    },
    replies: { on: s.smartReplies, provider: providerName(s, d.brainStatuses()) },
    agents: {
      enabled: s.agentsEnabled,
      rows: sessions.slice(0, 4).map((x) => ({ agent: x.agent, state: x.state === 'working' ? 'working' : x.state === 'quiet' ? 'waiting' : 'starting', where: x.cwd ? shortenPath(x.cwd, home) : '' })),
      more: Math.max(0, sessions.length - 4),
    },
    privacy: { alerts: s.watch.privacy, mic: privacy.mic, camera: privacy.camera, note: privacy.note, keepwatch: privacy.keepwatch },
    ...(update ? { update } : {}),
  };
}

export function buildHomeState(d: StateDeps, now = Date.now()): HomeState {
  return { menu: buildMenuState(d, now), needs: needBars(d.pet.needsView()), stats: d.stats(), recent: d.pet.recentLines().slice(-5).reverse() };
}
