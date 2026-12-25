#!/bin/bash
# Porch & Party 901 Facebook group posts, weekly (her ruling 11 Dec 2026, porch-and-party brain: "full fucking
# automatic for facebook"; posted by Camille in her signed-in Chrome, at a human pace, only in groups that
# allow business posts, within each group's rules, never past a CAPTCHA or checkpoint).
# launchd com.seq.pnp-fb-groups runs launch.sh, which runs this file from origin/main. How it works and how
# to go live: scripts/fb-groups/README.md.
#
#   1. survey  (model, Chrome, reads only)  when the group list is missing or a month old: every group she is
#                                            in, its rules, whether it allows business posts.
#   2. plan    (code)                        which groups are due: at most max_posts_per_week in any 7 days,
#                                            min days per group, a real-work photo nobody has seen there.
#   3. write   (model, Chrome, reads only)  one different post per planned group, angle by its audience, inside the
#                                            Porch & Party playbook read from the live brain that day.
#   4. check   (code)                        never the same text twice, the /request link, no phone, no price.
#   5. gate    (four model reads, no Chrome) expert, quality, buyer, legal on the exact text and photo, in that
#                                            order (~/bin/pov-gates.mjs send-gates). Not a pass = held, with why.
#   6. post    (model, Chrome)               live mode only: one post per model run, minutes apart.
# Every run prints an OUTPUT line or a NAMED STOP. Browser closed, wrong Chrome, Facebook sign-in or
# checkpoint: she is emailed (Camille) and the step is tried again up to 3 more times, 3 hours apart.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
export PNP_GROUPS_CONFIG="${PNP_GROUPS_CONFIG:-$ROOT/config/fb-groups.json}"
export PNP_GROUPS_STATE="${PNP_GROUPS_STATE:-$HOME/.boss-os/pnp-groups}"
export PNP_GROUPS_TODAY="${PNP_GROUPS_TODAY:-$(TZ=America/Chicago date +%F)}"
today=$PNP_GROUPS_TODAY
LOGDIR="${PNP_GROUPS_LOGDIR:-$HOME/Library/Logs/pnp-fb-groups}"; LOG="$LOGDIR/$today.log"
WORK="$PNP_GROUPS_STATE/runs/$today"
mkdir -p "$WORK" "$LOGDIR" "$PNP_GROUPS_STATE"
AI_RUN="${PNP_GROUPS_AI_RUN:-$HOME/bin/ai-run}"

log() { echo "$(date '+%F %T') $*" >> "$LOG"; }
say() { echo "$*"; echo "$(date '+%F %T') $*" >> "$LOG"; }
G() { node "$HERE/groups.mjs" "$@"; }
cfg() { node -e 'const c=require(process.argv[1]); const v=c[process.argv[2]]; console.log(v === undefined ? process.argv[3] : Array.isArray(v) ? v.join(" ") : v)' "$PNP_GROUPS_CONFIG" "$1" "${2:-}"; }
# Her seq.taylor profile by name (22 Dec 2026): plain "open Chrome" never opened that profile when its window was closed,
# so the Claude extension was not connected and the job stopped. -n hands the request to her running Chrome.
open_chrome() { [ -n "${PNP_GROUPS_NO_OPEN:-}" ] || { open -gna "Google Chrome" --args --profile-directory="${FB_CHROME_PROFILE:-Default}"; sleep 20; }; }

notify_her() { # subject, body — Camille's email to her (the one real to-do: a browser only she can open)
  if [ -n "${PNP_GROUPS_NOTIFY_CMD:-}" ]; then "$PNP_GROUPS_NOTIFY_CMD" "$1" "$2"
  else (cd "$HOME/GitHub/boss-os" && npm run -s notify -- --from Camille --subject "$1" --body "$2"); fi >> "$LOG" 2>&1 \
    || log "NOTE [NOTIFY_FAILED] the email to her did not send: $1"
}
fix_job() { # a failure that is not hers: one repair job for the team, once a day, never an email to her
  [ "$(cat "$PNP_GROUPS_STATE/fixjob-opened" 2>/dev/null)" = "$today" ] && return 0
  if [ -n "${PNP_GROUPS_FIXJOB_CMD:-}" ]; then "$PNP_GROUPS_FIXJOB_CMD" "$1"
  else (cd "$HOME/GitHub/boss-os" && WHY="$1" node scripts/vault/vault.mjs run -- node -e 'import("./scripts/ops/lib/duty-kit.mjs").then(async (k) => { const why = await k.fixJob(await k.bossApi(), { title: "Facebook group posts: the weekly run failed", prompt: "the Porch & Party Facebook group posts job on her Mac (p-n-p scripts/fb-groups/run.sh, launchd com.seq.pnp-fb-groups, log ~/Library/Logs/pnp-fb-groups/) failed: " + process.env.WHY + ". Find why, fix it at source, and run it once by hand (PNP_GROUPS_FORCE=1)." }); if (why) { console.error("NOTE [FIX_JOB_NOT_OPENED] " + why); process.exit(1); } console.log("fix job opened for the team"); })'); fi >> "$LOG" 2>&1 \
    && echo "$today" > "$PNP_GROUPS_STATE/fixjob-opened"
}

# The daily work check reads these from stdout (mac-window sends the run's record): what this run owed, and how many
# posts it confirmed. A run that ends before the week is planned does not know what it owed.
owed="OWED unknown posts in groups"; posted=""
account() { printf '%s\n' "$owed"; [ -z "$posted" ] || echo "OUTPUT $posted posts in groups"; }
trap account EXIT

ACCOUNT="${PNP_GROUPS_ACCOUNT:-$(cat "$PNP_GROUPS_STATE/account" 2>/dev/null)}"
if [ -z "$ACCOUNT" ]; then
  say "NAMED STOP [NO_ACCOUNT_SET] the Google account her Chrome must show is not set (write it to $PNP_GROUPS_STATE/account); nothing read or posted"
  exit 3
fi
mode=$(G mode) || { say "NAMED STOP [CONFIG_UNREADABLE] $PNP_GROUPS_CONFIG"; exit 3; }
TRIES=$(cfg browser_retries 3); WAIT=${PNP_GROUPS_RETRY_SECONDS:-$(( $(cfg browser_retry_hours 3) * 3600 ))}
read -r PACE_MIN PACE_MAX <<< "$(cfg pace_minutes "6 14")"
LIMIT_RE='usage limit|limit reached|hit your [a-z ]*limit|out of (extra )?usage|rate.?limit|overloaded'
BROWSER_ROUND=0; LAST=""
log "start: mode $mode"

prompt_for() { # phase name, extra context file -> the prompt on stdout
  sed "s/{{ACCOUNT}}/$ACCOUNT/g" "$HERE/prompts/rules.md"; echo; cat "$HERE/prompts/$1.md"; echo
  echo "Today is $today (Central)."; [ -n "${2:-}" ] && cat "$2"
}

# One model step in her Chrome. Sets PHASE_OUT (the transcript) and returns 0 on its RESULT line.
phase() {
  local name=$1 ctx=${2:-} model=opus plain=0 try=0 out last code at
  prompt_for "$name" "$ctx" > "$WORK/$name.prompt"
  while :; do
    try=$((try + 1)); out="$WORK/$name.$try.out"; : > "$out"
    AI_RUN_SEAT=login AI_RUN_CLAUDE_MODEL=$model AI_RUN_CLAUDE_ARGS='--chrome --allowedTools=mcp__claude-in-chrome__*,Read' \
      "$AI_RUN" --kind 4 --role brain --cwd "$HOME" --out "$out" < "$WORK/$name.prompt" > /dev/null 2>&1
    PHASE_OUT=$out
    last=$(grep -E '^[[:space:]`*]*(RESULT:|STOP \[)' "$out" | tail -1 | sed -E 's/^[[:space:]`*]*//')
    log "$name try $try ($model): ${last:-no result line} (transcript $out)"
    [[ "$last" == RESULT:* ]] && return 0
    code=$(printf '%s' "$last" | sed -nE 's/^STOP \[([A-Z_]+)\].*/\1/p')
    case "$code" in
      BROWSER|WRONG_ACCOUNT|SIGNIN|CHECKPOINT)
        # Only she can open her Chrome or sign in to her Facebook: tell her now, try again by itself later.
        LAST=$last
        [ "$BROWSER_ROUND" -ge "$TRIES" ] && return 1
        BROWSER_ROUND=$((BROWSER_ROUND + 1))
        at=$(date -v+"$WAIT"S '+%-I:%M %p' 2>/dev/null || date -d "+$WAIT sec" '+%-I:%M %p')
        case "$code" in
          BROWSER) ask="Please open Chrome on your Mac (the Claude extension must be on)." ;;
          WRONG_ACCOUNT) ask="Please bring forward the Chrome window signed in to your own Google account." ;;
          SIGNIN) ask="Please sign in to Facebook in Chrome on your Mac." ;;
          CHECKPOINT) ask="Facebook is showing a security check or a warning; please clear it yourself in Chrome. I never get past those." ;;
        esac
        notify_her "Facebook group posts: $ask" "$ask
What happened: ${last#STOP }
What we did: nothing was posted.
Status: I try again by myself at $at (retry $BROWSER_ROUND of $TRIES today)."
        log "browser problem ($code); told her; retry $BROWSER_ROUND of $TRIES in $WAIT s"
        sleep "$WAIT"; open_chrome; model=opus; continue ;;
    esac
    if [ -z "$last" ] && tail -n 20 "$out" | grep -qiE "$LIMIT_RE"; then
      [ $model = opus ] && { model=sonnet; log "usage limit on the first model; next model now"; continue; }
      LAST="STOP [USAGE_LIMIT] Claude usage limit on both models"; return 1
    fi
    LAST=${last:-"no RESULT or STOP line"}
    [ $plain = 1 ] && return 1
    plain=1; log "no result; once more in ${PNP_GROUPS_RETRY_SHORT:-600} s"; sleep "${PNP_GROUPS_RETRY_SHORT:-600}"; open_chrome
  done
}

failed() { # the run ends without doing its work: name it, tell the right person
  say "NAMED STOP [$1] $2"
  case "$LAST" in
    "STOP [BROWSER]"*|"STOP [WRONG_ACCOUNT]"*|"STOP [SIGNIN]"*|"STOP [CHECKPOINT]"*)
      notify_her "Facebook group posts: not done today" "I tried $((BROWSER_ROUND + 1)) times today and could not get into Chrome or Facebook (${LAST#STOP }). Nothing was posted. Nothing else is needed from you today; next week's run starts by itself." ;;
    *) fix_job "$1: $2" ;;
  esac
  exit 3
}

open_chrome
# 1. survey
if G needs-survey; then
  phase survey || failed SURVEY_NOT_DONE "$LAST"
  G ingest-survey "$PHASE_OUT" | tee -a "$LOG" | grep -q "^groups: OUTPUT " || failed SURVEY_EMPTY "the survey listed no usable groups ($PHASE_OUT)"
fi
# 2. plan
planned=$(G plan); rc=$?; echo "$planned" >> "$LOG"
if [ $rc -ne 0 ]; then
  echo "$planned"; [ $rc -eq 4 ] && { owed="NOTHING OWED because no group is due a post this week"; say "groups: OUTPUT 0 group posts ($mode run; nothing due this week)"; exit 0; }
  failed PLAN_FAILED "$planned"
fi
slots=$(printf '%s\n' "$planned" | sed -nE 's/^plan: ([0-9]+) slots.*/\1/p')
if [ "$mode" != live ]; then owed="NOTHING OWED because this is a dry run and posts nothing"
elif [ -n "$slots" ]; then owed="OWED $slots posts in groups"; posted=0; fi
# the live playbook, read today: the writer works from it and the expert read judges by it. Unreadable = no post.
rm -f "$WORK/brain.md"
if [ -n "${PNP_GROUPS_BRAIN_CMD:-}" ]; then "$PNP_GROUPS_BRAIN_CMD" > "$WORK/brain.md" 2>> "$LOG"
else (cd "$HOME/GitHub/boss-os" && node scripts/vault/vault.mjs run -- node -e 'import("./scripts/ops/lib/duty-kit.mjs").then(async (k) => { const b = await (await k.bossApi()).get("/brains/porch-and-party"); process.stdout.write(String(b.body_md || "")); }).catch((e) => { console.error(String(e.message).slice(0, 200)); process.exit(1); })') > "$WORK/brain.md" 2>> "$LOG"; fi || : > "$WORK/brain.md"
book=$(G ingest-playbook "$WORK/brain.md"); rc=$?; rm -f "$WORK/brain.md"; echo "$book" | tee -a "$LOG"
[ $rc -eq 0 ] || failed PLAYBOOK_UNREADABLE "the live Porch & Party playbook could not be read, so no post can be judged; nothing written or posted"
{ echo "THE PLAYBOOK AND HER RULINGS (from the live brain today; a later date beats an earlier one). Write inside them:"; G playbook; echo; } > "$WORK/plan.ctx"
node -e 'const p=require(process.argv[1]); const c=require(process.argv[2]); console.log("WEEK PLAN (code chose these; write only for them):\n" + JSON.stringify({slots: p.slots, recent_texts: p.recent_texts, angles: c.angles}, null, 2))' "$PNP_GROUPS_STATE/plan.json" "$PNP_GROUPS_CONFIG" >> "$WORK/plan.ctx"
# 3. write, 4. check
phase write "$WORK/plan.ctx" || failed WRITE_NOT_DONE "$LAST"
checked=$(G check-drafts "$PHASE_OUT"); rc=$?; echo "$checked" | tee -a "$LOG"
[ $rc -eq 0 ] || failed NO_DRAFT_PASSED "every draft was skipped or refused (see $PNP_GROUPS_STATE/drafts/$today.md)"
# 5. gate: expert, quality, buyer, legal on each exact draft; what does not pass is held with its reason
gated=$(G gate-drafts); rc=$?; echo "$gated" | tee -a "$LOG"
[ $rc -eq 0 ] || failed NO_POST_PASSED_THE_GATES "every post was held, nothing was posted (reasons in $PNP_GROUPS_STATE/drafts/$today.md)"
if [ "$mode" != live ]; then
  n=$(node -e 'console.log(require(process.argv[1]).ok.length)' "$PNP_GROUPS_STATE/drafts/$today.json")
  say "groups: OUTPUT 0 group posts, $n drafts written (DRY RUN, nothing posted): $PNP_GROUPS_STATE/drafts/$today.md"
  exit 0
fi
# 6. post, one model run per post, minutes apart
posted=${posted:-0}
for slot in $(node -e 'for (const d of require(process.argv[1]).ok) console.log(d.slot)' "$PNP_GROUPS_STATE/drafts/$today.json"); do
  if [ "${acted:-0}" = 1 ]; then
    pause=${PNP_GROUPS_PACE_SECONDS:-$(( (PACE_MIN + RANDOM % (PACE_MAX - PACE_MIN + 1)) * 60 ))}
    log "pause $pause s before the next post (human pace)"; sleep "$pause"
  fi
  if ! G post-ctx "$slot" > "$WORK/post-$slot.ctx"; then cat "$WORK/post-$slot.ctx" | tee -a "$LOG"; continue; fi
  acted=1
  if ! phase post "$WORK/post-$slot.ctx"; then
    [ $posted -gt 0 ] && say "groups: OUTPUT $posted group posts (then stopped)"
    failed POST_NOT_DONE "slot $slot: $LAST"
  fi
  rec=$(G record-post "$PHASE_OUT" "$slot"); rc=$?; echo "$rec" | tee -a "$LOG"
  [ $rc -eq 5 ] && continue   # the poster skipped it for a stated reason; nothing went up
  if [ $rc -ne 0 ]; then
    # Unsure whether it went up, or it went somewhere unplanned: stop here, never post again blind.
    [ $posted -gt 0 ] && say "groups: OUTPUT $posted group posts (then stopped)"
    failed POST_UNSURE "slot $slot: $rec"
  fi
  posted=$((posted + 1))
done
if [ $posted -eq 0 ]; then say "NAMED STOP [NOTHING_POSTED] every planned post was held or skipped (see $LOG)"; exit 3; fi
say "groups: OUTPUT $posted group posts (live)"
