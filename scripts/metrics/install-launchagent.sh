#!/usr/bin/env bash
# Schedule scripts/metrics/snapshot.sh daily on macOS with a user LaunchAgent.
#
# Copies snapshot.sh to ~/.perch-metrics/ (so it keeps working when this checkout moves or is
# deleted) and runs it every day at 09:15 local time. launchd catches up on a missed slot when the
# Mac wakes. Rerun after changing snapshot.sh to refresh the copy.
# Remove with: scripts/metrics/install-launchagent.sh --uninstall
set -euo pipefail

label="com.agentskilldeck.perch-metrics"
dir="$HOME/.perch-metrics"
plist="$HOME/Library/LaunchAgents/$label.plist"
domain="gui/$(id -u)"

if [[ "${1:-}" == "--uninstall" ]]; then
  launchctl bootout "$domain/$label" 2>/dev/null || true
  rm -f "$plist"
  echo "Removed the daily metrics job. Your data in $dir is untouched."
  exit 0
fi

mkdir -p "$dir" "$HOME/Library/LaunchAgents"
install -m 755 "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/snapshot.sh" "$dir/snapshot.sh"

cat > "$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key>
  <array><string>/bin/bash</string><string>$dir/snapshot.sh</string></array>
  <key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>9</integer><key>Minute</key><integer>15</integer></dict>
  <key>StandardOutPath</key><string>$dir/snapshot.log</string>
  <key>StandardErrorPath</key><string>$dir/snapshot.log</string>
</dict>
</plist>
PLIST

launchctl bootout "$domain/$label" 2>/dev/null || true
launchctl bootstrap "$domain" "$plist"
echo "Daily metrics job installed: 09:15 every day, saving to $dir/metrics.jsonl (log: $dir/snapshot.log)."
