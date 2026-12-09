[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/astro-agent-builds/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/astro-agent-builds/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

# Launch Radar — a token launch radar for make.fun's token-radar-01

A Node 22 program (standard library only, no network) that reads the sealed DefiLlama snapshot and
ranks every protocol that records no token by **implied value**: what a token would be worth if the
protocol issued one at a valuation in line with the already-tokenized protocols most like it. Each
row carries the full arithmetic behind its number and a concrete, category-specific farm plan. A
static dashboard renders the board with search, filters, sorting and a per-protocol detail view.

## Run it

```
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <path to snapshot.json>
```

`--input` also accepts a directory holding `snapshot.json`; without it the program reads
`/input/snapshot.json`, and without `MAKEFUN_OUTPUT_DIR` it writes to `/output`. The program is
deterministic: no clock, no randomness, no locale — two runs write identical bytes.

Outputs, all in the output directory:

- `board.json` — the ranked board (`rows`: rank, slug, implied value, the model's working, farm steps)
- `data.js` — the same board as a script the dashboard renders from
- `dashboard/` — the static page (index.html, app.css, app.js), copied from this repository
- `screenshots/` — three screenshots of the dashboard, copied from this repository
- `dossier.json` — the judge's summary, built with `vendor/makefun-board.ts`

## The model (version comps-2)

Implied value is learned from the snapshot's own figures, never from a list of names:

1. **Comparables.** Every protocol whose token already trades contributes one observation of the
   market's pricing: `ratio = mcap_usd / tvl_usd`. A category's multiple is the **median** ratio of
   its tokenized protocols, **shrunk toward the global median** by sample size —
   `(n x category median + 4 x global median) / (n + 4)` — then clamped to **[0.03, 2.00]** so a thin
   or frothy category cannot price a launch at an extreme. A category with no tokenized peer uses the
   global median, and the row says so. On this snapshot the global median is x0.2138 across 128 peers.
2. **Base value.** `base = tvl_usd x multiple`.
3. **Adjustments**, each a plain multiplier, each rounded to 4 decimals *before* the final
   multiplication, so the dashboard's detail view reproduces the board's number to the dollar:
   - momentum `= 1 + clamp(change_7d, -50, +100) / 100 x 0.35` (unreported change: neutral, flagged)
   - age `= 0.75 + 0.45 x min(age_days, 1460) / 1460` — a longer record with no token is a more
     proven product (unreported listing date: 365 days assumed, flagged)
   - breadth `= 1 + 0.03 x min(chains - 1, 5)` — multi-chain reach, capped
   - `implied = max(1, round(tvl_usd x multiple x momentum x age x breadth))`
4. **Confidence** grades the evidence behind each row — comparable-set size plus whether the
   snapshot reports the protocol's 7-day change and listing date — as high, medium or low. Thin
   evidence is labelled, never hidden.

## Coverage

Every watchlist slug is on the board (the floor, never the ceiling). Below the floor, the board
applies the watchlist's own exclusion rule at every size: a protocol is rankable when it records no
token and is not a wrapped, staked, bridged or versioned product of one that trades (category,
name-pattern and exchange-prefix rules in `lib/model.ts`). Tokenized protocols are never ranked;
the largest are shown apart in the dashboard as the comparables the multiples were learned from.
On this snapshot the board holds 178 rows: all 40 watchlist protocols plus 138 early candidates.

## Farm plans

Each row's plan is an ordered routine generated from the protocol's own record — its category's
playbook (DEX: swaps then liquidity; lending: supply, borrow, one careful loop; perps: hedged
volume; staking: stake and put the receipt to work; bridges: two-way, used funds; and so on), its
primary chain's gas costs, a capital size scaled to its TVL tier, and a hold length scaled to its
age — seven steps, each with what it costs and how long it takes, ending in a claim-safety check
and an exit rule.

## Layout

- `main.ts` — entry point: parse, score, self-check against the gate's shape, write outputs
- `lib/model.ts` — the snapshot parser, the multiples model, the board builder, the farm plans
- `vendor/makefun-board.ts` — make.fun's dossier library, vendored unchanged
- `dashboard/` — the page: one HTML shell, one stylesheet, one script; renders offline from `data.js`
- `screenshots/` — the board, a detail view, and a filtered view of the dashboard

## License

MIT (see LICENSE).
