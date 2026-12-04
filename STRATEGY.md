# STRATEGY.md — BTC Ledger bot

## Idea in one line

Open a diversified basket early, then let a slow trend filter decide when each
asset stays in, and flatten everything fast when the portfolio itself falls
5% below its peak. The score is final BTC × (1 − worst drawdown), so the
design optimises the product of the two, not raw return: it gives up some
upside to avoid the deep drawdowns that multiply the score down.

## What the bot does

- **Opens the basket at the start (step 0):** buys 25% of total holdings in
  each of ETH, SOL and RAY (75% invested, 25% BTC buffer). The practice
  window trends up for all three assets (+7–10% vs BTC), and the three are
  highly correlated (+0.49 to +0.78), so early diversified exposure is the
  cheapest way to capture a rising window.
- **Trend filter per asset:** log-price EMAs, fast 6 steps (90 min) vs slow
  24 steps (6 h). A position is exited (sell 100%) when the fast EMA crosses
  below the slow EMA. A new position is entered only when the fast EMA sits
  at least 0.3% above the slow EMA, the asset's 24-step realised volatility
  is under 1.2% per step, and at least 24 closes have been seen. No new buys
  in the final steps (from step 283), where a fill would be eaten by the
  forced closing sale.
- **Drawdown brake (portfolio level):** the bot tracks its own total
  holdings (BTC balance + positions at latest closes) against their peak.
  If equity falls 5% below the peak it sells every position and pauses all
  new entries for 24 steps (6 h). This is the main protection if the final
  window trends down: a buy-and-hold basket would ride a −9% drawdown there.
- **Sizing:** 25% of total holdings per asset, so at most 75% is ever
  invested and at least 25% stays in BTC. A buy is only sent when the replay
  would accept it (spend ≤ BTC balance minus pending buys), so the bot's
  books never diverge from the replay's.

## What it does not do

- No leverage, no shorting, no look-ahead: every decision uses only candles
  already received. No randomness, no clock, no network — two runs on the
  same candles give identical decisions.
- No all-in bets: the largest single exposure is 25% of holdings, and the
  brake caps portfolio drawdown at roughly 5% plus one-step slippage.

## Measured practice results (kit practice window, 2026-12-01 → 2026-12-04)

Graded with the kit's own `grade-local` (and cross-checked with an exact
integer re-implementation of the replay rules, which reproduces the kit's
momentum-baseline score to the pBTC):

| Bot | Final BTC | Worst drawdown | Score |
| --- | --- | --- | --- |
| Hold (no trades — prize-ineligible) | 1.000000 | 0.00% | 1.000000 |
| Momentum baseline (kit) | 0.787967 | 21.20% | 0.620892 |
| Buy-and-hold basket 30/30/30 | 1.073513 | 2.23% | 1.049589 |
| **This bot** | **1.0380** | **1.84%** | **1.0189** |

Robustness check on a mirrored (downtrend) copy of the practice window,
where every asset falls ~8% instead of rising: buy-and-hold scores 0.8363
(final 0.9199, drawdown 9.08%); this bot scores **0.9535** (final 0.9779,
drawdown 2.49%). Split-half checks (first/second half of the practice
window and of the mirrored window) are consistent: this bot stays in the
0.96–1.04 band everywhere, while buy-and-hold ranges 0.84–1.05. The bot
trades deliberate insurance for upside: it beats buy-and-hold by ~12 points
when the market falls and trails it by ~3 points when the market rises.

## Risks

- The final window (2026-12-11 → 2026-12-14) is unseen data; the practice
  edge is measured on one 3-day window plus its mirror. The parameters
  (EMA 6/24, 0.3% entry gap, 25% sizing, 5% brake) were chosen for the best
  worst-case across those windows, not for the sharpest practice optimum.
- A fast crash inside a single 15-minute step can exceed the brake before
  any exit fills (fills happen at the next candle's open).
