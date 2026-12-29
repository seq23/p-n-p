# Facebook group posts (Porch & Party 901)

Her ruling, 11 Dec 2026 (porch-and-party brain, Settled decisions): Facebook group posts are fully automatic,
posted by Camille in her signed-in Chrome on a schedule, at a human pace, only in groups that allow business
posts and within each group's rules, never past a CAPTCHA or checkpoint.

| What | Where |
|---|---|
| Schedule | launchd `com.seq.pnp-fb-groups`, Fridays 10:50 Central, LIGHT window (`mac-window`) |
| Runs | `launch.sh` (copied to `~/.boss-os/pnp-groups/`) exports this folder from origin/main, then `run.sh` |
| Settings | `config/fb-groups.json`: `mode` (dry or live), at most 2 posts in any 7 days (the playbook: 1 or 2 a week), 28 days per group, retries |
| Group list | `~/.boss-os/pnp-groups/groups.json` (her groups, their rules as read, business posts yes/no/unclear) |
| Post log | `~/.boss-os/pnp-groups/posts.jsonl` (date, group, angle, photo, text, link, page or profile) |
| Drafts | `~/.boss-os/pnp-groups/drafts/<date>.md` (what was written, what the checks refused, what a gate held and why) |
| Run log | `~/Library/Logs/pnp-fb-groups/<date>.log` |
| Photos | the real-work list the Marketplace job keeps (`~/.boss-os/pnp-listings/real-work/list.txt`), photos only, none the list marks touched up with AI, no clips; each planned post is offered up to 12, newest first, and the writer takes the first that passes its checks |
| Her Chrome | the Google account it must show is in `~/.boss-os/pnp-groups/account` (kept off this public repo) |

Steps: survey (monthly, reads only) → plan (code) → write (reads only) → check (code) → gate (four
reads) → post (live only, one model run per post, 6 to 14 minutes apart). Each run ends with an `OUTPUT` line or a `NAMED STOP`.
Browser closed, wrong Chrome, Facebook sign-in or checkpoint: Camille emails her, and the step is tried again
up to 3 more times, 3 hours apart. Any other failure opens one repair job for the team, never an email to her.

**The gates** (her ruling 11 Dec 2026, posts go out on their own only after the gates pass): each draft is read as the
expert, for quality, as the buyer and by counsel, in that order, on its exact text and photo, by the shared
`~/bin/pov-gates.mjs send-gates`. The first read that does not pass holds the post; so does a read that errors, says
nothing or cannot quote the post. The expert judges it against the business's own
playbook and rulings (Voice, Settled decisions, Growth), read from the live brain that day; no brain, no post. What the
readers are told is true is in `gate-facts.md`. Every picture is posted as a copy with the small corner note "Some photos
are touched up or made with AI" (her ruling 24 Nov 2026, `photo-note.js`); a picture that cannot be marked is held. The record is tied to the
text, the photo and the group and is checked again right before posting, so a changed post is held. Held posts and their
reasons are in the drafts file; each posted line in the post log carries which gates passed and when. When every post is
held the run ends `NAMED STOP [NO_POST_PASSED_THE_GATES]` and opens one repair job.

The model never comments, reacts, replies, messages, joins or leaves; it posts only the text the checks passed.

**Posts the group's admins have not passed yet:** if any post of hers is still waiting in a group, the writer and the
poster both skip that group (a stated SKIP, nothing posted). A group whose last post of ours is recorded as pending is
planned after every other group that is due. Nothing deletes a waiting post.

**Who plans:** Camille owns the schedule and stands in while Noelle is off. Group posting is Noelle's area (her ruling
5 Dec 2026: sparingly, never annoying), so the planning passes to Noelle the day she is switched on.

- Install or reinstall: `bash scripts/fb-groups/install.sh`. Pause: `launchctl bootout gui/$(id -u)/com.seq.pnp-fb-groups`.
- Go live: set `"mode": "live"` in `config/fb-groups.json` and land it (the job reads origin/main).
- Run by hand: `~/.boss-os/pnp-groups/launch.sh` (or `PNP_GROUPS_MODE=dry` with `scripts/fb-groups/run.sh` from a checkout).
- Tests: `npm run validate:fb-groups` (inside `validate:release`).
