#!/usr/bin/env node
// Reads perf/data/runs/*.json (scripts/perf/driver.mjs) and writes perf/data/summary.json and perf/data/summary.md:
// per state the median over runs of the mean CPU (exact, from ps cputime deltas), the median over runs of the
// per-second p95 (top), energy impact (top POWER), idle wakeups, spawns, child-process CPU, RSS, against the budget.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.resolve(HERE, '..', '..', 'perf', 'data');
const RUNS = path.join(DATA, 'runs');
const BUDGET = JSON.parse(fs.readFileSync(path.join(HERE, 'budget.json'), 'utf8'));
const files = fs.existsSync(RUNS) ? fs.readdirSync(RUNS).filter((f) => f.endsWith('.json')) : [];
const load = (f) => JSON.parse(fs.readFileSync(path.join(RUNS, f), 'utf8'));
const median = (xs) => {
  const s = xs.filter((x) => typeof x === 'number' && Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const r2 = (x) => (x === null || x === undefined ? null : Math.round(x * 100) / 100);

// child-process CPU per spawn, measured by run.sh spawncost
let spawnCost = {};
try {
  spawnCost = JSON.parse(fs.readFileSync(path.join(DATA, 'spawn-cost.json'), 'utf8'));
} catch {
  /* not measured */
}
const costOf = (key) => {
  const pick = (needle) => Object.entries(spawnCost).find(([k]) => k.startsWith(needle))?.[1]?.cpuMsPerSpawn;
  if (/^ps -axo pid/.test(key)) return pick('ps -axo pid') ?? 50;
  if (/^keepwatch/.test(key)) return pick('keepwatch') ?? 40;
  if (/^ps -axo comm/.test(key)) return pick('/bin/ps') ?? 40;
  if (/^(zsh|bash|sh) -lc/.test(key)) return pick('zsh') ?? 20;
  return 30; // lsof and anything unmeasured: estimate
};
const childCpu = (spawns, secs) => {
  if (!spawns) return 0;
  let ms = 0;
  for (const [k, n] of Object.entries(spawns.byCmd ?? {})) ms += n * costOf(k);
  return (ms / 1000 / secs) * 100;
};

const out = { generatedAt: new Date().toISOString(), states: {}, instr: {}, control: {}, whatif: {}, input: null, startup: null, soak: null, baseline: null };
const byState = {};
for (const f of files) {
  const m = /^([a-z]+)(\+[a-z]+)?-(run|instr|nohook)(\d+)\.json$/.exec(f);
  if (!m) continue;
  const d = load(f);
  const key = m[1] + (m[2] ?? '');
  const bucket = m[3] === 'instr' ? out.instr : m[3] === 'nohook' ? (out.control[key] ??= []) : m[2] ? (out.whatif[key] ??= []) : (byState[key] ??= []);
  if (m[3] === 'instr') out.instr[key] = { renderer: d.renderer, mainTimers: d.mainTimers, spawns: d.spawns, cpu: d.summary.cpuTotal.mean };
  else bucket.push(d);
}
const reduceRuns = (runs) => {
  const s = runs.map((d) => d.summary);
  const kinds = new Set(s.flatMap((x) => Object.keys(x.byKind)));
  const child = median(runs.map((d) => childCpu(d.spawns, d.secs)));
  const cpu = median(s.map((x) => x.cpuTotal.mean));
  return {
    runs: runs.length,
    drift: runs.map((d) => d.drift ?? null),
    cpuMean: r2(cpu),
    cpuMeanRuns: s.map((x) => r2(x.cpuTotal.mean)),
    cpuP95: r2(median(s.map((x) => x.top.cpu.p95))),
    cpuP95ps: r2(median(s.map((x) => x.cpuTotal.p95))),
    childCpu: r2(child),
    cpuWithChildren: r2((cpu ?? 0) + (child ?? 0)),
    byKind: Object.fromEntries([...kinds].map((k) => [k, r2(median(s.map((x) => x.byKind[k]?.mean ?? 0)))])),
    energy: r2(median(s.map((x) => x.top.power.mean))),
    energyP95: r2(median(s.map((x) => x.top.power.p95))),
    idleWakeupsPerSec: r2(median(s.map((x) => x.top.idleWakeups.mean))),
    spawnsPerMin: r2(median(runs.map((d) => d.spawns?.perMin ?? null))),
    spawnsByCmd: runs[0]?.spawns?.byCmd ?? null,
    windowServerCpu: r2(median(s.map((x) => x.windowServerCpu.mean))),
    rssTotalMB: r2(median(s.map((x) => x.rssTotalMB))),
    rssMB: Object.fromEntries([...new Set(s.flatMap((x) => Object.keys(x.rssMB)))].map((k) => [k, r2(median(s.map((x) => x.rssMB[k])))])),
  };
};
// a run whose state drifted (asleep woke into a trick, hidden came back) measures the wrong thing: drop it.
// idle / walking / defaults pick their own behaviours (a nap inside "idle" is normal), so they are kept.
const STRICT = new Set(['asleep', 'paused', 'hidden', 'effects', 'chat']);
out.dropped = [];
for (const [k, runs] of Object.entries(byState)) {
  const keep = runs.filter((d) => !(STRICT.has(k) && (d.drift ?? 0) > 1));
  for (const d of runs) if (!keep.includes(d)) out.dropped.push(`${k} run ${d.run} (drift ${d.drift})`);
  out.states[k] = reduceRuns(keep.length ? keep : runs);
}
for (const [k, runs] of Object.entries(out.control)) out.control[k] = reduceRuns(runs);
for (const [k, runs] of Object.entries(out.whatif)) out.whatif[k] = reduceRuns(runs);

const inputs = files.filter((f) => f.startsWith('input-')).map(load);
if (inputs.length) {
  out.input = {
    runs: inputs.length,
    stillCpu: r2(median(inputs.map((d) => d.still.cpuTotal.mean))),
    movingCpu: r2(median(inputs.map((d) => d.moving.cpuTotal.mean))),
    controlCpu: r2(median(inputs.map((d) => d.control.cpuTotal.mean))),
    deltaVsControl: r2(median(inputs.map((d) => d.moving.cpuTotal.mean - d.control.cpuTotal.mean))),
    rendererDelta: r2(median(inputs.map((d) => (d.moving.byKind.renderer?.mean ?? 0) - (d.control.byKind.renderer?.mean ?? 0)))),
    gpuDelta: r2(median(inputs.map((d) => (d.moving.byKind.gpu?.mean ?? 0) - (d.control.byKind.gpu?.mean ?? 0)))),
    mainDelta: r2(median(inputs.map((d) => (d.moving.byKind.main?.mean ?? 0) - (d.control.byKind.main?.mean ?? 0)))),
  };
}
const starts = files.filter((f) => f.startsWith('startup-')).map(load);
if (starts.length) {
  const grp = (kind) => starts.filter((d) => d.kind === kind && d.run > 0);
  const red = (xs) => ({
    runs: xs.length,
    firstFrameMs: median(xs.map((d) => d.firstFrameMs)),
    firstFrameRuns: xs.map((d) => d.firstFrameMs),
    appReadyMs: median(xs.map((d) => d.marks.appReady)),
    overlayLoadedMs: median(xs.map((d) => d.marks.overlayDidFinishLoad)),
    overlayShownMs: median(xs.map((d) => d.marks.overlayShown)),
    controllerStartMs: median(xs.map((d) => d.marks.controllerStart)),
    mainBlockMaxMs: r2(median(xs.map((d) => d.eld?.maxMs))),
    mainBusyFirst5sMs: r2(median(xs.map((d) => d.eld?.busyMs))),
    spawnsFirst10s: xs[0]?.startupSpawns ?? null,
    resources: xs[0]?.resources?.map((r) => r[0]) ?? null,
  });
  out.startup = { cold: red(grp('cold')), warm: red(grp('warm')) };
}
if (fs.existsSync(path.join(RUNS, 'soak.json'))) {
  const d = load('soak.json');
  const s = d.series;
  const slope = (key) => {
    const pts = s.filter((p) => typeof p[key] === 'number').map((p) => [p.min, p[key]]);
    if (pts.length < 3) return null;
    const n = pts.length;
    const mx = pts.reduce((a, p) => a + p[0], 0) / n;
    const my = pts.reduce((a, p) => a + p[1], 0) / n;
    const num = pts.reduce((a, p) => a + (p[0] - mx) * (p[1] - my), 0);
    const den = pts.reduce((a, p) => a + (p[0] - mx) ** 2, 0);
    return den ? r2((num / den) * 10) : null; // per 10 min
  };
  out.soak = {
    mins: d.mins, switches: d.switches, effects: d.effects, start: s[0], end: s.at(-1),
    maxTotalMB: Math.max(...s.map((p) => p.total)),
    slopePer10Min: { totalMB: slope('total'), rendererHeapMB: slope('rendererHeapMB'), mainHeapMB: slope('mainHeapMB') },
  };
}
if (fs.existsSync(path.join(RUNS, 'baseline-windowserver.json'))) out.baseline = load('baseline-windowserver.json');

// ---- verdicts against scripts/perf/budget.json
const verdict = (v, max) => (v === null || v === undefined ? 'n/a' : v <= max ? 'PASS' : 'FAIL');
const rows = [];
for (const [state, b] of Object.entries(BUDGET.states)) {
  const r = out.states[state];
  if (!r) continue;
  const total = b.includeChildren ? r.cpuWithChildren : r.cpuMean;
  rows.push({ state, label: b.label, target: b.cpuMax, cpu: r.cpuMean, child: r.childCpu, total, p95: r.cpuP95, energy: r.energy, energyMax: b.energyMax ?? null, verdict: verdict(total, b.cpuMax), energyVerdict: b.energyMax ? verdict(r.energy, b.energyMax) : '-', drift: r.drift });
}
out.table = rows;
fs.writeFileSync(path.join(DATA, 'summary.json'), JSON.stringify(out, null, 1));

const md = [];
md.push(`| State | Target (total CPU %) | App procs CPU % (mean) | + spawned children | Total | p95 (1 s) | Energy (avg) | CPU | Energy |`);
md.push(`|---|---|---|---|---|---|---|---|---|`);
for (const r of rows) md.push(`| ${r.label} | ≤ ${r.target} | ${r.cpu} | ${r2(r.child)} | **${r.total}** | ${r.p95} | ${r.energy}${r.energyMax ? ` (≤ ${r.energyMax})` : ''} | ${r.verdict} | ${r.energyVerdict} |`);
fs.writeFileSync(path.join(DATA, 'summary.md'), md.join('\n') + '\n');
console.log(md.join('\n'));
