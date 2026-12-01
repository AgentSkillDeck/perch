#!/bin/bash
# Perch perf matrix (macOS). Repeatable: same seeds, same app copy, 3 runs per state, raw JSON in perf/data/runs,
# summary in perf/data/summary.{json,md}. Never changes OS settings, never uses sudo, kills everything it starts.
#
#   scripts/perf/run.sh                 everything (about 100 min, the 30 min soak last)
#   scripts/perf/run.sh states          the CPU / energy matrix only (about 45 min)
#   scripts/perf/run.sh <stage> ...     build spawncost baseline states instr control whatif input startup soak summary
#   RUNS=1 SECS=30 scripts/perf/run.sh states     a quicker pass
#
# The app is built, then FROZEN to /tmp/perch-perf/app so another agent rebuilding out/ mid-run cannot change
# what is being measured (BUILD there records the commit and a hash of out/).
set -u
cd "$(dirname "$0")/../.."
REPO=$(pwd)
RUNS=${RUNS:-3}
SECS=${SECS:-60}
STATES=${STATES:-"asleep idle walking effects chat paused hidden dnd smart pollers defaults"}
export PERF_APP=${PERF_APP:-/tmp/perch-perf/app}
export PERF_OUT=${PERF_OUT:-$REPO/perf/data/runs}
D="node scripts/perf/driver.mjs"
mkdir -p "$PERF_OUT" /tmp/perch-perf

stage_build() {
  npm run build >/tmp/perch-perf/build.log 2>&1 || { tail -30 /tmp/perch-perf/build.log; exit 1; }
  rm -rf "$PERF_APP" && mkdir -p "$PERF_APP"
  cp -R package.json out resources "$PERF_APP"/
  echo "$(git rev-parse --short HEAD)$(git diff --quiet -- src || echo '+dirty') out:$(find out -type f -print0 | sort -z | xargs -0 shasum | shasum | cut -c1-12)" >"$PERF_APP/BUILD"
  echo "frozen app: $(cat "$PERF_APP/BUILD")"
}

# CPU of one spawn of each command the pollers run (children's CPU is not in the app's own process times).
stage_spawncost() {
  local N=20 out="$REPO/perf/data/spawn-cost.json" kw
  kw=$(command -v keepwatch || echo /opt/homebrew/bin/keepwatch)
  TIMEFORMAT='%U %S %R'
  cost() { { time (for _ in $(seq $N); do "$@" >/dev/null 2>&1; done); } 2>&1 | awk -v n=$N '{printf "{\"cpuMsPerSpawn\": %.1f, \"wallMsPerSpawn\": %.1f}", ($1+$2)*1000/n, $3*1000/n}'; }
  {
    echo "{"
    echo "\"n\": $N,"
    echo "\"ps -axo pid,ppid,pcpu,comm,args (agents poller, 5 s)\": $(cost ps -axo pid,ppid,pcpu,comm,args),"
    echo "\"keepwatch status --json (privacy poll, 4 s)\": $(cost "$kw" status --json),"
    echo "\"/bin/ps -axo comm= (runningApps, only while mic/camera on)\": $(cost /bin/ps -axo comm=),"
    echo "\"zsh -lc 'command -v keepwatch' (once at start)\": $(cost /bin/zsh -lc 'command -v keepwatch')"
    echo "}"
  } >"$out"
  cat "$out"
}

stage_baseline() { $D baseline --secs "$SECS"; }

stage_states() {
  for r in $(seq "$RUNS"); do
    for s in $STATES; do
      [ -f "$PERF_OUT/$s-run$r.json" ] && continue # resumable: keep runs already measured
      $D state "$s" "$r" --secs "$SECS" || echo "FAILED $s $r"
    done
  done
}

# timers, RAF, frames per canvas, GL objects, long tasks: one instrumented 30 s pass per state
stage_instr() { for s in $STATES; do $D state "$s" 1 --secs 30 --instrument || echo "FAILED instr $s"; done; }

# instrumentation overhead control: asleep is reached through settings alone, so it runs with no hook at all
stage_control() { for r in $(seq "$RUNS"); do $D state asleep "$r" --secs "$SECS" --nohook; done; }

# what-if: the same asleep / idle states with the CSS zzz animation switched off
stage_whatif() {
  for r in $(seq "$RUNS"); do
    $D state asleep "$r" --secs "$SECS" --css '#zzz span{animation:none!important;opacity:.8}' --tag nozzz
    $D state asleep "$r" --secs "$SECS" --css '#zzz span{animation-timing-function:steps(3,end)!important}' --tag zzzsteps
  done
}

stage_input() { for r in $(seq "$RUNS"); do $D input "$r"; done; }

stage_startup() {
  for r in 1 2 3 4 5; do $D startup cold "$r"; sleep 2; done
  rm -rf /tmp/perch-perf/ud-startup-warm
  $D startup warm 0 # primes the warm profile (GPU and code caches)
  for r in 1 2 3 4 5; do sleep 2; $D startup warm "$r"; done
}

stage_soak() { $D soak --mins "${SOAK_MINS:-30}"; }

stage_summary() { node scripts/perf/summarize.mjs; }

stages=${*:-"build spawncost baseline states instr control whatif input startup summary soak summary"}
[ -f "$PERF_APP/BUILD" ] || stage_build
for st in $stages; do
  echo "=== $st ($(date +%H:%M:%S))"
  "stage_$st"
done
# belt and braces: nothing of ours may survive
pkill -9 -f 'user-data-dir=/tmp/perch-perf/' 2>/dev/null || true
