#!/bin/sh
# Measures CPU of a running Perch for N seconds, sampling every 5 s with
# `ps -o %cpu` (lifetime-decaying average) AND `top` (instantaneous) for the
# main, GPU and renderer processes. Matches only this project's Electron
# (node_modules/electron) or a packaged Perch.app.
#   sh scripts/measure-cpu.sh [seconds]
SECS=${1:-60}
END=$(( $(date +%s) + SECS ))
PAT='perch/node_modules/electron/dist|Perch\.app/Contents'
printf "%-8s | ps:%-6s %-6s %-6s | top:%-6s %-6s %-6s\n" time main gpu rend main gpu rend
while [ "$(date +%s)" -lt "$END" ]; do
  ALL=$(ps -axo pid,%cpu,command | grep -E "$PAT" | grep -v grep)
  MAIN=$(printf "%s\n" "$ALL" | grep -v -- "--type=" | awk '{s+=$2} END {printf "%.1f", s}')
  GPU=$(printf "%s\n" "$ALL" | grep -- "--type=gpu-process" | awk '{s+=$2} END {printf "%.1f", s}')
  REND=$(printf "%s\n" "$ALL" | grep -- "--type=renderer" | awk '{s+=$2} END {printf "%.1f", s}')
  PIDS=$(printf "%s\n" "$ALL" | awk '{print $1}' | tr '\n' ',' | sed 's/,$//')
  TOP=$(top -l 2 -s 2 -stats pid,cpu,command -pid "$(echo "$PIDS" | cut -d, -f1)" $(echo "$PIDS" | tr ',' '\n' | sed 1d | sed 's/^/-pid /') 2>/dev/null | awk -v n="$(echo "$PIDS" | tr ',' '\n' | wc -l | tr -d ' ')" 'BEGIN{seen=0} /^PID/{seen++} seen==2 && $1 ~ /^[0-9]+$/ {print}')
  TM=$(printf "%s\n" "$TOP" | grep -v -- "--type=" | awk '{s+=$2} END {printf "%.1f", s}')
  TG=$(printf "%s\n" "$TOP" | grep -- "(GPU" | awk '{s+=$2} END {printf "%.1f", s}')
  TR=$(printf "%s\n" "$TOP" | grep -- "(Ren" | awk '{s+=$2} END {printf "%.1f", s}')
  printf "%-8s | %-9s %-6s %-6s | %-10s %-6s %-6s\n" "$(date +%H:%M:%S)" "$MAIN" "$GPU" "$REND" "$TM" "$TG" "$TR"
  sleep 3
done
