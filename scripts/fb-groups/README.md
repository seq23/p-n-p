# Facebook group posts (Porch & Party 901)

Her ruling, 11 Dec 2026 (porch-and-party brain, Settled decisions): Facebook group posts are fully automatic,
posted by Camille in her signed-in Chrome on a schedule, at a human pace, only in groups that allow business
posts and within each group's rules, never past a CAPTCHA or checkpoint.

| What | Where |
|---|---|
| Schedule | launchd `com.seq.pnp-fb-groups`, Fridays 10:50 Central, LIGHT window (`mac-window`) |
| Runs | `launch.sh` (copied to `~/.boss-os/pnp-groups/`) exports this folder from origin/main, then `run.sh` |
| Settings | `config/fb-groups.json`: `mode` (dry or live), at most 3 posts in any 7 days, 28 days per group, retries |
| Group list | `~/.boss-os/pnp-groups/groups.json` (her groups, their rules as read, business posts yes/no/unclear) |
| Post log | `~/.boss-os/pnp-groups/posts.jsonl` (date, group, angle, photo, text, link, page or profile) |
| Drafts | `~/.boss-os/pnp-groups/drafts/<date>.md` (what was written, what the checks refused) |
| Run log | `~/Library/Logs/pnp-fb-groups/<date>.log` |
| Photos | the real-work list the Marketplace job keeps (`~/.boss-os/pnp-listings/real-work/list.txt`), photos only, none the list marks touched up with AI, no clips |
| Her Chrome | the Google account it must show is in `~/.boss-os/pnp-groups/account` (kept off this public repo) |

Steps: survey (monthly, reads only) → plan (code) → write (reads only) → check (code) → post (live only, one
model run per post, 6 to 14 minutes apart). Each run ends with an `OUTPUT` line or a `NAMED STOP`.
Browser closed, wrong Chrome, Facebook sign-in or checkpoint: Camille emails her, and the step is tried again
up to 3 more times, 3 hours apart. Any other failure opens one repair job for the team, never an email to her.

The model never comments, reacts, replies, messages, joins or leaves; it posts only the text the checks passed.

- Install or reinstall: `bash scripts/fb-groups/install.sh`. Pause: `launchctl bootout gui/$(id -u)/com.seq.pnp-fb-groups`.
- Go live: set `"mode": "live"` in `config/fb-groups.json` and land it (the job reads origin/main).
- Run by hand: `~/.boss-os/pnp-groups/launch.sh` (or `PNP_GROUPS_MODE=dry` with `scripts/fb-groups/run.sh` from a checkout).
- Tests: `npm run validate:fb-groups` (inside `validate:release`).
