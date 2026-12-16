import { app, dialog, globalShortcut, ipcMain, Notification, powerMonitor, protocol, screen, session, shell, systemPreferences } from 'electron';

// Linux / Wayland: force XWayland before anything else touches the display.
// Native Wayland has no always-on-top and no click-through forwarding.
// (The desktop entry also passes --ozone-platform=x11; see electron-builder.yml.)
if (process.platform === 'linux') {
  app.commandLine.appendSwitch('ozone-platform', 'x11');
}

// Memory (perf fix 8, measured on macOS): run the network service inside the main process instead of a ~47 MB
// utility process. Perch only loads its own custom protocols and the odd download. The audio service stays out of
// process for beta.1: moving it in saves another ~47 MB, but its crash/stress test has not run yet, and an audio
// crash would then take the whole app down. Opt in to that with PERCH_INPROC_AUDIO=1; opt out of both with
// PERCH_SPLIT_SERVICES=1.
// Feature switches: the enable-features / disable-features switches are last-one-wins, so every feature goes in
// these two lists and each switch is appended exactly once below.
const enableFeatures: string[] = [];
const disableFeatures: string[] = [];
if (process.platform === 'darwin' && process.env.PERCH_SPLIT_SERVICES !== '1') {
  enableFeatures.push('NetworkServiceInProcess2');
  if (process.env.PERCH_INPROC_AUDIO === '1') disableFeatures.push('AudioServiceOutOfProcess');
}
if (enableFeatures.length) app.commandLine.appendSwitch('enable-features', enableFeatures.join(','));
if (disableFeatures.length) app.commandLine.appendSwitch('disable-features', disableFeatures.join(','));

import { enableLyreMic as enableLyreMicFlow } from './lyre-mic.js';
import { warmPhraseAudio } from './lyre-tts.js';
import path from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { registerIpc, importPetInteractive, pushSettingsChanged } from './ipc.js';
import { registerFriends } from './friends.js';
import { readPhoto, registerMyPet } from './my-pet.js';
import { accessibilityState, OverlayManager, overlayLog, overlayLogTail } from './overlay-manager.js';
import { shouldRelaunchForDeafness } from './click-through.js';
import { PackManager } from './packs.js';
import { PetController } from './pet-controller.js';
import { Household } from './household.js';
import { BehaviourStore } from './behaviour-store.js';
import { FullscreenWatch } from './fullscreen.js';
import { windowWatch } from './window-watch.js';
import { SettingsStore } from './settings-store.js';
import { openSettingsWindow, settingsWindow } from './settings-window.js';
import { registerWardrobeIpc, WardrobeKeeper } from './wardrobe.js';
import { PerchTray } from './tray.js';
import { Brain, helplinesFromApp } from './brain/index.js';
import { cliSpawnHooks } from './brain/cli.js';
import { AgentPoller } from './agents/poller.js';
import { AgentHooks, consentDetail, registerAgentHooksIpc } from './agents/hooks-feature.js';
import { findExecutable } from './brain/detect.js';
import { registerSoundProtocol } from './sounds.js';
import { PET_SCHEME, SOUND_SCHEME } from '../shared/ipc.js';
import { Watch } from './watch/index.js';
import { isAllowedExternalUrl } from '../shared/watch/settings-urls.js';
import { installWebContentsGuards } from './web-security.js';
import { installSpellCheckerOff } from './spellcheck.js';
import { pickWatchLine } from '../shared/watch/lines.js';
import { PowerWatcher } from './power.js';
import { POWER_LIMITS } from '../shared/power.js';
import { installMenu, type MenuHandle } from './menu/index.js';
import { installSupport } from './support.js';
import { Share } from './share/index.js';
import { privacyNote } from '../shared/popover.js';
import { checkForUpdatesFromMenu, registerUpdatesIpc, updateLogLine, Updater } from './updater.js';
import { AUTO_RESTART_LINE, releasePageUrl, UPDATED_BUBBLE_TAP, updatedBubblePendingAtLaunch, updatedSinceLastRun, type RestartBlocker } from '../shared/updates.js';
import { UpdatedBubble } from './updated-bubble.js';
import { StreamMode } from './stream/index.js';
import { debugGuestLines, parseDebugGuests } from './stream/debug-guests.js';
import { registerPetGalleryIpc } from './pet-gallery-ipc.js';
import { installSmokeTest, type SmokeHandle } from './smoke.js';
import { installLogCapture, registerBugReportIpc } from './bug-report.js';
import { logsDirForProfile } from './logs-dir.js';
import { smokeSecondsFrom, SMOKE_EXIT } from '../shared/smoke.js';
import { FocusKeeper } from './focus.js';
import { NoteKeeper } from './notes.js';
import { NoteWindowSet } from './note-windows.js';
import { cheerLine } from '../shared/focus.js';

// A copy started with its own profile (--user-data-dir, a test copy) keeps its logs in that profile, so it never
// writes into the installed app's ~/Library/Logs/Perch (src/main/logs-dir.ts). Before anything reads or writes a log.
const profileLogs = logsDirForProfile(process.argv, app.getPath('userData'));
if (profileLogs) app.setAppLogsPath(profileLogs);

// "Report a bug" (src/main/bug-report.ts): a memory-only copy of Perch's recent log lines, shown before any report
installLogCapture();

const DEMO = process.argv.includes('--demo') || process.env.PERCH_DEMO === '1';
const FAKE_BRAIN = process.env.PERCH_FAKE_BRAIN === '1';
/** `--smoke-test[=N]` (src/main/smoke.ts): temp profile, start, load the overlay, quit with 0. No updates, no watch. */
const SMOKE_SECONDS = smokeSecondsFrom(process.argv, process.env);
const smoke: SmokeHandle | null = SMOKE_SECONDS === null ? null : installSmokeTest(SMOKE_SECONDS);

const PROVIDER_NAMES: Record<string, string> = { claude: 'Claude Code', codex: 'Codex CLI', gemini: 'Gemini CLI', ollama: 'Ollama', local: 'Local only' };

// Menu-bar / tray app: one instance only. A second launch opens Settings,
// which also rescues users whose desktop shows no tray icon.
// The lock lives in the profile (userData), so a second copy only starts with its own --user-data-dir (test copies).
if (!app.requestSingleInstanceLock()) {
  console.log('[perch] Perch is already running with this profile: opening its Den instead of starting a second copy.');
  app.quit();
} else {
  main();
}

/** Electron notifications must stay referenced until closed, or their click handlers can be collected (review L10). */
const liveNotifications = new Set<Notification>();
export function retainNotification(n: Notification): void {
  liveNotifications.add(n);
  const drop = () => liveNotifications.delete(n);
  n.on('close', drop);
  n.on('click', drop);
}

/** Log instead of Electron's modal "A JavaScript error occurred in the main process" (review M8). */
process.on('unhandledRejection', (reason) => console.error('[perch] unhandled rejection:', reason));
process.on('uncaughtException', (err) => console.error('[perch] uncaught exception:', err));

function main(): void {
  // ONE call for every custom scheme: Electron hands the privileged list to child processes as a switch, so a second
  // registerSchemesAsPrivileged call replaces the first. corsEnabled is required because the pages are file:// and
  // every fetch to a custom scheme is cross-origin (review H1).
  protocol.registerSchemesAsPrivileged([
    { scheme: PET_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
    { scheme: SOUND_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
  ]);

  const outDir = path.join(__dirname, '..'); // out/
  const paths = {
    overlayPreload: path.join(outDir, 'preload', 'overlay.js'),
    settingsPreload: path.join(outDir, 'preload', 'settings.js'),
    overlayHtml: path.join(outDir, 'renderer', 'overlay', 'index.html'),
    settingsHtml: path.join(outDir, 'renderer', 'settings', 'index.html'),
    popoverPreload: path.join(outDir, 'preload', 'popover.js'),
    popoverHtml: path.join(outDir, 'renderer', 'popover', 'index.html'),
    notePreload: path.join(outDir, 'preload', 'note.js'),
    noteHtml: path.join(outDir, 'renderer', 'note', 'index.html'),
    iconsDir: app.isPackaged ? path.join(process.resourcesPath, 'icons') : path.join(app.getAppPath(), 'resources', 'icons'),
  };

  let tray: PerchTray | null = null;
  let overlays: OverlayManager | null = null;
  /** Native dialogs while the overlay may be interactive: the overlay steps aside (src/main/dialog-yield.ts). */
  const yieldDialog = <T,>(fn: (signal?: AbortSignal) => T | Promise<T>): Promise<T> => (overlays ? overlays.yieldForDialog(fn) : Promise.resolve(fn()));
  let pet: PetController | null = null;
  let household: Household | null = null;
  let store: SettingsStore | null = null;
  let brain: Brain | null = null;
  let menu: MenuHandle | null = null;
  let share: Share | null = null;
  let updater: Updater | null = null;
  let wardrobe: WardrobeKeeper | null = null;
  // set once Support is installed (later in startup); the wardrobe's Ko-fi button goes through it
  let supportHandle: ReturnType<typeof installSupport> | null = null;
  const supportLinks = (link: 'kofi') => supportHandle?.openLink(link);
  /** Every Settings/Den window may read and drive the updater (updates:* IPC, docs/integration/autoupdate.md). */
  const openSettingsWin = (pane?: string) => {
    menu?.hidePopover();
    const w = openSettingsWindow(paths.settingsPreload, paths.settingsHtml, pane);
    updater?.addWindow(w);
    return w;
  };

  installWebContentsGuards();
  // no spell-check dictionary download: before the app is ready, so every session is covered (src/main/spellcheck.ts)
  installSpellCheckerOff();
  // Windows toasts need the AppUserModelId (the appId in electron-builder.yml) (review L23)
  app.setAppUserModelId('dev.jkl404.perch');
  // a second launch during startup must not open Settings before the IPC handlers exist (review L26)
  let markStarted: () => void = () => undefined;
  const started = new Promise<void>((resolve) => (markStarted = resolve));
  // a second launch, a Dock click (macOS activate) and a tray double-click (win/linux) all open the Den
  const openDen = () => void started.then(() => openSettingsWin());
  app.on('second-instance', openDen);
  app.on('activate', openDen);
  app.on('window-all-closed', () => {
    /* tray app: keep running */
  });
  app.on('will-quit', () => globalShortcut.unregisterAll());
  let quitting = false;
  app.on('before-quit', (e) => {
    updater?.stop();
    wardrobe?.stop();
    household?.stop();
    pet?.stop();
    menu?.destroy();
    menu = null;
    share?.destroy();
    share = null;
    store?.flushSync();
    overlays?.destroy();
    tray?.destroy();
    tray = null; // nothing may rebuild it after this (review L4)
    // the line cache and batch usage are written asynchronously: wait for them once, then really quit (review L3)
    if (!quitting && brain) {
      quitting = true;
      e.preventDefault();
      void Promise.race([brain.flushCache(), new Promise((r) => setTimeout(r, 1500))]).finally(() => app.quit());
    }
  });

  app
    .whenReady()
    .then(async () => {
      if (process.platform === 'darwin') app.dock?.hide();

      store = new SettingsStore(path.join(app.getPath('userData'), 'settings.json'));
      const s = store;
      // read before anything sets it this launch (src/main/support.ts): has Perch run here before? ("Updated to vX")
      const ranBefore = s.get().firstRunAt !== null;
      let tapUpdatedBubble: () => void = () => undefined;
      const packs = new PackManager();
      packs.registerProtocol();
      registerSoundProtocol();
      // Deny-by-default permissions (review H4): only the overlay may request media, and only audio (the mic).
      const overlayOwns = (wc: Electron.WebContents | null) => !!wc && overlays?.displayIdFor(wc.id) !== null && overlays?.displayIdFor(wc.id) !== undefined;
      session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
        const d = details as { mediaTypes?: string[] };
        const audioOnly = permission === 'media' && Array.isArray(d.mediaTypes) && d.mediaTypes.length > 0 && d.mediaTypes.every((t) => t === 'audio');
        callback(audioOnly && overlayOwns(wc));
      });
      session.defaultSession.setPermissionCheckHandler((wc, permission) => permission === 'media' && overlayOwns(wc));
      await packs.scan();
      if (packs.list().length === 0) {
        dialog.showErrorBox('Perch', `No pet packs found in ${packs.builtInDir}. The install looks broken.`);
        app.quit();
        return;
      }

      brain = new Brain({
        getSettings: () => s.get(),
        fake: FAKE_BRAIN || (DEMO && process.env.PERCH_FAKE_BRAIN !== '0'),
        cacheFile: path.join(app.getPath('userData'), 'brain-lines.json'),
        usageFile: path.join(app.getPath('userData'), 'brain-usage.json'),
      });
      const theBrain = brain;
      await theBrain.loadCache().catch(() => undefined);
      // Detection only when Smart replies is on (it never loads a model either way). With it off, the Den's AI brain
      // pane or the consent flow scans on demand.
      if (s.get().smartReplies) void theBrain.rescan().then(() => tray?.rebuild());

      // Everything async happens before the overlays exist: OverlayManager listens to nativeTheme/screen events
      // from its constructor, and those callbacks must never see a null controller (a theme flip during an await
      // used to crash startup). The controller is assigned synchronously right after construction.
      const helplines = helplinesFromApp(app);
      await helplines.load();
      if (!helplines.reviewed) console.warn('[perch] resources/helplines.json has not been human-reviewed (reviewedBy is null)');
      let controller: PetController | null = null;
      let pushDen = (): void => {}; // set once the IPC deps exist
      overlays = new OverlayManager({
        preloadPath: paths.overlayPreload,
        htmlPath: paths.overlayHtml,
        demo: DEMO,
        getConfig: () => controller!.config(), // safe: assigned synchronously below, nothing awaits in between
        getSnapshot: () => controller!.snapshot(),
        getPetGlobalRect: () => controller?.petGlobalRect() ?? null,
        onDisplaysChanged: () => {
          controller?.onDisplaysChanged();
          pushDen(); // the Den's screen list
        },
        getScreenChoice: () => s.get().screen,
        isFullscreen: () => household?.isFullscreen() ?? false,
        onStillDeaf: (why) => {
          // the overlay page heard no pointer even in a fresh window (overlay-manager.ts rebuild): relaunch, at most
          // once every 10 minutes (the time of the last one is kept in userData)
          const file = path.join(app.getPath('userData'), 'deaf-relaunch.json');
          let last: number | null = null;
          try {
            const at = (JSON.parse(readFileSync(file, 'utf8')) as { at?: unknown }).at;
            last = typeof at === 'number' ? at : null;
          } catch {
            /* none yet */
          }
          const now = Date.now();
          if (!shouldRelaunchForDeafness(last, now)) {
            overlayLog(`not relaunching again (last relaunch ${Math.round((now - (last ?? now)) / 1000)} s ago): ${why}`);
            return;
          }
          try {
            writeFileSync(file, JSON.stringify({ at: now }), 'utf8');
          } catch {
            /* best effort */
          }
          overlayLog('relaunching Perch: the overlay stayed deaf after its window was rebuilt');
          app.relaunch();
          app.quit();
        },
        onRepeatedCrash: () => {
          if (s.get().petId !== 'cat') {
            console.error('[perch] switching to the built-in cat after repeated overlay crashes');
            s.update({ petId: 'cat' });
            controller?.refreshPack();
          }
        },
      });
      // overlay.log always starts with a line about this run (version, OS, accessibility), so a log without a deaf
      // line means "it never went deaf", never "unknown"
      overlayLog('overlay started');
      // the household (design/multi-pet/SPEC.md §2.1): one budget, director, ladder and voice lane; one controller
      // per pet. The lead (pets[0]) is the controller the rest of main talks to.
      const bstore = new BehaviourStore(DEMO ? '' : path.join(app.getPath('userData'), 'behaviour-state.json'), s.get().pets[0]?.id);
      household = new Household({ store: s, packs, overlays, brain: theBrain, demo: DEMO, bstore, helplines, onPetsChanged: () => (tray?.rebuild(), menu?.refresh()) });
      const hh = household;
      controller = hh.createLead();
      pet = controller;
      // Share the moment (src/main/share): the daily diary, 📸 photos and 🎬 clips of the pet, the Scrapbook
      share = new Share({ store: s, packs, overlays, lead: () => hh.lead, demo: DEMO, pets: () => hh.residents(), yieldDialog: (fn) => yieldDialog(fn) });
      share.installIpc();
      const theShare = share;
      share.onChanged = () => menu?.refresh();
      // Ctrl+Alt+P: a photo of the pet; Ctrl+Alt+Shift+P: a short clip
      for (const [accel, kind] of [['Control+Alt+P', 'photo'], ['Control+Alt+Shift+P', 'clip']] as const) {
        try {
          if (!globalShortcut.register(accel, () => void (kind === 'photo' ? theShare.photo(hh.lead) : theShare.clip(hh.lead)))) console.warn('[perch] could not register', accel);
        } catch (err) {
          console.warn('[perch] bad capture shortcut:', (err as Error).message);
        }
      }
      const ov = overlays;
      ov.sync();
      hh.startCompanions();
      controller.start();
      // a fullscreen app frontmost closes the attention gates (src/main/fullscreen.ts; event-driven, no polling)
      const fsWatch = new FullscreenWatch((on) => hh.setFullscreen(on));
      hh.pollFullscreen = () => fsWatch.poll();
      app.on('before-quit', () => fsWatch.stop());

      // ---- consent + permission flows ----
      /** Kid-safe replies can be turned off only through this main-process dialog (review M5). */
      const setKidMode = async (on: boolean): Promise<void> => {
        if (on || !s.get().kidMode) {
          s.update({ kidMode: on });
          return;
        }
        const g = await yieldDialog((signal) => dialog.showMessageBox({
      signal,
          type: 'warning',
          title: 'Grown-up check',
          message: 'Turn kid-safe replies off?',
          detail: 'Is a grown-up making this change? With kid-safe replies off, the pet may use the full set of lines and keeps a longer chat history.',
          buttons: ['Yes, a grown-up agrees', 'Keep kid-safe on'],
          defaultId: 1,
          cancelId: 1,
        }));
        if (g.response === 0) s.update({ kidMode: false });
      };
      const enableSmartReplies = async (on: boolean): Promise<void> => {
        if (!on) {
          s.update({ smartReplies: false });
          return;
        }
        // the consent dialog names the provider the Brain will actually use (Ollama without a small model is skipped)
        await theBrain.ensureScanned();
        const choice = s.get().brainProvider;
        const chosen = choice === 'auto' ? theBrain.pickProvider()?.id ?? 'local' : choice;
        if (s.get().kidMode) {
          // Kid-safe replies are on: a grown-up confirms before any text goes to an AI account.
          const g = await yieldDialog((signal) => dialog.showMessageBox({
      signal,
            type: 'warning',
            title: 'Grown-up check',
            message: 'Kid-safe replies are on. Is a grown-up turning this on?',
            detail: 'Smart replies send what is typed or said to the pet to your own AI account (Claude, Codex, Gemini or a local Ollama). Those services usually require users to be 13 or 18 or older. Kid-safe filtering stays on for the replies.',
            buttons: ['Yes, a grown-up agrees', 'Cancel'],
            defaultId: 1,
            cancelId: 1,
          }));
          if (g.response !== 0) {
            s.update({ smartReplies: false });
            return;
          }
        }
        if (!s.get().brainConsentShown) {
          const name = PROVIDER_NAMES[chosen] ?? chosen;
          const r = await yieldDialog((signal) => dialog.showMessageBox({
      signal,
            type: 'question',
            title: 'Smart replies',
            message: `Use ${name} for smart replies?`,
            detail: [
              chosen === 'ollama'
                ? 'Ollama runs locally; nothing leaves this machine.'
                : chosen === 'local'
                  ? 'No AI CLI was found, so only the built-in lines will be used.'
                  : `Perch will call your ${name} login with a short prompt. That uses your ${name} subscription or usage, with the model and hourly cap set in Settings.`,
              '',
              'What is sent: the pet name and species, the time of day, the event (tap, squish, bonk, message…), and the text you type or say. Never the screen, files, window titles or clipboard.',
              '',
              chosen === 'codex'
                ? 'Codex cannot turn tools off entirely; Perch runs it in a read-only sandbox inside an empty temporary folder. It can still read files it is told to, so the prompt tells it not to.'
                : chosen === 'gemini'
                  ? 'Gemini CLI runs with approval mode "plan" (no actions) inside an empty temporary folder. It can still read files; the prompt tells it not to.'
                  : chosen === 'claude'
                    ? 'Claude Code runs with all tools disabled, inside an empty temporary folder.'
                    : '',
              '',
              'Taps use pre-generated lines (refilled in the background); live calls happen only for typed or spoken chat.',
            ]
              .filter((l) => l !== undefined)
              .join('\n'),
            buttons: ['Turn on', 'Cancel'],
            defaultId: 0,
            cancelId: 1,
          }));
          if (r.response !== 0) {
            s.update({ smartReplies: false });
            return;
          }
          s.update({ brainConsentShown: true });
        }
        s.update({ smartReplies: true });
      };

      const enableMic = async (on: boolean): Promise<void> => {
        if (!on) {
          s.update({ micEnabled: false });
          registerMicShortcut(false);
          return;
        }
        if (process.platform === 'darwin') {
          const ok = await yieldDialog(() => systemPreferences.askForMediaAccess('microphone')).catch(() => false);
          if (!ok) {
            void yieldDialog((signal) => dialog.showMessageBox({ signal, type: 'error', message: 'Microphone', detail: 'Perch was not allowed to use the microphone. You can change that in System Settings › Privacy & Security › Microphone.' }));
            s.update({ micEnabled: false });
            return;
          }
        }
        const r = await yieldDialog((signal) => dialog.showMessageBox({
      signal,
          type: 'info',
          title: 'Voice commands',
          message: 'Push-to-talk voice commands',
          detail: [
            `Press ${s.get().micShortcut.replace('Control', 'Ctrl')} (or hold Alt/Option and click the pet) to listen; press again or stop talking for 1.5 s to finish. Perch never listens on its own.`,
            '',
            `Speech is recognised locally with Whisper (${s.get().whisperModel.split('/').pop()}, about 40–80 MB), downloaded once on first use and cached. The microphone is released after every utterance.`,
            '',
            'Simple commands ("dance", "go to sleep", "switch to dragon") run locally. Anything else is sent to the brain only if Smart replies is on.',
          ].join('\n'),
          buttons: ['Turn on', 'Cancel'],
          defaultId: 0,
          cancelId: 1,
        }));
        if (r.response !== 0) {
          s.update({ micEnabled: false });
          return;
        }
        s.update({ micEnabled: true });
        registerMicShortcut(true);
      };

      /**
       * "Let the lyrebird copy your voice" was switched on (the Den). It is the only thing that asks for the mic, and
       * only now: on macOS the system prompt (askForMediaAccess) appears the first time; a refusal (now or earlier)
       * turns the setting back off with a friendly bubble from the lyrebird. Then the overlay checks there is a
       * microphone at all (Windows, Linux and macOS alike) and reports 'no-mic' otherwise (overlay:lyre-mic).
       */
      const enableLyreMic = async (species: 'lyrebird' | 'cockatoo' = 'lyrebird'): Promise<void> => {
        const bird = (): PetController => hh.all().find((p) => p.species() === species) ?? hh.lead;
        await enableLyreMicFlow({
          platform: process.platform,
          status: () => systemPreferences.getMediaAccessStatus('microphone'),
          ask: () => yieldDialog(() => systemPreferences.askForMediaAccess('microphone')),
          setOn: () => s.update(species === 'cockatoo' ? { cockatooCopyVoice: true } : { lyreCopyVoice: true }),
          problem: (p) => bird().lyreMicProblem(p),
          checkMic: () => bird().lyreCheckMic(),
        });
      };

      let listeningToggle = false;
      let listeningReset: NodeJS.Timeout | null = null; // review L2: one reset timer at a time
      const listen = () => {
        if (!s.get().micEnabled || !controller) return;
        listeningToggle = !listeningToggle;
        ov.sendToPetDisplay(controller.snapshot().displayId, 'overlay:listen', { op: listeningToggle ? 'start' : 'stop' });
        if (listeningReset) clearTimeout(listeningReset);
        listeningReset = listeningToggle ? setTimeout(() => (listeningToggle = false), 15_000) : null;
      };
      let micShortcutRegistered: string | null = null;
      const registerMicShortcut = (on: boolean) => {
        if (micShortcutRegistered) {
          try {
            globalShortcut.unregister(micShortcutRegistered);
          } catch {
            /* ignore */
          }
          micShortcutRegistered = null;
        }
        if (!on) return;
        try {
          const ok = globalShortcut.register(s.get().micShortcut, listen);
          if (ok) micShortcutRegistered = s.get().micShortcut;
          else console.warn('[perch] could not register the mic shortcut', s.get().micShortcut);
        } catch (err) {
          console.warn('[perch] bad mic shortcut:', (err as Error).message);
        }
      };
      if (s.get().micEnabled) registerMicShortcut(true);

      // Manual "Quiet" (DND). Ctrl+Alt+Q toggles 1 h of quiet.
      const setQuiet = (untilMs: number | null) => {
        s.update({ dndUntil: untilMs });
        controller?.onQuietChanged();
      };
      const QUIET_SHORTCUT = 'Control+Alt+Q';
      try {
        const ok = globalShortcut.register(QUIET_SHORTCUT, () => {
          const cur = s.get().dndUntil;
          setQuiet(cur !== null && cur > Date.now() ? null : Date.now() + 60 * 60_000);
        });
        if (!ok) console.warn('[perch] could not register', QUIET_SHORTCUT);
      } catch (err) {
        console.warn('[perch] bad quiet shortcut:', (err as Error).message);
      }

      // Feed a treat: Ctrl+Alt+T drops the species favourite.
      const FEED_SHORTCUT = 'Control+Alt+T';
      try {
        if (!globalShortcut.register(FEED_SHORTCUT, () => controller?.feed())) console.warn('[perch] could not register', FEED_SHORTCUT);
      } catch (err) {
        console.warn('[perch] bad feed shortcut:', (err as Error).message);
      }

      // Coding agents: a read-only process poll, 5 s while one works, else 30 s (src/main/agents). Perch's own brain
      // CLI calls are excluded. On macOS a fresh shared `keepwatch status` saying "no agents" lets an idle tick skip ps.
      let watchRef: Watch | null = null;
      const poller = new AgentPoller({
        warn: (m) => console.warn('[perch agents]', m),
        agentsHint: (maxAgeMs) => {
          const st = watchRef?.peekKeepwatchStatus(maxAgeMs);
          return st && st.agentsKnown ? st.agents : null;
        },
      });
      cliSpawnHooks.onSpawn = (pid) => poller.excludePid(pid);
      cliSpawnHooks.onExit = (pid) => poller.unexcludePid(pid);
      poller.on('event', (ev) => {
        controller?.onAgentEvent(ev, poller.sessions());
        menu?.onAgents(poller.sessions().filter((x) => x.state === 'working').length);
        tray?.rebuild();
      });
      // paused: the pet reacts to nothing, so the agents poller (a `ps` spawn every 5-30 s) is suspended until unpause
      const syncPoller = () => {
        const on = s.get().agentsEnabled && !s.get().paused && !DEMO;
        if (on && !poller.running) poller.start();
        else if (!on && poller.running) poller.stop();
      };
      syncPoller();
      s.onChange(syncPoller);
      app.on('before-quit', () => poller.stop());

      // Privacy watch + btw infos (src/main/watch, design/watch/WIRING.md). Agent sessions come from the poller above.
      const pet0 = controller;
      const watch = new Watch({
        getSettings: () => s.get(),
        idleSeconds: () => powerMonitor.getSystemIdleTime(),
        agents: async () =>
          poller.running
            ? poller.sessions().map((a) => ({ agent: a.agent, pid: a.pid, activity: a.state === 'working' ? ('working' as const) : ('idle' as const) }))
            : [],
        gate: () => pet0.btwAllowed(),
        userDataDir: app.getPath('userData'),
        patchWatchSettings: (patch) => s.update({ watch: { ...s.get().watch, ...patch } }),
        notify: (n) => {
          if (!Notification.isSupported()) return;
          const note = new Notification({ title: n.title, body: n.body, silent: true });
          note.on('click', () => {
            if (isAllowedExternalUrl(n.settingsUrl)) void shell.openExternal(n.settingsUrl);
          });
          retainNotification(note);
          note.show();
        },
      });
      watchRef = watch;
      watch.on('micOn', (e) => pet0.watchAlert('mic', e.message));
      watch.on('cameraOn', (e) => pet0.watchAlert('camera', e.message));
      watch.on('recordingLight', (e) => pet0.setRecordingLight(e.on));
      let shyTimer: NodeJS.Timeout | null = null; // review L1: a quick on→off must not hide the pet afterwards
      watch.on('shy', (e) => {
        if (shyTimer) clearTimeout(shyTimer);
        shyTimer = null;
        if (e.on) {
          // the cameraOn bubble shows for a moment before the pet leaves
          shyTimer = setTimeout(() => {
            shyTimer = null;
            // streamer mode may have come on during the 2.5 s: it overrides shy (docs/STREAMING.md)
            if (watch.snapshot().shy && !s.get().streamerMode) pet0.hideShy(e.reason);
          }, 2500);
        } else pet0.returnFromShy();
      });
      watch.on('btw', (e) => pet0.btw(e));
      watch.on('tip', (e) => pet0.say({ text: e.message.text, emoji: e.message.emoji }));
      watch.on('privacyStatus', () => (tray?.rebuild(), menu?.refresh()));
      watch.on('error', (e) => console.warn('[perch:watch]', e.scope, e.message));
      if (!DEMO && !smoke) watch.start();
      app.on('before-quit', () => watch.stop());

      // Demo-mode test hook (docs/GALLERY.md): PERCH_DEMO_EVENTS=agentQuiet,micOn,recording plays those reactions
      // 2 s after start and again every 15 s, 2.5 s apart, as if the poller / watch had fired them.
      const demoEvents = DEMO ? (process.env.PERCH_DEMO_EVENTS ?? '').split(',').map((x) => x.trim()).filter(Boolean) : [];
      if (demoEvents.length) {
        const pickDemoLine = (trigger: 'micOn' | 'cameraOn') =>
          pickWatchLine(trigger, s.get().petId, [], { app: 'Zoom', name: pet0.petName() }, Math.random);
        const play = () => demoEvents.forEach((name, i) => setTimeout(() => pet0.demoEvent(name, pickDemoLine), i * 2500));
        setTimeout(play, 2000);
        setInterval(play, 15_000).unref();
        console.log('[perch] demo events:', demoEvents.join(', '));
      }

      const openSettings = (pane?: string) => void openSettingsWin(pane);

      // Auto-update (src/main/updater.ts). Off in dev and unsigned mac builds, with one log line.
      const canBubble = () => {
        const now = Date.now();
        return !pet0.isShy() && !pet0.dnd(now) && !pet0.quietHours(now) && s.get().speechBubbles && !s.get().paused;
      };
      updater = new Updater({
        store: s,
        quiet: () => ({ dnd: pet0.dnd(), quietHours: pet0.quietHours(), shy: pet0.isShy() }),
        canBubble,
        say: (text) => pet0.say({ text }),
        // "Restart automatically after updates" (src/main/auto-restart.ts): what a restart would interrupt now
        idleSeconds: () => powerMonitor.getSystemIdleTime(),
        restartBlockers: async () => {
          const out: RestartBlocker[] = [];
          const pets = hh.all();
          const page = await ov.busyFlags();
          if (page.hold || pets.some((p) => p.stateView().mode === 'drag' || p.stateView().mode === 'fall')) out.push('hold');
          if (page.mic) out.push('mic');
          if (page.chat || pets.some((p) => p.isChatting())) out.push('chat');
          const den = settingsWindow();
          if (den && !den.isDestroyed()) {
            const busy = await Promise.race([
              den.webContents.executeJavaScript('typeof window.__perchDenBusy === "function" ? window.__perchDenBusy() : false', false).catch(() => false),
              new Promise((r) => setTimeout(() => r(false), 1000)),
            ]);
            if (busy === true) out.push('den');
          }
          if (hh.isFullscreen()) out.push('fullscreen');
          if (pet0.isShy() || pet0.isRecording()) out.push('meeting');
          if (pet0.askShowing()) out.push('agent');
          return out;
        },
        sayRestartLine: () => {
          if (!canBubble()) return false;
          pet0.say({ text: AUTO_RESTART_LINE });
          return true;
        },
        prepareRestart: () => {
          for (const p of hh.all()) p.savePositionNow();
          s.flushSync();
          bstore.flushSync();
        },
        openAbout: () => openSettings('about'),
        retainNotification,
        // the popover banner is fed through MenuState; refresh() is a no-op while the popover is closed
        onState: () => menu?.refresh(),
      });
      registerUpdatesIpc(updater, ipcMain);
      // The one "Updated to vX" bubble after an update; a tap opens what's new. Never on a fresh install. It stays
      // pending (across relaunches) until Quiet and quiet hours are over and you are at the computer, then shows once;
      // a newer install drops it (src/main/updated-bubble.ts).
      const thisVersion = app.getVersion();
      const lastRun = s.get().lastRunVersion;
      const pendingNow = updatedBubblePendingAtLaunch(s.get().updatedBubblePendingFor, lastRun, thisVersion, ranBefore);
      if (updatedSinceLastRun(lastRun, thisVersion, ranBefore)) console.log(`[perch updates] updated to ${thisVersion}`);
      if (lastRun !== thisVersion || s.get().updatedBubblePendingFor !== pendingNow) s.update({ lastRunVersion: thisVersion, updatedBubblePendingFor: pendingNow });
      const updatedBubble = new UpdatedBubble({
        current: thisVersion,
        pending: () => s.get().updatedBubblePendingFor,
        setPending: (v) => {
          s.update({ updatedBubblePendingFor: v });
          s.flushSync();
        },
        quiet: () => ({ dnd: pet0.dnd(), quietHours: pet0.quietHours(), shy: pet0.isShy() }),
        canTalk: () => canBubble() && !pet0.introducing() && pet0.stateView().mode !== 'sleep',
        idleSeconds: () => powerMonitor.getSystemIdleTime(),
        say: (text) => pet0.say({ text, tap: UPDATED_BUBBLE_TAP }),
        log: updateLogLine,
      });
      if (!smoke && !DEMO) updatedBubble.start();
      app.on('before-quit', () => updatedBubble.stop());
      tapUpdatedBubble = () => {
        // only a bubble said in the last 10 minutes; the URL is built here from this build's version
        const updatedBubbleAt = updatedBubble.shownAt;
        if (!updatedBubbleAt || Date.now() - updatedBubbleAt > 10 * 60_000) return;
        void shell.openExternal(releasePageUrl(thisVersion));
      };

      // The wardrobe (src/main/wardrobe.ts): a found accessory about every 3 days of use; local, never bought.
      wardrobe = new WardrobeKeeper({
        store: s,
        holdGifts: () => {
          const now = Date.now();
          return pet0.isShy() || pet0.dnd(now) || pet0.quietHours(now) || s.get().paused || pet0.isRecording() || hh.isFullscreen();
        },
        // nothing while you type or are away, and within the interruption budget (the reveal is a set piece)
        momentOk: (heldForMs) => pet0.canRevealFind(heldForMs),
        reveal: (_item, line) => pet0.revealFind(line),
        petsAction: (a) => hh.petsAction(a),
      });
      registerBugReportIpc(ipcMain, {
        settings: () => ({ ...s.get() }) as Record<string, unknown>,
        pets: () => hh.all().map((p) => p.species()),
        fromSettings: (e) => !!e.senderFrame && e.senderFrame === e.sender.mainFrame && settingsWindow()?.webContents === e.sender,
        clicks: () => overlays?.clickHealth() ?? '',
        overlayLog: () => overlayLogTail(40),
      });
      registerWardrobeIpc(ipcMain, {
        store: s,
        fromSettings: (e) => !!e.senderFrame && e.senderFrame === e.sender.mainFrame && settingsWindow()?.webContents === e.sender,
        yieldDialog,
        openKofi: () => supportLinks?.('kofi') ?? Promise.resolve(),
      });
      wardrobe.start();
      if (!smoke) void updater.start().catch((err) => console.error('[perch updates] could not start:', err));
      // Streamer mode + Twitch chat (src/main/stream, docs/STREAMING.md). Streamer mode overrides shy: the camera is on
      // while streaming. Twitch chat leaves the computer, so kid-safe mode asks a grown-up first.
      const enableTwitchChat = async (on: boolean): Promise<void> => {
        if (on && s.get().kidMode) {
          const g = await yieldDialog((signal) => dialog.showMessageBox({
      signal,
            type: 'warning',
            title: 'Grown-up check',
            message: 'Kid-safe mode is on. Is a grown-up turning on Twitch chat?',
            detail: 'Perch will connect to Twitch and read one channel\'s chat, without logging in. Viewers can then make the pet do a treat, pets, a trick or a dance. Nothing is ever sent to the chat, and chat words never reach the pet.',
            buttons: ['Yes, a grown-up agrees', 'Cancel'],
            defaultId: 1,
            cancelId: 1,
          }));
          if (g.response !== 0) {
            s.update({ twitchChat: false });
            return;
          }
        }
        s.update({ twitchChat: on });
      };
      let pushStream: () => void = () => undefined;
      // dev aid (unpackaged builds only, src/main/stream/debug-guests.ts): PERCH_DEBUG_GUESTS=<n>[,<delay ms>[,<stay ms>]]
      const debugGuests = !app.isPackaged ? parseDebugGuests(process.env.PERCH_DEBUG_GUESTS) : null;
      const stream = new StreamMode({
        store: s,
        overlays: ov,
        pet: controller,
        preloadPath: paths.overlayPreload,
        htmlPath: paths.overlayHtml,
        demo: DEMO,
        onStatus: () => pushStream(),
        guestLimits: debugGuests?.stayMs ? { stayMs: debugGuests.stayMs } : undefined,
      });
      app.on('before-quit', () => stream.stop());
      if (debugGuests) {
        // the same path a chat line takes (StreamMode.onChat), so the switches, the limits and the name rules all apply
        setTimeout(() => {
          for (const m of debugGuestLines(debugGuests.count)) stream.onChat(m);
        }, debugGuests.delayMs);
      }
      s.onChange((_next, changed) => {
        if (!changed.includes('streamerMode')) return;
        watch.reevaluateShy();
        if (s.get().streamerMode && pet0.isShy()) pet0.returnFromShy();
        // going live during quiet hours: the pet was put to sleep by the clock, so wake it for the stream
        if (s.get().streamerMode && pet0.stateView().mode === 'sleep') pet0.wake();
        pet0.republish(); // the recording dot and quiet flag follow streamer mode
      });
      // "Answer from Perch" (opt-in, off by default): Claude Code hooks + a private local socket (src/main/agents/hooks-feature.ts).
      // Off, nothing runs and nothing is read beyond the process list.
      const agentHooks = new AgentHooks({
        store: s,
        userDataDir: app.getPath('userData'),
        findNode: () => findExecutable('node'),
        pet: () => controller,
        warn: (m) => console.warn('[perch hooks]', m),
        onStatus: () => menu?.refresh(),
        confirm: async (file) => {
          const r = await yieldDialog((signal) => dialog.showMessageBox({
            signal,
            type: 'question',
            title: 'Answer from Perch',
            message: 'Add Perch’s hooks to Claude Code?',
            detail: consentDetail(file),
            buttons: ['Add hooks', 'Cancel'],
            defaultId: 1,
            cancelId: 1,
          }));
          return r.response === 0;
        },
      });
      if (!DEMO && !smoke) void agentHooks.sync();
      s.onChange((_next, changed) => {
        if (changed.some((k) => k === 'paused' || k === 'dndUntil' || k === 'speechBubbles' || k === 'agentsEnabled' || k === 'quietHours' || k === 'streamerMode')) agentHooks.recheck();
      });
      app.on('before-quit', () => void agentHooks.stop());
      registerAgentHooksIpc(ipcMain, agentHooks, (e) => !!e.senderFrame && e.senderFrame === e.sender.mainFrame && settingsWindow()?.webContents === e.sender);
      const deps = {
        store: s, packs, overlays: ov, pet: controller, household: hh, brain: theBrain, enableSmartReplies, enableMic, enableLyreMic, setKidMode, onBrainsChanged: () => tray?.rebuild(), openSettings,
        enableTwitchChat, streamStatus: () => stream.status(), showStreamWindow: () => stream.showWindow(), clearStreamGuests: () => stream.clearGuests(),
        answerAsk: (id: string, decision: 'allow' | 'deny') => void agentHooks.answer(id, decision),
        tapSupportHint: () => void supportHandle?.tapHint(),
        tapUpdatedBubble: () => tapUpdatedBubble(),
      };
      pushStream = () => pushSettingsChanged(deps);
      registerIpc(deps);
      // the lyrebird's learned phrases: fetch the system voice's audio in the background (macOS; src/main/lyre-tts.ts)
      if (!DEMO && !smoke) {
        setTimeout(() => {
          if (hh.all().some((x) => x.species() === 'lyrebird')) void warmPhraseAudio(s.get().lyrePhrases);
        }, 60_000).unref?.();
      }
      registerPetGalleryIpc(deps);
      registerFriends({ store: s, packs, overlays: ov, household: hh, yieldDialog, openDen: openSettings, push: () => pushSettingsChanged(deps), photoFor: (id) => readPhoto(app.getPath('userData'), id) });
      registerMyPet({ store: s, household: hh, userDataDir: app.getPath('userData'), yieldDialog, push: () => pushSettingsChanged(deps) });
      s.onChange(() => pushSettingsChanged(deps));
      pushDen = () => pushSettingsChanged(deps);
      // "Perch on windows": the Den shows "not available" once window positions cannot be read; the helper ends with us
      windowWatch.onStatus = () => pushSettingsChanged(deps);
      app.on('before-quit', () => windowWatch.stop());
      // supporting Perch (src/main/support.ts): the tap tally, the milestone card, the Ko-fi link behind the grown-up check
      const leadPet = controller;
      const support = (supportHandle = installSupport({
        store: s,
        tallyFile: DEMO ? undefined : path.join(app.getPath('userData'), 'support.json'),
        quiet: (now) => leadPet.dnd(now) || leadPet.quietHours(now),
        meeting: () => leadPet.isShy() || leadPet.isRecording(),
        petName: () => leadPet.petName(),
        hintBusy: () => {
          const st = s.get();
          return leadPet.isShy() || leadPet.isRecording() || hh.isFullscreen() || st.paused || !st.speechBubbles || leadPet.stateView().mode === 'sleep' || leadPet.introducing();
        },
        sayHint: (text, tap) => leadPet.say({ text, emoji: ['☕'], tap }),
        forceCard: !app.isPackaged && process.env.PERCH_SUPPORT_CARD === '1',
      }));
      // Focus with your pet (src/main/focus.ts): opt-in from the popover; no timer runs unless a session does
      const focusKeeper = new FocusKeeper({
        file: DEMO ? undefined : path.join(app.getPath('userData'), 'focus.json'),
        idleSec: () => powerMonitor.getSystemIdleTime(),
        cheer: () => void leadPet.focusCheer(cheerLine()),
        todoTicked: () => leadPet.focusTodoHappy(),
        feedTreat: () => leadPet.feed(),
        onChange: () => {
          // the quiet flag and the book prop follow the session: every pet settles (or wakes up) at once
          for (const p of hh.residents()) p.onQuietChanged();
          menu?.refresh();
        },
      });
      app.on('before-quit', () => focusKeeper.destroy());
      powerMonitor.on('suspend', () => focusKeeper.setLocked(true));
      powerMonitor.on('lock-screen', () => focusKeeper.setLocked(true));
      powerMonitor.on('resume', () => focusKeeper.setLocked(false));
      powerMonitor.on('unlock-screen', () => focusKeeper.setLocked(false));
      // "Deliver a note" (src/main/notes.ts): only on request from the menu; each note is its own small window
      const noteWindows = new NoteWindowSet({
        preload: paths.notePreload,
        html: paths.noteHtml,
        dismissed: (id) => noteKeeper.dismiss(id),
        moved: (id, x, y) => noteKeeper.moved(id, x, y),
      });
      const noteKeeper = new NoteKeeper({
        file: DEMO ? undefined : path.join(app.getPath('userData'), 'notes.json'),
        pet: (id) => {
          const pc = (id && hh.pet(id)) || leadPet;
          const st = pc.stateView();
          const d = screen.getAllDisplays().find((x) => x.id === st.displayId) ?? screen.getDisplayNearestPoint({ x: Math.round(st.x), y: Math.round(st.y) });
          return { petId: pc.petId, name: pc.petName(), x: st.x, width: pc.dims().width, walkSpeed: pc.walkSpeed(), area: d.workArea, canWalk: !s.get().paused && !pc.isShy() };
        },
        workAreas: () => {
          const primary = screen.getPrimaryDisplay();
          return [primary, ...screen.getAllDisplays().filter((d) => d.id !== primary.id)].map((d) => d.workArea);
        },
        errand: (petId, plan, hooks) => hh.deliverNoteErrand(petId, plan, hooks),
        carry: (v) => hh.carryNote(v),
        cheer: (petId) => hh.pet(petId)?.noteDelivered(),
        say: (petId, text) => hh.pet(petId)?.say({ text }),
        windows: noteWindows,
        onChange: () => menu?.refresh(),
      });
      noteKeeper.start();
      // shy mode (a screen share, the camera): the notes are private text, so they hide with the pet
      leadPet.onShyChange = (on) => noteKeeper.setHidden(on);
      noteKeeper.setHidden(leadPet.isShy());
      // a screen unplugged or rearranged: every note comes back onto one
      screen.on('display-added', () => noteKeeper.displaysChanged());
      screen.on('display-removed', () => noteKeeper.displaysChanged());
      screen.on('display-metrics-changed', () => noteKeeper.displaysChanged());
      app.on('before-quit', () => {
        noteKeeper.destroy();
        noteWindows.destroy();
      });
      menu = installMenu({
        notes: noteKeeper,
        focus: focusKeeper,
        store: s,
        packs,
        pet: controller,
        household: hh,
        popoverPreload: paths.popoverPreload,
        popoverHtml: paths.popoverHtml,
        openDen: openSettings,
        brainStatuses: () => theBrain.statuses(),
        privacy: () => {
          const w = watch.snapshot();
          const a = w.availability;
          const reason = a && a.kind !== 'ok' ? a.reason : null;
          return { mic: !!w.privacy?.micInUse, camera: !!w.privacy?.cameraInUse, note: privacyNote(reason), keepwatch: reason === 'no-keepwatch' };
        },
        rescanWatch: () => watch.rescan(),
        enableSmartReplies,
        setQuiet,
        statsFile: DEMO ? undefined : path.join(app.getPath('userData'), 'day-stats.json'),
        share,
        updates: {
          menuUpdate: () => updater?.menuUpdate(),
          restart: () => updater?.restart(),
          later: () => updater?.later(),
          openRelease: () => updater?.openRelease(),
          checkNow: () => checkForUpdatesFromMenu(),
        },
        support,
        hookSessions: () => agentHooks.sessions(),
      });
      const theMenu = menu;

      tray = new PerchTray({
        store: s,
        packs,
        pet: controller,
        iconsDir: paths.iconsDir,
        openSettings,
        importPet: async () => {
          await importPetInteractive(deps);
        },
        brainStatuses: () => theBrain.statuses(),
        rescanBrains: async () => {
          await theBrain.rescan();
          tray?.rebuild();
          pushSettingsChanged(deps);
        },
        brainStatusLine: () => theBrain.status(),
        enableSmartReplies,
        enableMic,
        setKidMode,
        listen,
        setQuiet,
        watch: { status: () => watch.snapshot(), rescan: () => watch.rescan() },
        onClick: (bounds) => theMenu.onTrayClick(bounds),
        onHover: () => theMenu.onTrayHover(),
        onDoubleClick: () => openSettings('home'),
        checkForUpdates: checkForUpdatesFromMenu,
        openSupport: () => support.openSupportPage(),
      });

      powerMonitor.on('suspend', () => {
        controller?.onSystemEvent('lock');
        controller?.setSuspended(true);
      });
      powerMonitor.on('lock-screen', () => {
        controller?.onSystemEvent('lock');
        controller?.setSuspended(true);
      });
      powerMonitor.on('resume', () => {
        controller?.setSuspended(false);
        controller?.onSystemEvent('resume');
      });
      powerMonitor.on('unlock-screen', () => {
        controller?.setSuspended(false);
        controller?.onSystemEvent('unlock');
      });
      if (process.platform === 'darwin') powerMonitor.on('user-did-become-active', () => controller?.onSystemEvent('active'));
      // the deaf-page check pauses while no app can get pointer events (locked, asleep, another user's session)
      for (const [ev, reason, away] of [
        ['lock-screen', 'locked', true],
        ['unlock-screen', 'locked', false],
        ['suspend', 'asleep', true],
        ['resume', 'asleep', false],
        ['user-did-resign-active', 'session', true],
        ['user-did-become-active', 'session', false],
      ] as const) {
        (powerMonitor.on as (e: string, fn: () => void) => void).call(powerMonitor, ev, () => overlays?.setSystemAway(reason, away));
      }
      // Chromium's accessibility mode switching on or off (an AX client): logged, the overlays re-armed and watched
      // Chromium's accessibility mode switching (an AX client): logged, the overlays re-armed and watched. The event's own
      // flag can be stale (AXManualAccessibility fires it with `false` and the mode turns on later, Electron 45), so the
      // manager reads the state itself, and also notices a change that came without an event on its 2 s re-arm tick.
      app.on('accessibility-support-changed', () => {
        if (overlays) overlays.onAccessibilityChanged();
        else overlayLog(`accessibility ${accessibilityState()} (a screen reader, an automation or another accessibility client)`);
      });

      // Power awareness (perf fix 7): battery / thermal / speed limit from powerMonitor, macOS Low Power Mode from
      // the shared `keepwatch status` (no extra spawn while the privacy poll keeps it fresh; a 60 s refresh otherwise).
      const applyPower = (p: keyof typeof POWER_LIMITS) => {
        const m = POWER_LIMITS[p].pollMultiplier;
        poller.setIntervalMultiplier(m);
        watch.setIntervalMultiplier(m);
        controller?.setPowerProfile(p);
      };
      const power = new PowerWatcher(powerMonitor, (p, why) => {
        console.log(`[perch power] ${p} (battery ${why.onBattery}, low power ${why.lowPowerMode}, thermal ${why.thermal}, speed limit ${why.speedLimit ?? '-'})`);
        applyPower(p);
      });
      applyPower(power.profile);
      watch.onKeepwatchStatus((st) => {
        if (st) power.setLowPowerMode(st.lowPowerMode);
      });
      if (process.platform === 'darwin') {
        // Low Power Mode only changes how the pet is drawn: no refresh while paused (unpause redraws with the next one)
        const lpm = setInterval(() => {
          if (!s.get().paused) void watch.refreshKeepwatchStatus(60_000);
        }, 60_000);
        lpm.unref();
        void watch.refreshKeepwatchStatus(60_000);
        app.on('before-quit', () => clearInterval(lpm));
      }
      powerMonitor.on('resume', () => power.refresh());

      if (DEMO) console.log('[perch] demo mode: cycling every trick every 3 s' + (theBrain ? ' (fake brain)' : ''));
      markStarted();
    })
    .catch((err) => {
      console.error('[perch] failed to start:', err);
      smoke?.fail(SMOKE_EXIT.startupFailed, String((err as Error)?.message ?? err));
      dialog.showErrorBox('Perch could not start', String((err as Error).stack ?? err));
      app.quit();
    });
}
