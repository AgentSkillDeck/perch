#!/bin/bash
# Perf budget gate (macOS). Launches the built app (out/) in a few states for SECS seconds each and fails (exit 1)
# when any state's total CPU (all Electron processes + spawned ps/keepwatch children) or energy impact is over
# budget (scripts/perf/budget.json), or when total RSS exceeds rssTotalMaxMB.
#
#   npm run build && scripts/perf/budget-check.sh                 asleep idle paused hidden pollers, 30 s each
#   STATES="asleep idle" SECS=20 scripts/perf/budget-check.sh
#   SLACK=1.2 scripts/perf/budget-check.sh                        allow 20 % over budget (noisy CI machines)
#
# Uses its own --user-data-dir under /tmp, never changes OS settings, kills everything it starts.
set -u
cd "$(dirname "$0")/../.."
REPO=$(pwd)
STATES=${STATES:-"asleep idle paused hidden pollers"}
SECS=${SECS:-30}
SLACK=${SLACK:-1.0}
OUT=$(mktemp -d /tmp/perch-perf-budget.XXXXXX)
export PERF_APP=${PERF_APP:-$REPO}
export PERF_OUT=$OUT
[ -f out/main/index.js ] || { echo "out/ missing: run npm run build first"; exit 2; }
[ -f perf/data/spawn-cost.json ] || scripts/perf/run.sh spawncost >/dev/null
for s in $STATES; do
  node scripts/perf/driver.mjs state "$s" 1 --secs "$SECS" --settle 12 >/dev/null || { echo "FAIL $s: run failed"; exit 1; }
done
pkill -9 -f 'user-data-dir=/tmp/perch-perf/' 2>/dev/null
node - "$OUT" "$SLACK" <<'EOF'
const fs = require('fs'), path = require('path');
const [dir, slackS] = process.argv.slice(2);
const slack = Number(slackS);
const budget = JSON.parse(fs.readFileSync('scripts/perf/budget.json', 'utf8'));
let cost = {};
try { cost = JSON.parse(fs.readFileSync('perf/data/spawn-cost.json', 'utf8')); } catch {}
const per = (k) => {
  const pick = (n) => Object.entries(cost).find(([x]) => x.startsWith(n))?.[1]?.cpuMsPerSpawn;
  if (/^ps -axo pid/.test(k)) return pick('ps -axo pid') ?? 50;
  if (/^keepwatch/.test(k)) return pick('keepwatch') ?? 40;
  if (/^ps -axo comm/.test(k)) return pick('/bin/ps') ?? 40;
  return 30;
};
let failed = 0;
console.log('state        total CPU %  budget   energy  budget   RSS MB  spawns/min  result');
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.json'))) {
  const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  const b = budget.states[d.state];
  if (!b) continue;
  let childMs = 0;
  for (const [k, n] of Object.entries(d.spawns?.byCmd ?? {})) childMs += n * per(k);
  const child = (childMs / 1000 / d.secs) * 100;
  const total = d.summary.cpuTotal.mean + (b.includeChildren ? child : 0);
  const energy = d.summary.top.power.mean;
  const rss = d.summary.rssTotalMB;
  const bad = [];
  if (total > b.cpuMax * slack) bad.push('cpu');
  if (b.energyMax && energy > b.energyMax * slack) bad.push('energy');
  if (rss > budget.rssTotalMaxMB * slack) bad.push('rss');
  if (d.drift > 1) bad.push('state-drift');
  if (bad.length) failed++;
  console.log(`${d.state.padEnd(12)} ${total.toFixed(2).padStart(10)}  ${String(b.cpuMax).padStart(6)}  ${energy.toFixed(2).padStart(7)}  ${String(b.energyMax ?? '-').padStart(6)}  ${rss.toFixed(0).padStart(7)}  ${String(d.spawns?.perMin ?? '-').padStart(10)}  ${bad.length ? 'FAIL (' + bad.join(', ') + ')' : 'PASS'}`);
}
process.exit(failed ? 1 : 0);
EOF
rc=$?
rm -rf "$OUT"
exit $rc
