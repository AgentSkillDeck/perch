/**
 * Builds the popover's MenuState and the Den's HomeState from live objects. Called only when the popover is about
 * to show or is visible, and when the Den's Home pane asks: nothing here runs on a timer.
 */
import type { MenuUpdate } from '../../shared/updates.js';
import { app } from 'electron';
import { shortenPath, type AgentSession } from '../../shared/agents.js';
import { agentRows, shortDuration, type HookSession } from '../../shared/agent-hooks.js';
import { providerUsable, type ProviderStatus } from '../../shared/brain-types.js';
import { favouriteFor, foodsFor } from '../../shared/food.js';
import { menuSelection } from '../../shared/menu-sections.js';
import { PET_COLORS } from '../../shared/pet-colors.js';
import { pickerPacks } from '../../shared/pet-picker.js';
import { PHRASE_MAX_CHARS, PHRASES_MAX } from '../../shared/lyrebird/phrases.js';
import { copyVoiceOn, phrasesOf, voiceProfile } from '../../shared/voice-profiles.js';
import { isCustomChoice } from '../../shared/pet-palette.js';
import { needBars, statusText, type DayStats, type HomeState, type MenuState } from '../../shared/popover.js';
import { getSpecies, defaultPetName } from '../../shared/species/index.js';
import { TRICKS } from '../../shared/tricks/index.js';
import type { Settings } from '../../shared/settings.js';
import type { LoadedPack, PackManager } from '../packs.js';
import type { PetController } from '../pet-controller.js';
import type { Household } from '../household.js';
import { petCap } from '../../shared/settings.js';
import { AT_CAP_TOOLTIP } from '../../shared/household/pets-actions.js';
import { laserAllowed, tugAllowed } from '../../shared/attention/games.js';
import type { SupportCardView } from '../../shared/support.js';
import type { FocusView } from '../../shared/focus.js';

const PROVIDER_LABELS: Record<string, string> = { auto: 'Auto', claude: 'Claude Code', codex: 'Codex CLI', gemini: 'Gemini CLI', ollama: 'Ollama', local: 'Built-in lines' };

export interface StateDeps {
  settings(): Settings;
  packs: PackManager;
  pet: PetController;
  /** the pet the popover is showing (multi-pet focus); defaults to `pet` */
  focus?(): PetController;
  household?: Household;
  brainStatuses(): ProviderStatus[];
  /** privacy watch: mic / camera live, availability note */
  privacy(): { mic: boolean; camera: boolean; note: string; keepwatch: boolean };
  stats(): DayStats;
  /** the update banner, if any (Updater.menuUpdate) */
  update?(): MenuUpdate | undefined;
  /** the milestone thank-you card, if one is due (src/main/support.ts) */
  supportCard?(): SupportCardView | undefined;
  /** the quiet anniversary card (src/main/share), if due */
  yearCard?(): { title: string; text: string } | undefined;
  /** Claude Code sessions from the opt-in hooks (empty while they are off) */
  hookSessions?(): HookSession[];
  /** Focus with your pet (src/main/focus.ts): the session, to-dos, treats and streak */
  focusView?(): FocusView;
}

/** A swatch colour for a preset: the species body colour, else a hue from the id. */
export function swatchFor(species: string, colorId: string): string {
  const c = getSpecies(species)?.colors?.find((x) => x.id === colorId) as { body?: string } | undefined;
  if (c?.body) return c.body;
  let h = 0;
  for (const ch of colorId) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `hsl(${h} 55% 55%)`;
}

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
  const pet = d.focus?.() ?? d.pet;
  const lead = pet === d.pet;
  const pack = pet.currentPack;
  const species = pet.species();
  const name = pet.petName();
  const sessions: AgentSession[] = s.agentsEnabled ? pet.agents() : [];
  const working = sessions.filter((x) => x.state === 'working');
  const home = app.getPath('home');
  const focusV = d.focusView?.();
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
    focus: focusV?.session ?? null,
    now,
  });
  const fav = favouriteFor(species);
  const colours = pack.manifest.type === 'procedural' ? (PET_COLORS[species] ?? []) : [];
  const own = pet.inst().color;
  const choice = lead ? s.petColors[pack.manifest.id] : (own ?? undefined);
  const currentColor = typeof choice === 'string' ? choice : choice === undefined ? colours[0]?.id : undefined;
  const privacy = d.privacy();
  const quietOn = s.dndUntil !== null && s.dndUntil > now;
  const support = d.supportCard?.();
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
    // every built-in pet with a round portrait (the 2D sprite pets have none), in the registry order, no cap; the
    // current pet always shows (src/shared/pet-picker.ts)
    pets: pickerPacks(d.packs.list(), pack.manifest.id, (p) => !!d.packs.portraitUrl(p))
      .map((p) => ({
        id: p.manifest.id,
        name: (p.manifest.id === pack.manifest.id ? name : undefined) ?? s.petNames[p.manifest.id] ?? defaultPetName(speciesOf(p), p.manifest.name),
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
    agents: agentsView(sessions, s.agentsEnabled ? (d.hookSessions?.() ?? []) : [], s.agentsEnabled, home, now),
    privacy: { alerts: s.watch.privacy, mic: privacy.mic, camera: privacy.camera, note: privacy.note, keepwatch: privacy.keepwatch },
    ...(update ? { update } : {}),
    ...(support ? { support } : {}),
    ...householdState(d, pet, s),
    ...yearCardState(d),
    ...(focusV ? { focus: focusV } : {}),
    ...(voiceProfile(species)
      ? { lyre: { copyVoice: copyVoiceOn(species, s), phrases: phrasesOf(species, s), max: PHRASES_MAX, maxChars: PHRASE_MAX_CHARS, denLabel: voiceProfile(species)!.denLabel, copyHint: voiceProfile(species)!.copyHint } }
      : {}),
  };
}

/** The menu-bar panel's agent list: hook sessions (exact) first, then the process-list ones, each with its time. */
export function agentsView(sessions: AgentSession[], hooks: HookSession[], enabled: boolean, home: string, now: number): MenuState['agents'] {
  const rows = agentRows(sessions, hooks, home);
  return {
    enabled,
    rows: rows.slice(0, 4).map((r) => ({ agent: r.agent, state: r.state, where: r.where, for: r.since !== null ? shortDuration(now - r.since) : '' })),
    more: Math.max(0, rows.length - 4),
  };
}

/** The avatar row and the household games (multi-pet). */
function householdState(d: StateDeps, focus: PetController, s: Settings): Pick<MenuState, 'household' | 'games'> {
  const hh = d.household;
  const all = hh ? hh.residents() : [d.pet]; // a visitor (pet card) is not in the avatar row or the cap
  const cap = petCap(s.maxPets);
  return {
    household: {
      pets: all.map((p) => ({ id: p.petId, name: p.petName(), species: p.species(), portraitUrl: d.packs.portraitUrl(p.currentPack), focus: p === focus })),
      canAdd: !!hh && all.length < cap,
      addTip: all.length >= cap ? AT_CAP_TOOLTIP : 'Add a pet',
      canRemove: all.length > 1,
    },
    games: {
      fetch: !!hh,
      hide: !!hh,
      laser: !!hh && all.some((p) => laserAllowed(p.species())),
      tug: !!hh && all.some((p) => tugAllowed(p.species())),
      together: all.length > 1,
      feedAll: all.length > 1,
    },
  };
}

export function buildHomeState(d: StateDeps, now = Date.now()): HomeState {
  return { menu: buildMenuState(d, now), needs: needBars(d.pet.needsView()), stats: d.stats(), recent: d.pet.recentLines().slice(-5).reverse() };
}

/** The anniversary card, kept out of the object when there is none. */
function yearCardState(d: StateDeps): Pick<MenuState, 'yearCard'> {
  const yearCard = d.yearCard?.();
  return yearCard ? { yearCard } : {};
}
