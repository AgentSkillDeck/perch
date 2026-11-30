#!/bin/sh
# Measures idle CPU of a running Perch for N seconds, sampling every 5 s with
# `ps -o %cpu` for the main, GPU and renderer (overlay/settings) processes.
# Matches only this project's Electron (node_modules/electron) or a packaged Perch.app.
#   sh scripts/measure-cpu.sh [seconds]
SECS=${1:-60}
END=$(( $(date +%s) + SECS ))
PAT='perch/node_modules/electron/dist|Perch\.app/Contents'
printf "%-8s %-8s %-8s %-8s\n" time main gpu renderers
while [ "$(date +%s)" -lt "$END" ]; do
  ALL=$(ps -axo %cpu,command | grep -E "$PAT" | grep -v grep)
  MAIN=$(printf "%s\n" "$ALL" | grep -v -- "--type=" | awk '{s+=$1} END {printf "%.1f", s}')
  GPU=$(printf "%s\n" "$ALL" | grep -- "--type=gpu-process" | awk '{s+=$1} END {printf "%.1f", s}')
  REND=$(printf "%s\n" "$ALL" | grep -- "--type=renderer" | awk '{s+=$1} END {printf "%.1f", s}')
  printf "%-8s %-8s %-8s %-8s\n" "$(date +%H:%M:%S)" "$MAIN" "$GPU" "$REND"
  sleep 5
done
