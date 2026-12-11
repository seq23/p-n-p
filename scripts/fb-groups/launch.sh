#!/bin/bash
# launchd com.seq.pnp-fb-groups starts here. It runs the job from origin/main, never from a checkout on
# this Mac (her p-n-p checkout is often behind or mid-edit): fetch, export scripts/fb-groups and
# config/fb-groups.json over ~/.boss-os/pnp-groups/code, run run.sh from there.
set -u
REPO="${PNP_REPO:-$HOME/GitHub/p-n-p}"
CODE="${PNP_GROUPS_CODE:-$HOME/.boss-os/pnp-groups/code}"
LOGDIR="${PNP_GROUPS_LOGDIR:-$HOME/Library/Logs/pnp-fb-groups}"; mkdir -p "$LOGDIR" "$CODE"
LOG="$LOGDIR/$(TZ=America/Chicago date +%F).log"
TAR="$CODE.tar"
if git -C "$REPO" fetch -q origin main 2>>"$LOG"; then
  if git -C "$REPO" archive -o "$TAR" origin/main scripts/fb-groups config/fb-groups.json 2>>"$LOG"; then
    tar -x -f "$TAR" -C "$CODE"
  else
    echo "$(date '+%F %T') NAMED STOP [JOB_NOT_ON_MAIN] origin/main has no scripts/fb-groups; nothing run" | tee -a "$LOG"; exit 3
  fi
else
  echo "$(date '+%F %T') NOTE [FETCH_FAILED] could not fetch p-n-p; running the last exported copy" >> "$LOG"
fi
[ -x "$CODE/scripts/fb-groups/run.sh" ] || { echo "$(date '+%F %T') NAMED STOP [NO_CODE] $CODE has no run.sh" | tee -a "$LOG"; exit 3; }
exec "$CODE/scripts/fb-groups/run.sh"
