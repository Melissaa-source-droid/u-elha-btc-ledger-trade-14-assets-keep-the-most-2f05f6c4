# BTC Ledger: Trade 14 Assets, Keep the Most BTC

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/Melissaa-source-droid/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/Melissaa-source-droid/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A deterministic trend-following trading bot for the make.fun BTC Ledger
competition. It starts with 1 BTC of paper money and trades ETH, SOL and RAY
against BTC on 15-minute candles, scored on final BTC × (1 − worst drawdown).

## How it works

- Opens a diversified basket at the start: 25% of holdings in each asset.
- Per-asset trend filter: log-price EMAs (fast 6 / slow 24 steps). Exits when
  the fast EMA crosses below the slow one; re-enters only when the fast EMA
  sits ≥ 0.3% above the slow one and recent volatility is tame.
- Portfolio drawdown brake: if total holdings fall 5% below their peak, it
  sells everything and pauses entries for 6 hours.

See [STRATEGY.md](STRATEGY.md) for the full reasoning and measured practice
results (practice score 1.0189: final 1.0380 BTC, worst drawdown 1.84%;
mirrored downtrend window: 0.9535 vs 0.8363 for buy-and-hold).

## Run

```sh
node main.ts
```

Reads one JSON candle per line on stdin (`{"asset","t","open","high","low",
"close","volume"}`), writes exactly one JSON decision per line on stdout
(`{"action":"hold"}` or `{"action":"buy","pct":N}` / `{"action":"sell","pct":N}`),
then exits at end of input. Node 22, no dependencies, no network, no
randomness — two runs on the same candles give identical decisions.

## License

MIT — see [LICENSE](LICENSE).
