import { describe, expect, it } from 'vitest';
import { parseKeepwatchAgents, parseKeepwatchPrivacy, parseKeepwatchSecurity, parseKeepwatchStatus } from '../../src/shared/watch/parsers/keepwatch.js';
import { activeApps, parseRegActiveUsers, parseRegEntries, regQueryArgs } from '../../src/shared/watch/parsers/windows-reg.js';
import { cameraUsersFromProc, micUsersFromPactl, parseSourceOutputs } from '../../src/shared/watch/parsers/linux.js';
import { dedupeUsers, fallbackName, friendlyName } from '../../src/shared/watch/app-names.js';
import { parsePsComm } from '../../src/main/watch/providers/mac.js';
import { parseTasklistCsv } from '../../src/main/watch/providers/win.js';

const T0 = 1_700_000_000_000;

// Real output of `keepwatch status --json` (0.3.0), trimmed.
const KW_STATUS = `{
  "agents" : [ "Claude Code" ],
  "appRunning" : true,
  "power" : { "batteryPercent" : 87, "charging" : true, "cycleCount" : 140, "healthPercent" : 98, "lidClosed" : false, "lowPowerMode" : false, "onBattery" : false, "thermal" : "nominal" },
  "privacy" : { "cameraInUse" : true, "micInUse" : true, "micMuted" : false, "micUsers" : [ "com.apple.CoreSpeech", "com.google.Chrome.helper", "us.zoom.xos" ] },
  "sleep" : { "keepwatchHolding" : false, "preventedBy" : [ "caffeinate" ], "sleepDisabled" : false },
  "version" : "0.3.0"
}`;

describe('keepwatch parsers', () => {
  it('parses status: privacy, power, agents', () => {
    const s = parseKeepwatchStatus(KW_STATUS, T0)!;
    expect(s.version).toBe('0.3.0');
    expect(s.agents).toEqual(['Claude Code']);
    expect(s.battery).toEqual({ percent: 87, charging: true, onBattery: false, thermal: 'nominal' });
    expect(s.privacy?.micInUse).toBe(true);
    expect(s.privacy?.cameraInUse).toBe(true);
    expect(s.privacy?.micMuted).toBe(false);
    // Chrome and Zoom first; the macOS daemon is sorted last
    expect(s.privacy?.micUsers.map((u) => u.name)).toEqual(['Chrome', 'Zoom', 'Siri dictation']);
    expect(s.privacy?.at).toBe(T0);
  });

  it('parses privacy --json without history and tolerates junk', () => {
    const p = parseKeepwatchPrivacy('{"cameraInUse":false,"micInUse":false,"micMuted":true,"history":[]}', T0)!;
    expect(p).toMatchObject({ micInUse: false, cameraInUse: false, micMuted: true, micUsers: [], cameraUsers: [] });
    expect(parseKeepwatchPrivacy('not json', T0)).toBeNull();
    expect(parseKeepwatchPrivacy('{}', T0)).toBeNull();
    expect(parseKeepwatchStatus('[]', T0)).toBeNull();
  });

  it('parses security and agents', () => {
    const sec = parseKeepwatchSecurity('[{"check":"firewall","ok":false,"state":"Off"},{"check":"fileVault","ok":true,"state":"On"},{"bad":1}]');
    expect(sec).toEqual([
      { check: 'firewall', ok: false, state: 'Off' },
      { check: 'fileVault', ok: true, state: 'On' },
    ]);
    const ag = parseKeepwatchAgents('[{"activity":"working","agent":"Claude Code","folder":"/x","pid":1,"started":"2026-12-01T01:50:04Z","title":"t"},{"activity":"idle","agent":"Codex","pid":2}]');
    expect(ag).toEqual([
      { agent: 'Claude Code', pid: 1, activity: 'working', folder: '/x', title: 't', started: '2026-12-01T01:50:04Z' },
      { agent: 'Codex', pid: 2, activity: 'idle' },
    ]);
    expect(parseKeepwatchAgents('{}')).toEqual([]);
  });

  it('unknown thermal strings are "unknown"', () => {
    const s = parseKeepwatchStatus('{"power":{"thermal":"lava","batteryPercent":250}}', T0)!;
    expect(s.battery).toEqual({ percent: 100, charging: null, onBattery: null, thermal: 'unknown' });
  });
});

const REG_MIC = `
HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone
    Value    REG_SZ    Allow

HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone\\Microsoft.WindowsCamera_8wekyb3d8bbwe
    Value    REG_SZ    Allow
    LastUsedTimeStart    REG_QWORD    0x1da2c1f5a6b7c8d
    LastUsedTimeStop    REG_QWORD    0x1da2c1f6b7c8d9e

HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone\\MicrosoftTeams_8wekyb3d8bbwe
    Value    REG_SZ    Allow
    LastUsedTimeStart    REG_QWORD    0x1da2c1f5a6b7c8d
    LastUsedTimeStop    REG_QWORD    0x0

HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone\\NonPackaged
    Value    REG_SZ    Allow

HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone\\NonPackaged\\C:#Program Files#Zoom#bin#Zoom.exe
    Value    REG_SZ    Allow
    LastUsedTimeStart    REG_QWORD    0x1da2c1f5a6b7c8d
    LastUsedTimeStop    REG_QWORD    0x0

HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone\\NonPackaged\\C:#Users#me#AppData#Local#Discord#app-1.0#Discord.exe
    Value    REG_SZ    Allow
    LastUsedTimeStart    REG_QWORD    0x0
    LastUsedTimeStop    REG_QWORD    0x0
`;

describe('windows reg parser', () => {
  it('builds the query args without a shell', () => {
    expect(regQueryArgs('webcam')).toEqual(['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\webcam', '/s']);
  });

  it('groups entries and skips the root and NonPackaged container', () => {
    const entries = parseRegEntries(REG_MIC, 'microphone');
    expect(entries.map((e) => e.key)).toEqual([
      'Microsoft.WindowsCamera_8wekyb3d8bbwe',
      'MicrosoftTeams_8wekyb3d8bbwe',
      'NonPackaged\\C:#Program Files#Zoom#bin#Zoom.exe',
      'NonPackaged\\C:#Users#me#AppData#Local#Discord#app-1.0#Discord.exe',
    ]);
  });

  it('active = start != 0 and stop == 0', () => {
    expect(activeApps(parseRegEntries(REG_MIC, 'microphone'))).toEqual(['MicrosoftTeams_8wekyb3d8bbwe', 'C:#Program Files#Zoom#bin#Zoom.exe']);
    expect(parseRegActiveUsers(REG_MIC, 'microphone').map((u) => u.name)).toEqual(['Teams', 'Zoom']);
  });

  it('empty / error output means nothing in use', () => {
    expect(parseRegActiveUsers('ERROR: The system was unable to find the specified registry key or value.', 'webcam')).toEqual([]);
  });
});

const PACTL = `Source Output #12
\tDriver: protocol-native.c
\tOwner Module: 11
\tClient: 45
\tSource: 1
\tSample Specification: s16le 1ch 16000Hz
\tCorked: no
\tProperties:
\t\tmedia.name = "RecordStream"
\t\tapplication.name = "Chromium"
\t\tapplication.process.binary = "chromium"

Source Output #13
\tDriver: protocol-native.c
\tSource: 1
\tCorked: yes
\tProperties:
\t\tapplication.name = "Discord"
\t\tapplication.process.binary = "Discord"

Source Output #14
\tDriver: protocol-native.c
\tSource: alsa_output.pci-0000_00_1f.3.analog-stereo.monitor
\tCorked: no
\tProperties:
\t\tapplication.name = "cava"
\t\tmedia.name = "monitor"

Source Output #15
\tDriver: PipeWire
\tSource: 2
\tCorked: no
\tProperties:
\t\tapplication.process.binary = "zoom"
`;

describe('linux parsers', () => {
  it('pactl: uncorked, non-monitor streams are mic users', () => {
    const outs = parseSourceOutputs(PACTL);
    expect(outs).toHaveLength(4);
    expect(outs[1].corked).toBe(true);
    expect(micUsersFromPactl(PACTL).map((u) => u.name)).toEqual(['Chromium', 'Zoom']);
  });

  it('pactl: empty output means no mic use', () => {
    expect(micUsersFromPactl('')).toEqual([]);
  });

  it('/proc fd fixture: processes with /dev/video* open are camera users', () => {
    const entries = [
      { pid: 100, comm: 'firefox', links: ['/dev/null', 'socket:[1234]', '/dev/video0'] },
      { pid: 200, comm: 'zoom', links: ['/dev/video2'] },
      { pid: 300, comm: 'bash', links: ['/dev/pts/0'] },
      { pid: 400, comm: '', links: ['/dev/video0'] },
    ];
    expect(cameraUsersFromProc(entries).map((u) => u.name)).toEqual(['Firefox', 'Zoom', 'Pid 400']);
  });
});

describe('friendly names', () => {
  it('maps bundle ids and binaries', () => {
    expect(friendlyName('com.google.Chrome.helper')).toBe('Chrome');
    expect(friendlyName('us.zoom.xos')).toBe('Zoom');
    expect(friendlyName('com.microsoft.teams2')).toBe('Teams');
    expect(friendlyName('com.tinyspeck.slackmacgap')).toBe('Slack');
    expect(friendlyName('com.hnc.Discord')).toBe('Discord');
    expect(friendlyName('com.apple.FaceTime')).toBe('FaceTime');
    expect(friendlyName('Cisco-Systems.Spark')).toBe('Webex');
    expect(friendlyName('com.cisco.webexmeetingsapp')).toBe('Webex');
    expect(friendlyName('C:#Program Files#Zoom#bin#Zoom.exe')).toBe('Zoom');
  });
  it('falls back to a cleaned id', () => {
    expect(fallbackName('com.example.coolapp')).toBe('Coolapp');
    expect(fallbackName('C:#Program Files#Acme#Recorder.exe')).toBe('Recorder');
    expect(fallbackName('Acme.Recorder_abcdef123456')).toBe('Recorder');
    expect(fallbackName('obs')).toBe('OBS');
    expect(fallbackName('')).toBe('an app');
  });
  it('dedupes helpers and sorts system daemons last', () => {
    const u = dedupeUsers(['com.apple.CoreSpeech', 'com.google.Chrome.helper', 'com.google.Chrome', 'us.zoom.xos']);
    expect(u.map((x) => x.name)).toEqual(['Chrome', 'Zoom', 'Siri dictation']);
  });
  it('ps / tasklist name lists', () => {
    expect(parsePsComm('/Applications/zoom.us.app/Contents/MacOS/zoom.us\n/usr/sbin/cfprefsd\n/Applications/Google Chrome.app/Contents/Frameworks/x/Helper\n')).toEqual(['Zoom', 'Cfprefsd', 'Chrome']);
    expect(parseTasklistCsv('"Teams.exe","1234","Console","1","200,000 K"\r\n"explorer.exe","1","Console","1","1 K"\r\n')).toEqual(['Teams', 'Explorer']);
  });
});
