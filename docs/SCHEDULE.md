# Schedule

Every scheduled GitHub Actions job in this repo. Times are Central (America/Chicago): each
`schedule:` entry carries `timezone: America/Chicago`, which GitHub Actions honours, so the clock
change in March and November no longer moves a job. Rebalanced 1 Nov 2026 (owner-approved weekly
schedule); see the notes below for what moved.

| Job | Workflow | When | Cron |
|---|---|---|---|
| Daily Authority Cycle | `authority-daily.yml` | every day 10:00 CT | `0 10 * * *` |
| Entity Backlink Watch | `entity-backlink-watch.yml` | Wed 10:23 CT | `23 10 * * 3` |
| Inventory Poll | `inventory-poll.yml` | `*/5 * * * *` (UTC; repeating, no fixed hour) | `*/5 * * * *` |
| Post-deploy live check | `live-check.yml` | Wed 08:10 CT | `10 8 * * 3` |
| Monthly Authority Audit | `monthly-audit.yml` | day 2 of every month 10:00 CT | `0 10 2 * *` |
| Bounded Self-Healing | `self-heal.yml` | Wed 10:00 CT | `0 10 * * 3` |

## Event-driven GitHub Actions checks (not on a clock)

| Job | Workflow | Trigger | Notes |
|---|---|---|---|
| Request form device matrix | `request-form-e2e.yml` | `pull_request`, `push` (`main`), `workflow_dispatch`, and `workflow_run` when any committing workflow finishes on `main` (`Daily Authority Cycle`, `Bounded Self-Healing`, `Search Intelligence Cycle`, `Paid Citation Probe`, `Inventory Publish`, `Search Loop`) | Not a clock job: on bot-commit `workflow_run` events, a fail-open `changed` gate diffs the last green `main` run against `HEAD` and runs the 4-device headed matrix whenever a form path changed (or whenever the prior state cannot be read). |

## Cloudflare Worker crons (pnp-mailer, `workers/pnp-mailer/wrangler.toml`, UTC)

| Job | Code | When | Cron |
|---|---|---|---|
| Reminders, holds, ID clock, 7 AM to-do, 10 AM daily | `workers/pnp-mailer/src/index.js` `runReminders` | every hour on the hour | `0 * * * *` |
| Request form watch | `functions/_lib/request-watch.mjs` `runRequestWatch` | every hour at :20 | `20 * * * *` |

The request form watch moved here from GitHub Actions on 10 Dec 2026: GitHub's hourly schedule skipped
hours on this account (0 scheduled runs 03:20-06:00 UTC on 10 Dec), and a watch that does not fire on
time is no watch. It emails the owner's alert inbox (Worker secret `WATCH_ALERT_TO`) and Valerie's
day-list inbox the same hour; proof of each run is a `form_watch_runs` row (migration 0033).

The same hourly run also watches Ask Pearl: if no model could read a typed question on 3 of the last 7
days, or more than a quarter of 8 or more typed questions ended "not sure", it emails `WATCH_ALERT_TO`
only, with counts only, at most once in 7 days.

## Mac jobs (launchd on her Mac, Central)

| Job | Code | When |
|---|---|---|
| Facebook group posts | `scripts/fb-groups/` (launchd `com.seq.pnp-fb-groups`, README there) | Fridays 10:50 CT |

## Moved on 1 Nov 2026
- Monthly Authority Audit: the 1st → the 2nd, 10:00 CT (monthly jobs no longer pile onto the 1st).
- The mailer Worker's hourly reminders cron (`workers/pnp-mailer/wrangler.toml`, `0 * * * *` UTC) is
  unchanged; its 7 AM Central send is chosen in code on the Chicago clock.
- Bounded Self-Healing joins the Wednesday 10:00–10:30 CT self-healing sweep (p-n-p 10:00, Dream Wedding 10:10, backlink network 10:20, WPP 10:30).
- Post-deploy live check (`live-check.yml`): moved from daily to Wednesdays 08:10 CT (`10 8 * * 3`) on 23 Nov 2026 (owner rule: daily only when something changes daily AND someone acts on it daily).
