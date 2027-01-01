# Zero paid LLM — p-n-p

Owner policy, 11 Oct 2026: "nothing should be paid … cut the probes and make them free."

## What was paid

| Call site | Ran from | How often | Model | What it did |
|---|---|---|---|---|
| `scripts/llm_citation_probe.mjs` (via `scripts/lib/openrouter_web_search.mjs`) | `authority-daily.yml` step "Observe whether answer engines cite us" | Every day, 15:00 UTC, 25 queries | `openai/gpt-4o-mini` + OpenRouter web plugin (parallel/turbo, billed per web result) | Citation probe: asked whether answer engines cite this site. Observes/scores the loop's own output. |
| `scripts/search_intelligence/observe_live_search.mjs` | `search-intelligence.yml` (manual dispatch, `run_grounded_observation`) | Only when dispatched; 10 queries × 10 results | `openai/gpt-4o-mini` + OpenRouter web plugin | Grounded search observation of target queries. Observes the loop's own output. |

No content generation, rewriting, classification or outreach in this repo calls a model. Page building is template-driven.

## The one capped lane: site pictures

Owner ruling, 24 Nov 2026: "The image generator u r using sucks - use ChatGPT or runware or something that even costs cents"; "the $2 was for all pictures made here or by Noelle for rest of 2026 photos needed for social". Since 1 Jan 2027 it is $5 a month and renews itself ("u should set your own realistic budgets for the month /qtr /year"). The old free Workers AI picture path was removed that day.

- `scripts/generators/build_service_ai_images.mjs` makes the pictures registered in `data/offers/service_ai_images.json` with OpenAI images (default `gpt-image-1-mini`, `--model chatgpt-image-latest` for hard scenes, `--ref` only from her own photos). The key comes from the Boss OS vault (`npm run -s vault:run -- node …`).
- Before every call it reads the shared ledger `~/.boss-os/image-budget-2026.json` (`cap_usd`, `through`, `spent_usd`). It refuses with a named stop and no call when the ledger is missing or unreadable, a number is NaN or negative, the date has passed, or spent plus a conservative estimate would cross the cap. After an answer it adds the real cost from `usage` (the estimate when usage is missing or bad) and writes the ledger atomically. An OpenAI refusal charges nothing; a call with no readable answer is charged the estimate, because it may have been billed.
- It is declared in `config/llm_routing.json` `budget_lanes`. `validate:zero-paid-llm` fails if any workflow reaches it or its entry runs without a ledger; `validate:image-budget` proves every refusal against a fake OpenAI.

## Now

- **Both probes are off.** Neither is on any schedule. The citation probe moved to `citation-probe.yml`; the grounded observation stays in `search-intelligence.yml`. Both run only when someone dispatches them by hand with `confirm_paid: true`. Any other dispatch is the named stop `PAID_LANE_REFUSED`. The scripts also refuse on their own when `CONFIRM_PAID` is not `true` (exit 0, receipt, no network call).
- **Every other model call goes through the free router**, `scripts/llm/free_router.mjs`. It is a thin call to the shared reader `search-loop/free-reader`, which walks the model plan (boss-os `src/shared/models/chains.json`, kind 4 `public_bulk`) first lane to last and runs only its $0 lanes (Gemini free keys, OpenRouter `:free` models with `provider.max_price` 0). `config/llm_routing.json` keeps `max_cost_usd: 0` as a hard policy and lists no models: a model list there is refused. If no free model answers, it returns a named stop (`NO_FREE_MODEL`, `FREE_MODEL_KEY_MISSING`, `MODEL_PLAN_UNREADABLE`) and generates nothing. A non-zero `usage.cost`, or an answer from a model that is not on the plan, throws and fails the run.
- **The daily cycle checks the router.** `authority-daily.yml` runs `npm run llm:check` every day. It confirms the plan reads and kind 4's OpenRouter models are still listed at $0 (an unreadable plan or a model turned paid fails the step), then sends one marked TEST ping. Its receipt is the log line `LLM_ROUTER_RECEIPT`. A missing or refused key gives a named stop, and the cycle stays green.
- **The guard is `npm run validate:zero-paid-llm`**, part of `validate:release`, which runs on every PR. It checks that the config keeps `max_cost_usd: 0` and lists no models of its own. It checks that no model or provider call exists outside the router or a declared paid lane. It checks that no scheduled workflow reaches a paid lane. It checks that paid lanes are dispatch-only and gated by `confirm_paid`. Finally it checks how the router behaves against a stubbed provider.

## Refreshing the free list

The free list is the model plan's, not this repo's: change `models.openrouter_free` or `models.gemini_free` in boss-os `src/shared/models/chains.json` and every site picks it up on its next run. If a plan model turns paid, `llm:check` fails loudly.
