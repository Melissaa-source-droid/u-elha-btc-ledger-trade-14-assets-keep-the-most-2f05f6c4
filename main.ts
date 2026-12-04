// BTC Ledger bot: trend-following basket with a drawdown brake.
//
// Strategy (see STRATEGY.md): buy 25% of total holdings in each of ETH, SOL and
// RAY at the start, then let a fast/slow log-price EMA crossover decide entries
// and exits per asset, with a portfolio drawdown brake that flattens everything
// and pauses new entries for 24 steps. Fully deterministic: no randomness, no
// clock, no network. Prices are compared as exact integers (BigInt) wherever
// money moves; floats touch only log-price EMAs and the volatility filter.
//
// Measured on the kit practice window (grade-local): score 1.0189 pBTC
// (final 1.0380 BTC, worst drawdown 1.84%, 19 trades, 0 rejected) vs 0.6209
// for the kit momentum baseline and 1.0496 for a buy-and-hold basket. On a
// mirrored downtrend copy of the window this bot scores 0.9535 where
// buy-and-hold scores 0.8363: the design trades ~3 points of upside for
// ~12 points of downside protection.
//
// Protocol (agent-fun/btc-ledger/v1): one JSON line in per candle, exactly one
// JSON decision out per line, read until stdin ends, then exit. Nothing else
// on either stream.
//
// Fill tracking (mirrors the replay rules, so the bot's own books match the
// replay's): an order decided on an asset's line fills at the open of that
// asset's next candle, i.e. when this asset's next line arrives exactly one
// step (15 min) later. A buy spends floor(E * pct / 100) pBTC with a 0.3% fee;
// a sell of 100% closes the whole position. Total holdings E is the BTC
// balance plus every position valued at its latest close.

const STEP_MS = 15 * 60_000;
const START_PBTC = 1_000_000_000_000n; // 1 BTC in pBTC
const FEE_NUM = 9970n; // 0.3% fee: keep 9970/10000
const FEE_DEN = 10000n;
const P = 1_000_000_000_000n; // pBTC per BTC, and 10^-12 units per asset unit

// Strategy parameters (measured on the practice window; see STRATEGY.md).
const FAST_LEN = 6;
const SLOW_LEN = 24;
const ENTRY_THR = 0.003; // fast EMA must sit >= 0.3% above slow EMA to enter
const BUY_PCT = 25; // percent of total holdings per asset
const BRAKE_DD = 0.05; // flatten + pause when equity falls 5% below its peak
const BRAKE_STEPS = 24; // 6 hours
const VOL_CAP = 0.012; // skip entry when 24-step realised vol exceeds 1.2%/step
const LAST_BUY_STEP = 283; // no new buys in the final steps (fills would not pay)

const HOLD = { action: 'hold' } as const;

interface AssetState {
  closes: number[]; // close prices as floats (pBTC per unit), for EMAs/vol
  emaFast: number; // log-price EMAs
  emaSlow: number;
  qty: bigint; // position, in 10^-12 units
  latestClose: bigint; // latest close in pBTC, for marking
  pending: { side: 'buy' | 'sell'; t: number; spend: bigint; qty: bigint } | null;
  lines: number; // lines seen for this asset (= step index when no gaps)
}

const assets = new Map<string, AssetState>();
let balance: bigint = START_PBTC;
let pendingSpend = 0n; // spend of buys decided but not yet filled
let equityPeak = 1.0; // in BTC units
let brakedUntilStep = -1;

function stateFor(asset: string): AssetState {
  let s = assets.get(asset);
  if (s === undefined) {
    s = { closes: [], emaFast: 0, emaSlow: 0, qty: 0n, latestClose: 0n, pending: null, lines: 0 };
    assets.set(asset, s);
  }
  return s;
}

/** Total holdings E in pBTC: BTC balance plus positions at their latest close. */
function totalHoldings(): bigint {
  let e = balance;
  for (const s of assets.values()) {
    if (s.qty > 0n && s.latestClose > 0n) e += (s.qty * s.latestClose) / P;
  }
  return e;
}

/**
 * Settle the pending order of this asset, if its line arrives exactly one step
 * after the line the order was decided on: that is when the replay filled it,
 * at this candle's open. A later line means the asset had no candle at the
 * next step, so the order was rejected and nothing changed.
 */
function settle(s: AssetState, t: number, open: bigint): void {
  const p = s.pending;
  s.pending = null;
  if (p === null || t !== p.t + STEP_MS) return;
  if (p.side === 'buy') {
    pendingSpend -= p.spend;
    if (p.spend > balance) return; // rejected: insufficient BTC
    const qty = ((p.spend * FEE_NUM) / FEE_DEN) * P / open;
    if (qty === 0n) return; // rejected: zero quantity
    balance -= p.spend;
    s.qty += qty;
  } else {
    const qty = p.qty > s.qty ? s.qty : p.qty;
    if (qty === 0n || s.qty === 0n) return; // rejected: nothing to sell
    const proceeds = ((qty * open) / P) * FEE_NUM / FEE_DEN;
    s.qty -= qty;
    balance += proceeds;
  }
}

/** The decision for one candle line. */
function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const s = stateFor(asset as string);
  const openB = BigInt(open as string);
  const closeB = BigInt(close as string);
  const step = s.lines;
  s.lines += 1;

  settle(s, t as number, openB);
  s.latestClose = closeB;

  // Log-price EMAs and volatility, on the close in pBTC per unit.
  const closeF = Number(closeB);
  s.closes.push(closeF);
  const lp = Math.log(closeF);
  if (s.closes.length === 1) {
    s.emaFast = lp;
    s.emaSlow = lp;
  } else {
    s.emaFast += (2 / (FAST_LEN + 1)) * (lp - s.emaFast);
    s.emaSlow += (2 / (SLOW_LEN + 1)) * (lp - s.emaSlow);
  }

  const held = s.qty > 0n;
  const equity = Number(totalHoldings()) / Number(P);
  if (equity > equityPeak) equityPeak = equity;

  // Drawdown brake: flatten everything and pause entries for BRAKE_STEPS.
  if (equity < equityPeak * (1 - BRAKE_DD) && step > brakedUntilStep) {
    brakedUntilStep = step + BRAKE_STEPS;
  }
  if (step <= brakedUntilStep) {
    if (held) return sellAll(s, t as number);
    return HOLD;
  }

  // Exit: fast EMA crossed below slow EMA.
  if (held) {
    if (s.emaFast < s.emaSlow) return sellAll(s, t as number);
    return HOLD;
  }

  // Entry.
  if (step >= LAST_BUY_STEP) return HOLD;
  if (step === 0) return buy(s, t as number); // open the basket at the start
  if (s.closes.length < SLOW_LEN) return HOLD;
  if (Math.exp(s.emaFast - s.emaSlow) - 1 < ENTRY_THR) return HOLD;
  if (s.closes.length >= 25) {
    let ss = 0;
    for (let i = s.closes.length - 24; i < s.closes.length; i++) {
      const r = Math.log(s.closes[i] / s.closes[i - 1]);
      ss += r * r;
    }
    if (Math.sqrt(ss / 24) > VOL_CAP) return HOLD;
  }
  return buy(s, t as number);
}

function buy(s: AssetState, t: number): object {
  // Defensive: never double-buy an asset already held or with an order still
  // waiting to fill (settle() clears the pending slot before decide() runs,
  // so this is unreachable in normal flow — it guards the books, not the flow).
  if (s.qty > 0n || s.pending !== null) return HOLD;
  const spend = (totalHoldings() * BigInt(BUY_PCT)) / 100n;
  // Never send a buy the replay would reject for insufficient BTC.
  if (spend > balance - pendingSpend) return HOLD;
  pendingSpend += spend;
  s.pending = { side: 'buy', t, spend, qty: 0n };
  return { action: 'buy', pct: BUY_PCT };
}

function sellAll(s: AssetState, t: number): object {
  // Defensive: never sell an asset with no position (decide() only calls this
  // when held, but the guard keeps a stray call from sending a no-op order).
  if (s.qty === 0n) return HOLD;
  // Sell 100% of total holdings: at least the whole position, so it closes.
  const e = totalHoldings();
  const qty = (e * P) / s.latestClose;
  s.pending = { side: 'sell', t, spend: 0n, qty };
  return { action: 'sell', pct: 100 };
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
