// @ts-nocheck: the imported files exist only in the temp copy that scripts/echo-voice/README.md's command makes
// Bundled (esbuild) with v0.1.9's src/renderer/voice/mimic.ts + src/shared/lyrebird/accent.ts (git show 3c3be3d:…)
// for scripts/echo-voice/baseline-main.cjs: exposes the old renderBirdVoice to a hidden Electron page.
import { renderBirdVoice } from './src/renderer/voice/mimic';
(window as any).renderOld = async (samples: number[], sampleRate: number, seed: number) => {
  const v = await renderBirdVoice({ samples: Float32Array.from(samples), sampleRate }, { seed });
  return v ? Array.from(v.buffer.getChannelData(0)) : null;
};
