import { describe, expect, it } from 'vitest';
import { defaultSettings, migrate, parseSettingsFile, sanitizeSettings, SETTINGS_VERSION } from '../src/shared/settings.js';

describe('settings migration', () => {
  it('returns defaults for garbage', () => {
    expect(migrate(null)).toEqual(defaultSettings());
    expect(migrate('x')).toEqual(defaultSettings());
    expect(parseSettingsFile('{not json')).toEqual(defaultSettings());
  });

  it('migrates a v0 (unversioned) file', () => {
    const s = migrate({ pet: 'slime', size: 'large', tricks: { hearts: true, confetti: false, shake: true }, speed: 'zoomy' });
    expect(s.version).toBe(SETTINGS_VERSION);
    expect(s.petId).toBe('slime');
    expect(s.size).toBe(1.5);
    expect(s.speed).toBe('zoomy');
    // v0 allow-list → v2 deny-list: everything not enabled is disabled
    expect(s.disabledTricks).toContain('confetti');
    expect(s.disabledTricks).not.toContain('hearts');
    expect(s.disabledTricks).not.toContain('shake');
    expect((s as unknown as Record<string, unknown>).pet).toBeUndefined();
  });

  it('migrates a v1 file (enabledTricks → disabledTricks, adds showOverFullscreen)', () => {
    const s = migrate({ version: 1, petId: 'cat', enabledTricks: ['hearts', 'fetch'], walkAround: false });
    expect(s.version).toBe(SETTINGS_VERSION);
    expect(s.walkAround).toBe(false);
    expect(s.disabledTricks.sort()).toEqual(['backflip', 'bubble', 'confetti', 'fireworks', 'petrain', 'shake', 'stickers', 'zoomies']);
    expect(s.showOverFullscreen).toBe(true);
    expect((s as unknown as Record<string, unknown>).enabledTricks).toBeUndefined();
  });

  it('migrates a v2 file: 3D, brain and voice fields get safe defaults (all off)', () => {
    const s = migrate({ version: 2, petId: 'slime', size: 1.5, petColor: 'blue' });
    expect(s.version).toBe(3);
    expect(s.petColors).toEqual({ slime: 'blue' });
    expect(s.quality).toBe('high');
    expect(s.sounds).toBe(false);
    expect(s.smartReplies).toBe(false);
    expect(s.micEnabled).toBe(false);
    expect(s.voiceMode).toBe('off');
    expect(s.brainProvider).toBe('auto');
    expect('petColor' in s).toBe(false);
  });

  it('keeps a current file intact', () => {
    const d = { ...defaultSettings(), petId: 'duck', quips: ['hi'], petPosition: { x: 10, y: 20, displayId: 3 } };
    expect(migrate(d)).toEqual(d);
  });

  it('is tolerant of a newer version', () => {
    const s = migrate({ version: 99, petId: 'slime', futureKey: true });
    expect(s.version).toBe(SETTINGS_VERSION);
    expect(s.petId).toBe('slime');
    expect('futureKey' in s).toBe(false);
  });
});

describe('sanitizeSettings', () => {
  it('drops invalid values and unknown keys', () => {
    const s = sanitizeSettings({
      petId: '../evil',
      size: 3,
      speed: 'ludicrous',
      idleToSleepMinutes: -5,
      quips: ['a', 2, '  '],
      disabledTricks: ['x', 'x', 3],
      petPosition: { x: 'a' },
      hacker: true,
      petColors: { cat: 'orange', '../x': 'y', dog: 'rm -rf' },
      brainProvider: 'skynet',
      brainMaxPerHour: 99999,
      micShortcut: 'rm -rf /',
      whisperModel: 'evil/model',
    });
    expect(s.petId).toBe('cat');
    expect(s.size).toBe(1);
    expect(s.speed).toBe('normal');
    expect(s.idleToSleepMinutes).toBe(1);
    expect(s.quips).toEqual(['a']);
    expect(s.disabledTricks).toEqual(['x']);
    expect(s.petPosition).toBeNull();
    expect('hacker' in s).toBe(false);
    expect(s.petColors).toEqual({ cat: 'orange' });
    expect(s.brainProvider).toBe('auto');
    expect(s.brainMaxPerHour).toBe(600);
    expect(s.micShortcut).toBe('Control+Alt+Space');
    expect(s.whisperModel).toBe('onnx-community/whisper-tiny.en');
  });
  it('merges over a base', () => {
    const base = { ...defaultSettings(), petId: 'slime' };
    expect(sanitizeSettings({ speed: 'lazy' }, base)).toEqual({ ...base, speed: 'lazy' });
  });
});
