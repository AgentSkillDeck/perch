/** The logs folder follows the profile when a run is given one (src/main/logs-dir.ts). */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { logsDirForProfile, PROFILE_LOGS_FOLDER, userDataDirSwitch } from '../src/main/logs-dir.js';

const src = (file: string) => readFileSync(path.join(__dirname, '..', 'src', 'main', file), 'utf8');

const INSTALLED = ['/Applications/Perch.app/Contents/MacOS/Perch'];
const TEST_COPY = ['/x/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron', '.', '--user-data-dir=/tmp/demo-prof', '--remote-debugging-port=9462'];

describe('userDataDirSwitch', () => {
  it('is empty for a normal launch', () => {
    expect(userDataDirSwitch(INSTALLED)).toBe('');
    expect(userDataDirSwitch([...INSTALLED, '--demo', '--smoke-test=5'])).toBe('');
    expect(userDataDirSwitch([])).toBe('');
  });
  it('reads --user-data-dir=<dir>', () => {
    expect(userDataDirSwitch(TEST_COPY)).toBe('/tmp/demo-prof');
    expect(userDataDirSwitch(['Perch.exe', '--user-data-dir=C:\\Temp\\demo prof'])).toBe('C:\\Temp\\demo prof');
  });
  it('ignores an empty value and look-alike flags', () => {
    expect(userDataDirSwitch(['x', '--user-data-dir='])).toBe('');
    expect(userDataDirSwitch(['x', '--user-data-dir'])).toBe('');
    expect(userDataDirSwitch(['x', '--no-user-data-dir=/tmp/a', '--user-data-directory=/tmp/b'])).toBe('');
  });
});

describe('logsDirForProfile', () => {
  it('keeps the default for a normal run (the installed app writes to ~/Library/Logs/Perch)', () => {
    expect(logsDirForProfile(INSTALLED, '/Users/sam/Library/Application Support/Perch')).toBeNull();
    expect(logsDirForProfile([...INSTALLED, '--demo'], '/Users/sam/Library/Application Support/Perch')).toBeNull();
  });

  it('puts the logs inside the profile when --user-data-dir was passed', () => {
    expect(logsDirForProfile(TEST_COPY, '/tmp/demo-prof')).toBe(path.resolve('/tmp/demo-prof', PROFILE_LOGS_FOLDER));
  });

  it('uses the profile Electron resolved, not the raw switch (a relative --user-data-dir)', () => {
    expect(logsDirForProfile(['electron', '.', '--user-data-dir=demo-prof'], '/private/tmp/demo-prof')).toBe(path.resolve('/private/tmp/demo-prof', 'logs'));
  });

  it('is always absolute, which app.setAppLogsPath needs', () => {
    const dir = logsDirForProfile(['electron', '.', '--user-data-dir=demo-prof'], 'demo-prof');
    expect(path.isAbsolute(dir as string)).toBe(true);
    expect(dir).toBe(path.resolve('demo-prof', 'logs'));
  });

  it('never points outside the profile', () => {
    const dir = logsDirForProfile(TEST_COPY, '/tmp/demo-prof');
    expect(dir).not.toBeNull();
    expect(path.relative('/tmp/demo-prof', dir as string).startsWith('..')).toBe(false);
    expect(dir).not.toMatch(/Library[\\/]Logs/);
  });

  it('keeps the default when there is no profile path to follow', () => {
    expect(logsDirForProfile(TEST_COPY, '')).toBeNull();
  });
});

describe('the wiring in main', () => {
  it('moves the logs before anything writes or captures a log line', () => {
    const index = src('index.ts');
    const moved = index.indexOf("logsDirForProfile(process.argv, app.getPath('userData'))");
    expect(moved).toBeGreaterThan(-1);
    expect(index).toContain('if (profileLogs) app.setAppLogsPath(profileLogs);');
    // the real argv, never app.commandLine: Chromium adds its own user-data-dir switch there
    expect(index).not.toContain("getSwitchValue('user-data-dir')");
    // the call statements (not the imports above them)
    expect(moved).toBeLessThan(index.indexOf('\ninstallLogCapture();'));
    expect(moved).toBeLessThan(index.indexOf('installSmokeTest(SMOKE_SECONDS)'));
    expect(moved).toBeLessThan(index.indexOf('app.requestSingleInstanceLock()'));
  });

  it('the smoke test keeps its logs in its temp profile too', () => {
    const smoke = src('smoke.ts');
    const setProfile = smoke.indexOf("app.setPath('userData', profile);");
    const setLogs = smoke.indexOf('app.setAppLogsPath(path.join(profile, PROFILE_LOGS_FOLDER));');
    expect(setProfile).toBeGreaterThan(-1);
    expect(setLogs).toBeGreaterThan(setProfile);
  });

  it('every log on disk goes through the logs path, never a hard-coded folder', () => {
    for (const file of ['overlay-manager.ts', 'updater.ts']) {
      const text = src(file);
      expect(text).toContain("app.getPath('logs')");
      expect(text).not.toMatch(/path\.join\([^)]*'Library',\s*'Logs'/);
    }
  });
});
