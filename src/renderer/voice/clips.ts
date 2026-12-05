/**
 * Real recorded clips (resources/sounds/manifest.json) played through the shared AudioContext. Browser-only.
 * Keys are `<species>/<id>`; the synthesised Sfx stays the fallback for anything not in the manifest.
 * Loops (purr, pant, wheel, tooth purr) run until `stop(key)` or `stopAll()`.
 * Decoded AudioBuffers are not tied to a context, so they survive the shared context being closed when idle
 * (sfx.ts AUDIO_IDLE_CLOSE_MS); every source is tracked so the context is never closed under a playing clip.
 */
import { SOUND_SCHEME } from '../../shared/ipc.js';
import { trackSource } from './sfx.js';
import { DEFAULT_JITTER, drawJitter, isJitter, type Jitter } from '../../shared/sound-jitter.js';
import type { ClipVoice } from '../../shared/sound-map.js';

interface ClipMeta {
  files: string[];
  durationMs: number;
  loop: boolean;
  /** per-play variation (scripts/sounds/make-pack.mjs); DEFAULT_JITTER when absent */
  jitter?: Jitter;
}
type Manifest = Record<string, Record<string, ClipMeta>>;

export class ClipPlayer {
  private manifest: Manifest | null = null;
  private loading: Promise<Manifest | null> | null = null;
  private buffers = new Map<string, Promise<AudioBuffer | null>>();
  private loops = new Map<string, { src: AudioBufferSourceNode; gain: GainNode }>();
  /** bumped by stop(): a loop whose decode finishes after its stop never starts (review M11) */
  private gen = new Map<string, number>();
  /** called when a listed clip cannot be fetched or decoded (review L20) */
  onMissing: ((key: string) => void) | null = null;
  /** master volume multiplier (Settings ▸ Sounds ▸ Volume); 1 = the default loudness */
  volume = 1;

  private readonly preloaded = new Set<string>();

  constructor(private readonly ctx: () => AudioContext) {}

  private url(rel: string): string {
    return `${SOUND_SCHEME}://clips/${rel}`;
  }

  async load(): Promise<Manifest | null> {
    if (this.manifest) return this.manifest;
    this.loading ??= fetch(this.url('manifest.json'))
      .then((r) => (r.ok ? (r.json() as Promise<Manifest>) : null))
      .then((m) => (this.manifest = m))
      .catch(() => null);
    return this.loading;
  }

  /**
   * Decode every clip in these manifest groups (a species, `land`, `toys`) ahead of use, so the first tap, throw or
   * landing does not wait for a fetch and decode. Each group is decoded once; buffers stay cached like played ones.
   */
  preload(groups: string[]): void {
    if (!this.manifest) return;
    for (const g of groups) {
      if (this.preloaded.has(g)) continue;
      const clips = this.manifest[g];
      if (!clips) continue;
      this.preloaded.add(g);
      for (const id of Object.keys(clips)) void this.buffer(`${g}/${id}`);
    }
  }

  /** True once the manifest is loaded and the key exists (false before load: callers fall back to Sfx). */
  has(key: string): boolean {
    return !!this.meta(key);
  }

  private meta(key: string): ClipMeta | undefined {
    const [species, id] = key.split('/');
    return this.manifest?.[species]?.[id];
  }

  private pickFile(meta: ClipMeta): string | null {
    const a = document.createElement('audio');
    const ogg = meta.files.find((f) => f.endsWith('.ogg'));
    const m4a = meta.files.find((f) => f.endsWith('.m4a'));
    if (ogg && a.canPlayType('audio/ogg; codecs=vorbis')) return ogg;
    if (m4a && a.canPlayType('audio/mp4')) return m4a;
    return meta.files[0] ?? null;
  }

  private buffer(key: string): Promise<AudioBuffer | null> {
    let p = this.buffers.get(key);
    if (p) return p;
    p = (async () => {
      const meta = this.meta(key);
      const file = meta ? this.pickFile(meta) : null;
      if (!file) return null;
      try {
        const res = await fetch(this.url(file));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = await this.ctx().decodeAudioData(await res.arrayBuffer());
        console.info(`[perch sound] loaded ${file} (${buf.duration.toFixed(2)} s)`);
        return buf;
      } catch (err) {
        console.warn(`[perch sound] ${file} failed: ${(err as Error).message}`);
        this.buffers.delete(key); // a failure is not cached: the next play retries
        return null;
      }
    })();
    this.buffers.set(key, p);
    return p;
  }

  /**
   * Play a clip. Returns false synchronously when the key is unknown (so the caller can synthesise instead).
   * @param opts.loop force a loop (default: the manifest's `loop`); loops are keyed so a second play restarts them
   */
  play(key: string, opts: { gain?: number; loop?: boolean; detune?: number; voice?: ClipVoice } = {}): boolean {
    const meta = this.meta(key);
    if (!meta) return false;
    const loop = opts.loop ?? meta.loop;
    // a little variation on every one-shot, so repeats never grate (never on loops, nor on an explicit detune)
    const vary = !loop && opts.detune === undefined ? drawJitter(isJitter(meta.jitter) ? meta.jitter : DEFAULT_JITTER) : null;
    // a pet's own voice (sound-map CLIP_VOICE) shifts the pitch on top of the jitter
    const detune = (vary ? vary.detune : opts.detune ?? 0) + (opts.voice?.semitones ?? 0) || undefined;
    const gen = (this.gen.get(key) ?? 0) + 1;
    this.gen.set(key, gen);
    void this.buffer(key).then((buf) => {
      if (!buf) {
        this.onMissing?.(key);
        return;
      }
      if (loop && this.gen.get(key) !== gen) return; // stopped while decoding
      const ctx = this.ctx();
      if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
      if (loop) this.stop(key);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = loop;
      if (detune) src.detune.value = detune * 100;
      const gain = ctx.createGain();
      const g = Math.max(0.0002, Math.min(1, (opts.gain ?? 0.6) * (loop ? 1 : (opts.voice?.gain ?? 1)) * this.volume));
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(g, ctx.currentTime + 0.02);
      // the voice's timbre: a big dog's rolled-off top, a small dog's thinner low end
      let head: AudioNode = src;
      for (const [type, hz] of [['lowpass', opts.voice?.lowpassHz], ['highpass', opts.voice?.highpassHz]] as const) {
        if (!hz) continue;
        const f = ctx.createBiquadFilter();
        f.type = type;
        f.frequency.value = hz;
        f.Q.value = 0.7;
        head = head.connect(f);
      }
      head.connect(gain).connect(ctx.destination);
      trackSource(src);
      src.start(vary?.delayMs ? ctx.currentTime + vary.delayMs / 1000 : 0);
      console.info(`[perch sound] play ${key}${loop ? ' (loop)' : ''} gain ${g.toFixed(2)} detune ${(detune ?? 0).toFixed(2)} delay ${vary?.delayMs ?? 0}${opts.voice?.lowpassHz ? ` lp ${opts.voice.lowpassHz}` : ''}${opts.voice?.highpassHz ? ` hp ${opts.voice.highpassHz}` : ''}`);
      if (loop) this.loops.set(key, { src, gain });
      else src.onended = () => gain.disconnect();
    });
    return true;
  }

  /** Fade a loop out over 150 ms. */
  stop(key: string): void {
    this.gen.set(key, (this.gen.get(key) ?? 0) + 1);
    const l = this.loops.get(key);
    if (!l) return;
    this.loops.delete(key);
    const ctx = this.ctx();
    try {
      l.gain.gain.setValueAtTime(l.gain.gain.value, ctx.currentTime);
      l.gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.15);
      l.src.stop(ctx.currentTime + 0.16);
    } catch {
      /* already stopped */
    }
  }

  stopAll(): void {
    for (const key of [...this.loops.keys()]) this.stop(key);
  }
}
