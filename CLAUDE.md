# CLAUDE.md — p-n-p (porchandparty901.com)

Repo authority for any agent working here. `AGENTS.md` holds the operating law
(exact repo/worktree/branch locking, `work/*` isolation, exact-SHA checks before
merge); `REPO_IDENTITY.md` holds the one public domain this repository owns.
Read both. This file holds the rules an agent most often breaks. Repo gotchas (full page re-render chain, asset cache, macOS fanout
churn, admin settings, Facebook) are in [`docs/OPERATIONS.md`](docs/OPERATIONS.md).

## Company brain

Read `~/Brains/porch-and-party.md` before any work (business facts, priorities, voice, settled decisions). New business facts go to the brain via Boss OS, not into this repo or memory. Repo how-tos stay in `docs/`.

## Cost: nothing paid

**Nothing paid.** No model call, search provider call or probe in this repository
may cost money. `config/llm_routing.json` carries `max_cost_usd: 0` and lists no models of its own;
every model call goes through `scripts/llm/free_router.mjs`, which asks the model plan
(boss-os `src/shared/models/chains.json`, kind 4) through the shared reader
`search-loop/free-reader`, $0 lanes only, refuses a paid fallback and throws on a non-zero reported cost. The two historical
paid probes (`scripts/llm_citation_probe.mjs`,
`scripts/search_intelligence/observe_live_search.mjs`) are declared paid lanes:
dispatch-only, gated by a `confirm_paid` input defaulting to false, and they print
the named stop `PAID_LANE_REFUSED` without `CONFIRM_PAID`.

**The one exception: site pictures** (owner ruling 24 Nov 2026: "use ChatGPT or
runware or something that even costs cents"). `scripts/generators/build_service_ai_images.mjs`
calls OpenAI images inside a **$5 a month picture budget that renews itself** ($15 a quarter, $60 a
year at most; owner, 1 Jan 2027: "u should set your own realistic budgets"), shared with
Noelle's social pictures. It reads `~/.boss-os/image-budget-2026.json` before every call and
refuses (named stop, no call) when the ledger is missing or unreadable or the call could cross
the cap; it is declared in `config/llm_routing.json` `budget_lanes`, runs only on her Mac, and no
workflow may reach it. `npm run validate:image-budget` proves the refusals.

The full policy, what used to be paid, and how to refresh the free model list are
in **[`docs/cost/zero-paid-llm.md`](docs/cost/zero-paid-llm.md)**.

The guard is `npm run validate:zero-paid-llm`, which runs inside
`npm run validate:release` on every pull request. It reads the code, the routing
config and the workflows (not this prose): a model call outside the free router,
a scheduled paid lane or a paid fallback fails it.

## Email

Every address, how it sends and receives, the DNS records and what to check when mail breaks:
**[`docs/email-setup.md`](docs/email-setup.md)**.

## Working here

- Read [DESIGN.md](docs/DESIGN.md) before changing the public site's pages or components.
- Regenerate pages in order: generator → normalize → clarity → related-nav →
  icons → porch:install → chrome → sitemap → refreeze (see `docs/OPERATIONS.md`), then `npm run validate:release`.
- Never hand-edit generated pages. Fix the generator, template or data file; the
  next build overwrites anything else.
- The owner-facing `/admin` console is operated by a non-technical person. Keep it
  calm: plain words, one decision per screen, nothing hidden behind jargon.
- Every fix lands with a registered validator in `scripts/validators/` or
  `scripts/validation/`, wired into `package.json` and reached by
  `npm run validate:release`.

## Entity graph

The business's sameAs, pending profiles and legal parent live in ONE file,
**[`config/entity.json`](config/entity.json)** (never a Spry Labs parent; Porch &
Party is not a Spry Labs side business). `npm run validate:entity-graph` holds
every page to it; the weekly `entity-backlink-watch.yml` checks each profile still
resolves and links back, and names what only the owner can claim.

