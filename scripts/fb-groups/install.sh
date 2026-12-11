#!/bin/bash
# Install (or reinstall) launchd com.seq.pnp-fb-groups on her Mac: copy launch.sh to a fixed place, copy
# the plist, move its Central hours to the Mac's zone with boss-os's one mover, lint, load.
#   bash scripts/fb-groups/install.sh          # from any p-n-p checkout
# Pause: launchctl bootout gui/$(id -u)/com.seq.pnp-fb-groups
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
LABEL=com.seq.pnp-fb-groups
STATE="$HOME/.boss-os/pnp-groups"; AGENTS="$HOME/Library/LaunchAgents"; DST="$AGENTS/$LABEL.plist"
BOSS="$HOME/.boss-os/runtime"; [ -f "$BOSS/scripts/ops/plist-central.mjs" ] || BOSS="$HOME/GitHub/boss-os"
mkdir -p "$STATE" "$HOME/Library/Logs/pnp-fb-groups"
install -m 755 "$HERE/launch.sh" "$STATE/launch.sh"
cp "$HERE/$LABEL.plist" "$DST"
node "$BOSS/scripts/ops/plist-central.mjs" "$DST"
plutil -lint "$DST" >/dev/null || { echo "NAMED STOP [PLIST_BAD] $DST does not parse" >&2; exit 2; }
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$DST"
launchctl list | awk -v l="$LABEL" '$3 == l {f=1} END {exit !f}' || { echo "NAMED STOP [NOT_LOADED] $LABEL" >&2; exit 2; }
[ -s "$STATE/account" ] || echo "NOTE: write the Google account her Chrome must show to $STATE/account (never in this repo)"
echo "Installed $LABEL: Fridays 10:50 Central."
