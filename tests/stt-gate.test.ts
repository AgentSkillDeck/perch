import { beforeEach, describe, expect, it, vi } from 'vitest';

// Cheap stand-in for the real library: `pipeline` resolves to a fake ASR callable.
const pipelineMock = vi.fn(async () => Object.assign(async () => ({ text: ' hello ' }), {}));

vi.mock('@huggingface/transformers', () => ({
  pipeline: pipelineMock,
  env: {
    allowLocalModels: true,
    allowRemoteModels: true,
    useBrowserCache: false,
    useCustomCache: false,
    customCache: null,
    backends: { onnx: { wasm: {}, webgpu: {} } },
  },
}));

describe('Stt gate', () => {
  beforeEach(() => {
    pipelineMock.mockClear();
  });

  it('does not load a model at import time or in the constructor', async () => {
    const { Stt } = await import('../src/renderer/voice/stt.js');
    expect(pipelineMock).not.toHaveBeenCalled();
    expect(Stt.loaded).toBe(false);

    const stt = new Stt({ model: 'onnx-community/whisper-tiny.en' });
    expect(stt.listening).toBe(false);
    expect(pipelineMock).not.toHaveBeenCalled();
    expect(Stt.loaded).toBe(false);
  });

  it('only preload() creates the pipeline', async () => {
    const { Stt } = await import('../src/renderer/voice/stt.js');
    const progress: unknown[] = [];
    const stt = new Stt({ model: 'onnx-community/whisper-tiny.en', onProgress: (p) => progress.push(p) });
    expect(Stt.loaded).toBe(false);

    await stt.preload();

    expect(pipelineMock).toHaveBeenCalledTimes(1);
    const args = pipelineMock.mock.calls[0] as unknown as [string, string, { device: string; dtype: unknown }];
    expect(args[0]).toBe('automatic-speech-recognition');
    expect(args[1]).toBe('onnx-community/whisper-tiny.en');
    expect(['wasm', 'webgpu']).toContain(args[2].device);
    expect(Stt.loaded).toBe(true);

    // A second preload (same model) reuses the pipeline.
    await stt.preload();
    expect(pipelineMock).toHaveBeenCalledTimes(1);
  });

  it('configures the transformers env for remote models + browser cache', async () => {
    const tf = await import('@huggingface/transformers');
    const { Stt } = await import('../src/renderer/voice/stt.js');
    await new Stt({ model: 'onnx-community/whisper-tiny.en' }).preload();
    expect(tf.env.allowLocalModels).toBe(false);
    expect(tf.env.useBrowserCache).toBe(true);
  });

  it('stop() without start() resolves to an empty string and dispose is safe', async () => {
    const { Stt } = await import('../src/renderer/voice/stt.js');
    const stt = new Stt({ model: 'onnx-community/whisper-tiny.en' });
    await expect(stt.stop()).resolves.toBe('');
    expect(() => stt.dispose()).not.toThrow();
    await expect(stt.start()).rejects.toThrow(/disposed/);
  });
});
