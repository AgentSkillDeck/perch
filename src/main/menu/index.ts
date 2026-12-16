/**
 * Menu UI wiring: the popover, the Den's Home data and quick actions, and today's stats. One entry point so
 * src/main/index.ts changes by a few lines (docs/integration/menu-den.md).
 *
 * IPC (all sender-checked, payloads validated by src/shared/popover.ts parseMenuAction):
 *   popover:act     popover → main   a MenuAction (full allow-list)
 *   popover:height  popover → main   the measured content height
 *   popover:state   main → popover   MenuState (pushed before show and on changes while visible)
 *   den:act         Den → main       a MenuAction (play subset only: HOME_ACTION_TYPES)
 *   den:home        Den → main       invoke → HomeState
 */
import { FLY_TO_ME } from '../../shared/behaviour/fly-trick.js';
import { forgetPhrase, sanitizePhrase, teachPhrase, teachRefusal } from '../../shared/lyrebird/phrases.js';
import { voiceProfile } from '../../shared/voice-profiles.js';
import type { MenuUpdate } from '../../shared/updates.js';
import { app, ipcMain, shell, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { addAgentTime, bumpStat, emptyStats, localDayKey, parseStats, rollStats, type StatKind } from '../../shared/day-stats.js';
import { HOME_ACTION_TYPES, POPOVER_CH, WEBSITE_URL, parseMenuAction, quietUntilFor, type Box, type DayStats, type MenuAction } from '../../shared/popover.js';
import { addSavedColor, removeSavedColor } from '../../shared/pet-palette.js';
import { KEEPWATCH_URL, isAllowedExternalUrl, privacySettingsUrl } from '../../shared/watch/settings-urls.js';
import type { ProviderStatus } from '../../shared/brain-types.js';
import type { PackManager } from '../packs.js';
import type { PetController } from '../pet-controller.js';
import type { SettingsStore } from '../settings-store.js';
import { settingsWindow } from '../settings-window.js';
import { Popover } from './popover-window.js';
import type { Share } from '../share/index.js';
import type { Household } from '../household.js';
import { buildHomeState, buildMenuState, type StateDeps } from './state.js';
import type { SupportHandle } from '../support.js';
import type { FocusKeeper } from '../focus.js';
import type { NoteKeeper } from '../notes.js';

export const DEN_CH = { act: 'den:act', home: 'den:home' } as const;

export interface MenuDeps {
  store: SettingsStore;
  packs: PackManager;
  pet: PetController;
  /** multi-pet: the avatar row, Play together, Feed all, games, add / remove */
  household?: Household;
  popoverPreload: string;
  popoverHtml: string;
  /** opens the Den (the settings window), optionally on a pane */
  openDen(pane?: string): void;
  brainStatuses(): ProviderStatus[];
  privacy(): { mic: boolean; camera: boolean; note: string; keepwatch: boolean };
  /** re-check the privacy watch (after "Install Keepwatch…") */
  rescanWatch?(): void;
  enableSmartReplies(on: boolean): Promise<void>;
  setQuiet(untilMs: number | null): void;
  /** where today's numbers are kept between launches (undefined: memory only, e.g. demo mode) */
  statsFile?: string;
  /** the auto-updater, for the popover banner (main only; the popover has no updates:* IPC) */
  updates?: { menuUpdate(): MenuUpdate | undefined; restart(): void; later(): void; openRelease(): void; checkNow(): void };
  /** supporting Perch: the tap tally, the milestone card and the support links (src/main/support.ts) */
  support?: SupportHandle;
  /** Claude Code sessions from the opt-in hooks */
  hookSessions?: () => import('../../shared/agent-hooks.js').HookSession[];
  /** 📸 photos, 🎬 clips and the anniversary card (src/main/share) */
  share?: Share | null;
  /** Focus with your pet (src/main/focus.ts) */
  focus?: FocusKeeper;
  /** "Deliver a note" (src/main/notes.ts) */
  notes?: NoteKeeper;
}

export interface MenuHandle {
  popover: Popover;
  /** tray left-click (mac/win) */
  onTrayClick(bounds: Box | null): void;
  /** the pointer is on the tray icon: start the popover window so the click opens it warm */
  onTrayHover(): void;
  /** something the popover shows changed (agents, watch, brains): push if it is open */
  refresh(): void;
  /** the coding-agent sessions changed: account watched time */
  onAgents(workingCount: number): void;
  hidePopover(): void;
  runAction(a: MenuAction): void;
  destroy(): void;
}

function topFrame(e: IpcMainEvent | IpcMainInvokeEvent): boolean {
  return !!e.senderFrame && e.senderFrame === e.sender.mainFrame && !e.sender.isDestroyed();
}

export function installMenu(d: MenuDeps): MenuHandle {
  // ---- today's stats ----
  let stats: DayStats = emptyStats(localDayKey(Date.now()));
  if (d.statsFile && existsSync(d.statsFile)) {
    try {
      stats = parseStats(JSON.parse(readFileSync(d.statsFile, 'utf8')), Date.now());
    } catch {
      /* a bad file starts a fresh day */
    }
  }
  let saveTimer: NodeJS.Timeout | null = null;
  const saveStats = () => {
    if (!d.statsFile || saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      try {
        mkdirSync(path.dirname(d.statsFile!), { recursive: true });
        const tmp = `${d.statsFile}.${process.pid}.tmp`;
        writeFileSync(tmp, JSON.stringify(stats), 'utf8');
        renameSync(tmp, d.statsFile!);
      } catch {
        /* best effort */
      }
    }, 2000);
  };
  let agentSince: number | null = null;
  const currentStats = (): DayStats => {
    const now = Date.now();
    const s = rollStats(stats, now);
    return agentSince !== null ? addAgentTime(s, now - agentSince, now) : s;
  };
  d.pet.onStat = (kind: StatKind) => {
    stats = bumpStat(stats, kind, Date.now());
    saveStats();
    if (kind === 'tap') d.support?.bump();
  };
  d.pet.onPetted = () => d.support?.bump();

  // ---- popover ----
  // the popover's actions are for the focus pet (the avatar row's ring); the lead by default
  let focusId: string | null = null;
  const focus = (): PetController => (focusId && d.household?.pet(focusId)) || d.pet;
  const stateDeps: StateDeps = {
    settings: () => d.store.get(),
    packs: d.packs,
    pet: d.pet,
    focus,
    household: d.household,
    brainStatuses: d.brainStatuses,
    privacy: d.privacy,
    stats: currentStats,
    update: () => d.updates?.menuUpdate(),
    supportCard: () => d.support?.card(),
    yearCard: () => d.share?.yearCardBanner(),
    hookSessions: () => d.hookSessions?.() ?? [],
    focusView: d.focus ? () => d.focus!.view() : undefined,
    notesView: d.notes ? () => d.notes!.view() : undefined,
  };
  // PERCH_SHOW_POPOVER=1: open (and keep open) at the top-right of the primary work area, for screenshots and probes
  // PERCH_SHOW_POPOVER=once: open once at startup and behave normally (closes on blur)
  const pinned = process.env.PERCH_SHOW_POPOVER === '1';
  const showAtStart = pinned || process.env.PERCH_SHOW_POPOVER === 'once';
  const popover = new Popover({
    preloadPath: d.popoverPreload,
    htmlPath: d.popoverHtml,
    getState: () => buildMenuState(stateDeps),
    pinned,
    keepAlive: process.env.PERCH_POPOVER_PRECREATE === '1',
  });
  // dev builds only: the perf harness (scripts/perf) opens and closes the popover to measure its open latency
  if (!app.isPackaged) (globalThis as { __perchPopover?: Popover }).__perchPopover = popover;
  // created on the first open and destroyed a minute after it closes (popover-window.ts): no resident renderer.
  // PERCH_POPOVER_PRECREATE=1 restores the old pre-created, always-resident window.
  if (process.platform !== 'linux' && process.env.PERCH_POPOVER_PRECREATE === '1') popover.create();
  if (showAtStart) setTimeout(() => popover.show(null), 1500);
  const offStore = d.store.onChange(() => popover.push());

  const runAction = (a: MenuAction): void => {
    const pet = focus();
    const s = d.store.get();
    const lead = pet === d.pet;
    const hh = d.household;
    switch (a.type) {
      case 'focusPet':
        if (hh?.pet(a.id)) focusId = a.id;
        break;
      case 'addPet': {
        const r = hh?.petsAction({ type: 'add', species: a.species });
        if (r?.ok && r.added) focusId = r.added;
        break;
      }
      case 'removePet':
        if (hh?.petsAction({ type: 'remove', id: a.id }).ok && focusId === a.id) focusId = null;
        break;
      case 'playTogether':
        hh?.playTogether(pet.petId);
        break;
      case 'feedAll':
        hh?.feedAll();
        break;
      case 'game':
        popover.hide();
        hh?.startGame(a.game, a.game === 'laser' || a.game === 'tug' ? undefined : pet.petId);
        break;
      case 'talk':
        popover.hide();
        pet.handleGesture({ type: 'chatOpen', x: 0, y: 0 });
        break;
      case 'feed':
        pet.feed(a.food);
        break;
      case 'trick':
        if (a.id === FLY_TO_ME) {
          // the pointer is on the menu: close it first, so the bird comes to the pointer, not under the menu
          popover.hide();
          setTimeout(() => pet.startTrick(FLY_TO_ME), 250);
        } else if (a.id) pet.startTrick(a.id);
        else pet.randomTrick(); // honours reduced motion and the speech-bubble switch
        break;
      case 'openPrivacy': {
        popover.hide();
        const platform = process.platform === 'win32' ? 'win32' : process.platform === 'linux' ? 'linux' : 'darwin';
        const url = a.target === 'keepwatch' ? KEEPWATCH_URL : privacySettingsUrl(platform, a.target);
        if (isAllowedExternalUrl(url)) void shell.openExternal(url);
        if (a.target === 'keepwatch') d.rescanWatch?.();
        break;
      }
      case 'breathe':
        pet.startTrick('breathe');
        break;
      case 'party':
        pet.startTrick('party');
        break;
      case 'bringHere':
        pet.bringHere();
        break;
      case 'pet':
        if (!d.packs.list().some((p) => p.manifest.id === a.id)) break;
        if (lead || !hh) d.store.update({ petId: a.id });
        else hh.petsAction({ type: 'swap', id: pet.petId, species: a.id });
        break;
      case 'color':
        if (lead || !hh) d.store.update({ petColors: { ...s.petColors, [pet.currentPack.manifest.id]: a.id } });
        else hh.petsAction({ type: 'update', id: pet.petId, color: a.id });
        break;
      case 'customColor':
        if (pet.currentPack.manifest.type !== 'procedural') break;
        if (lead || !hh) d.store.update({ petColors: { ...s.petColors, [pet.currentPack.manifest.id]: { custom: a.custom } } });
        else hh.petsAction({ type: 'update', id: pet.petId, color: { custom: a.custom } });
        break;
      case 'saveColor': {
        const id = pet.currentPack.manifest.id;
        if (pet.currentPack.manifest.type !== 'procedural') break;
        d.store.update({
          petColors: { ...s.petColors, [id]: { custom: a.custom } },
          savedColors: { ...s.savedColors, [id]: addSavedColor(s.savedColors[id] ?? [], a.custom) },
        });
        break;
      }
      case 'removeSaved': {
        const id = pet.currentPack.manifest.id;
        d.store.update({ savedColors: { ...s.savedColors, [id]: removeSavedColor(s.savedColors[id] ?? [], a.index) } });
        break;
      }
      case 'sounds':
        d.store.update({ sounds: a.on });
        break;
      case 'volume':
        d.store.update({ soundVolume: a.value });
        break;
      case 'shy':
        d.store.update({ watch: { ...s.watch, shyInMeetings: a.on } });
        break;
      case 'alerts':
        d.store.update({ watch: { ...s.watch, privacy: a.on } });
        break;
      case 'pause':
        d.store.update({ paused: a.on });
        break;
      case 'quiet':
        d.setQuiet(quietUntilFor(a.choice, Date.now()));
        break;
      case 'replies':
        popover.hide(); // the consent dialogs take focus anyway
        void d.enableSmartReplies(a.on);
        break;
      case 'openDen':
        popover.hide();
        d.openDen(a.pane);
        break;
      case 'website':
        popover.hide();
        void shell.openExternal(WEBSITE_URL);
        break;
      case 'quit':
        app.quit();
        break;
      case 'close':
        popover.hide();
        break;
      case 'updateRestart':
        popover.hide();
        if (d.updates?.menuUpdate()?.ready) d.updates.restart();
        else d.updates?.openRelease();
        break;
      case 'updateLater':
        d.updates?.later();
        break;
      case 'updateNotes':
        popover.hide();
        d.updates?.openRelease();
        break;
      case 'checkUpdates':
        popover.hide();
        d.updates?.checkNow();
        break;
      case 'supportLink':
        popover.hide(); // the grown-up check takes focus, and the browser opens anyway
        void d.support?.openLink(a.link);
        break;
      case 'supportCopy':
        d.support?.copyShareLink();
        break;
      case 'supportCard':
        d.support?.answer(a.answer);
        if (a.answer === 'thanks') {
          popover.hide();
          d.openDen('support');
        }
        break;
      case 'snap':
        popover.hide();
        void d.share?.photo(pet);
        break;
      case 'clip':
        popover.hide();
        void d.share?.clip(pet);
        break;
      case 'meetClip':
        popover.hide();
        d.share?.requestMeet('vertical');
        d.openDen('scrapbook');
        break;
      case 'yearCardOpen':
        popover.hide();
        d.share?.yearCardSeen();
        d.openDen('scrapbook');
        break;
      case 'yearCardDismiss':
        d.share?.yearCardSeen();
        break;
      case 'focusStart':
        d.focus?.start(a.minutes);
        break;
      case 'focusStop':
        d.focus?.stop();
        break;
      case 'focusTreat':
        d.focus?.giveTreat();
        break;
      case 'todoSet':
        d.focus?.setTodo(a.index, a.text);
        break;
      case 'todoToggle':
        d.focus?.toggleTodo(a.index);
        break;
      case 'todoClear':
        d.focus?.clearDone();
        break;
      case 'deliverNote':
        // the menu closes so the errand can be watched; a refusal is said by the pet, and the menu stays
        if (d.notes?.deliver(a.text, a.color, pet.petId) === 'ok') popover.hide();
        break;
      case 'lyreListen':
        popover.hide();
        pet.lyreListen();
        break;
      case 'lyreTeach': {
        const key = voiceProfile(pet.species())?.phrasesKey ?? 'lyrePhrases';
        const r = teachPhrase(s[key], a.text, { kidMode: s.kidMode });
        if (r.ok) {
          d.store.update({ [key]: r.list });
          pet.sayLearnedPhrase(r.phrase);
        } else if (r.reason === 'duplicate') {
          // it already knows that one: it sings it, the way it learned it
          const want = sanitizePhrase(a.text).toLowerCase();
          pet.sayLearnedPhrase(s[key].find((p) => p.toLowerCase() === want) ?? a.text);
        }
        else pet.say({ text: teachRefusal(r.reason), action: 'think' });
        break;
      }
      case 'lyreForget': {
        const key = voiceProfile(pet.species())?.phrasesKey ?? 'lyrePhrases';
        d.store.update({ [key]: forgetPhrase(s[key], a.index) });
        break;
      }
      case 'lyreRate': {
        // the controller sees the change and schedules the next phrase within the new range from now
        const vp = voiceProfile(pet.species());
        if (vp && s[vp.rateKey] !== a.rate) d.store.update({ [vp.rateKey]: a.rate });
        break;
      }
      case 'lyreSay': {
        const phrase = s[voiceProfile(pet.species())?.phrasesKey ?? 'lyrePhrases'][a.index];
        if (phrase) pet.sayLearnedPhrase(phrase);
        break;
      }
    }
    popover.push();
  };

  const fromPopover = (e: IpcMainEvent) => topFrame(e) && popover.webContents === e.sender;
  const fromDen = (e: IpcMainEvent | IpcMainInvokeEvent) => topFrame(e) && settingsWindow()?.webContents === e.sender;
  ipcMain.on(POPOVER_CH.act, (e, raw: unknown) => {
    if (!fromPopover(e)) return;
    const a = parseMenuAction(raw);
    if (a) runAction(a);
  });
  ipcMain.on(POPOVER_CH.height, (e, h: unknown) => {
    if (fromPopover(e)) popover.setHeight(h);
  });
  ipcMain.on(DEN_CH.act, (e, raw: unknown) => {
    if (!fromDen(e)) return;
    const a = parseMenuAction(raw, HOME_ACTION_TYPES);
    if (a) runAction(a);
  });
  ipcMain.handle(DEN_CH.home, (e) => (fromDen(e) ? buildHomeState(stateDeps) : null));

  return {
    popover,
    onTrayClick: (bounds) => popover.toggle(bounds),
    onTrayHover: () => popover.prewarm(),
    refresh: () => popover.push(),
    onAgents(workingCount) {
      const now = Date.now();
      if (workingCount > 0 && agentSince === null) agentSince = now;
      else if (workingCount === 0 && agentSince !== null) {
        stats = addAgentTime(stats, now - agentSince, now);
        agentSince = null;
        saveStats();
      }
      popover.push();
    },
    hidePopover: () => popover.hide(),
    runAction,
    destroy() {
      offStore();
      d.support?.flush();
      if (agentSince !== null) stats = addAgentTime(stats, Date.now() - agentSince, Date.now());
      if (d.statsFile) {
        try {
          writeFileSync(d.statsFile, JSON.stringify(stats), 'utf8');
        } catch {
          /* best effort */
        }
      }
      popover.destroy();
    },
  };
}
