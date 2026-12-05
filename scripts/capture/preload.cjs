// Capture-harness preload: the same bridge as src/preload/overlay.ts (window.perch), but every call the
// renderer makes to "main" is forwarded to the harness, which stands in for the main process.
const { contextBridge, ipcRenderer } = require('electron');
const on = (ch, map) => (cb) => ipcRenderer.on(ch, (_e, ...a) => cb(...(map ? map(...a) : a)));
const send = (ch, map) => (...a) => ipcRenderer.send(ch, ...(map ? map(...a) : a));
contextBridge.exposeInMainWorld('perch', {
  onInit: on('overlay:init'), onConfig: on('overlay:config'), onPet: on('overlay:pet'), onTrick: on('overlay:trick'), onFrame: on('overlay:frame'),
  onClearEffects: on('overlay:clear-effects'), onSay: on('overlay:say'), onChatOpen: on('overlay:chat-open'),
  onListen: on('overlay:listen'), onSfx: on('overlay:sfx'), onTint: on('overlay:tint', (h) => [typeof h === 'string' ? h : null]),
  setInteractive: send('overlay:set-interactive'), pointerSeen: send('overlay:pointer-seen'), setShape: send('overlay:shape'), gesture: send('overlay:gesture'),
  fetchTarget: send('overlay:fetch-target'), effectsActive: send('overlay:effects-active'), trickDone: send('overlay:trick-done'),
  log: send('overlay:log'), chat: send('overlay:chat'), voiceText: send('overlay:voice-text'), sttProgress: send('overlay:stt-progress'),
  openHelp: send('overlay:open-help'), openSettings: send('overlay:open-settings'),
  // added with the overlay's perf / input changes (src/preload/overlay.ts); the harness only needs them not to throw
  setExtents: send('overlay:extents'), setCompose: send('overlay:compose'), enableMic: send('overlay:enable-mic'),
  onForceIgnore: on('overlay:force-ignore'), onDialog: on('overlay:dialog'),
  // the rest of src/preload/overlay.ts: without them the overlay script stopped at its first missing call (onCompanion)
  // and nothing registered after it (bubbles, the lyrebird) ran in the harness
  onForceInteractive: on('overlay:force-interactive'), onRehit: on('overlay:rehit'), webglFailed: send('overlay:webgl-failed'),
  onCompanion: on('overlay:companion'), onPlay: on('overlay:play'), toy: send('overlay:toy'), choice: send('overlay:choice'),
  bubbleTap: send('overlay:bubble-tap'), onAsk: on('overlay:ask'), askAnswer: send('overlay:ask-answer'),
  onLyre: on('overlay:lyre'), lyreMic: send('overlay:lyre-mic'),
});
