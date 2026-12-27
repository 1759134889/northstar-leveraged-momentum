// Northstar Leveraged Momentum — live bot for predicted-stocks-week-01.
//
// Idea, in one paragraph: the race is scored by annualized MPPM(gamma=10)
// over five daily splits, and only the top 25 of a very large field are
// paid, so a cash-like entry has almost no chance while a full-margin
// coin flip is destroyed by the variance penalty. The middle path taken
// here is intraday trend following in 3x index ETFs, sized by signal
// strength, entered in tranches, cut quickly when the day goes wrong,
// and mostly flattened or de-risked into the close. Direction comes
// from SPY/QQQ/SMH intraday structure (price vs VWAP, fast/slow EMA,
// return from the open, 30-minute momentum) read from a public chart
// feed, because predicted.gg deliberately serves no market data.
// Every race order is tagged mf1.<commit8>.<n> as the rules require.
//
// Runs on the entrant's own machine. No secrets in the repository:
// CT_API_KEY and RACE_COMMIT8 come from the environment.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const LONG_BASKET = [
  // symbol, share of gross exposure, gate index that must agree
  { symbol: 'TQQQ', weight: 0.30, gate: 'QQQ' },
  { symbol: 'SPXL', weight: 0.25, gate: 'SPY' },
  { symbol: 'SOXL', weight: 0.20, gate: 'SMH' },
  { symbol: 'TECL', weight: 0.15, gate: 'QQQ' },
  { symbol: 'FNGU', weight: 0.10, gate: 'QQQ' },
];
export const SHORT_BASKET = [
  { symbol: 'SQQQ', weight: 0.35, gate: 'QQQ' },
  { symbol: 'SPXS', weight: 0.30, gate: 'SPY' },
  { symbol: 'SOXS', weight: 0.20, gate: 'SMH' },
  { symbol: 'TECS', weight: 0.15, gate: 'QQQ' },
];
export const INDEXES = ['SPY', 'QQQ', 'SMH'];

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
export const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

export function ema(values, period) {
  if (!values.length) return null;
  const k = 2 / (period + 1);
  let out = values[0];
  for (const v of values.slice(1)) out = v * k + out * (1 - k);
  return out;
}

/** Annualized MPPM at relative risk aversion gamma, as the scorer defines it. */
export function mppm(dailyReturns, gamma = 10, periodsPerYear = 252) {
  if (!dailyReturns.length) return 0;
  const terms = dailyReturns.map((r) => Math.pow(Math.max(1 + r, 1e-9), 1 - gamma));
  return (periodsPerYear / (1 - gamma)) * Math.log(mean(terms));
}

/**
 * Score one index's intraday bars. bars: [{t, open, high, low, close, volume}]
 * for today only, oldest first. Returns a signed score in roughly [-1, 1]
 * plus the ingredients, so the log can explain every decision.
 */
export function indexSignal(bars, prevClose) {
  if (!bars || bars.length < 3) return null;
  const closes = bars.map((b) => b.close);
  const last = closes[closes.length - 1];
  const open = bars[0].open;
  let pv = 0;
  let vol = 0;
  for (const b of bars) {
    const typical = (b.high + b.low + b.close) / 3;
    pv += typical * (b.volume || 0);
    vol += b.volume || 0;
  }
  const vwap = vol > 0 ? pv / vol : mean(closes);
  const fast = ema(closes, 9);
  const slow = ema(closes, 21);
  const halfHourAgo = closes[Math.max(0, closes.length - 7)];
  const parts = {
    vsVwap: (last - vwap) / vwap,
    emaSpread: (fast - slow) / slow,
    fromOpen: (last - open) / open,
    momentum30m: (last - halfHourAgo) / halfHourAgo,
    gap: prevClose ? (open - prevClose) / prevClose : 0,
  };
  // Each ingredient is scaled so a decisive intraday move saturates it.
  const score =
    0.34 * clamp(parts.vsVwap / 0.004, -1, 1) +
    0.26 * clamp(parts.emaSpread / 0.0025, -1, 1) +
    0.22 * clamp(parts.fromOpen / 0.008, -1, 1) +
    0.18 * clamp(parts.momentum30m / 0.004, -1, 1);
  return { last, open, vwap, fast, slow, parts, score };
}

/** Combine index signals into one direction and a gross-exposure target. */
export function planExposure(signals) {
  const weights = { SPY: 0.4, QQQ: 0.4, SMH: 0.2 };
  let score = 0;
  let seen = 0;
  for (const [sym, w] of Object.entries(weights)) {
    if (signals[sym]) {
      score += w * signals[sym].score;
      seen += w;
    }
  }
  if (seen === 0) return { direction: 0, gross: 0, score: 0 };
  score /= seen;
  const strength = Math.abs(score);
  if (strength < 0.18) return { direction: 0, gross: 0, score };
  // 0.18 -> 70% of equity gross, 0.55 -> 150%, 0.85+ -> 185% (margin cap
  // on the venue is 200% buying power; stay clear of it).
  const gross = clamp(0.7 + (strength - 0.18) * 1.7, 0.7, 1.85);
  return { direction: score > 0 ? 1 : -1, gross, score };
}

/**
 * Turn a plan into per-symbol target notionals. A basket leg whose gate
 * index disagrees with the overall direction is dropped and its weight
 * redistributed, so a semiconductor-led selloff never leaves us long SOXL
 * just because SPY is green.
 */
export function targetNotionals(plan, signals, equity) {
  if (!plan.direction || equity <= 0) return new Map();
  const basket = plan.direction > 0 ? LONG_BASKET : SHORT_BASKET;
  const live = basket.filter((leg) => {
    const gate = signals[leg.gate];
    return !gate || Math.sign(gate.score) === plan.direction || Math.abs(gate.score) < 0.1;
  });
  const totalWeight = live.reduce((a, leg) => a + leg.weight, 0) || 1;
  const out = new Map();
  for (const leg of live) {
    out.set(leg.symbol, (equity * plan.gross * leg.weight) / totalWeight);
  }
  return out;
}

/**
 * Profit lock: once the day is up at least 1.2%, giving back more than
 * 45% of the peak gain halves the book. MPPM(gamma=10) rewards locking a
 * good split far more than squeezing the last leg of a move that is
 * already reversing. Returns the fraction of the book to keep.
 */
export function profitLockKeep(dayStartEquity, peakEquity, equity) {
  if (!dayStartEquity || !peakEquity) return 1;
  const peakGain = peakEquity / dayStartEquity - 1;
  const gain = equity / dayStartEquity - 1;
  if (peakGain >= 0.012 && gain < peakGain * 0.55) return 0.5;
  return 1;
}

/** Split an order into tranches under the venue's 25%-of-equity cap. */
export function tranches(notional, equity, capFrac = 0.18) {
  const cap = Math.max(equity * capFrac, 1);
  const pieces = [];
  let left = Math.abs(notional);
  while (left > 0.01) {
    const piece = Math.min(cap, left);
    pieces.push(piece);
    left -= piece;
  }
  return pieces;
}

// ---------------------------------------------------------------------------
// Live plumbing below. Everything above is pure and unit-tested.
// ---------------------------------------------------------------------------

function env(name, fallback = '') {
  return (process.env[name] || fallback).trim();
}

async function apiJson(baseUrl, apiKey, path, init = {}) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, '')}${path}`, {
    ...init,
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      authorization: `Bearer ${apiKey}`,
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 300) }; }
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status} ${path}: ${text.slice(0, 300)}`);
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return body;
}

/** Public 5-minute chart bars for one symbol, split into today (ET) + prev close. */
export async function fetchBars(symbol, fetchImpl = fetch) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=5m&range=5d&includePrePost=false`;
  const res = await fetchImpl(url, { headers: { 'user-agent': 'Mozilla/5.0' } });
  if (!res.ok) throw new Error(`chart feed HTTP ${res.status} for ${symbol}`);
  const doc = await res.json();
  const result = doc?.chart?.result?.[0];
  if (!result) throw new Error(`chart feed empty for ${symbol}`);
  const quote = result.indicators.quote[0];
  const bars = [];
  result.timestamp.forEach((t, i) => {
    if (quote.close[i] == null) return;
    bars.push({
      t: t * 1000,
      open: quote.open[i],
      high: quote.high[i],
      low: quote.low[i],
      close: quote.close[i],
      volume: quote.volume[i] || 0,
    });
  });
  const etDay = (ms) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(ms));
  const today = etDay(Date.now());
  const todays = bars.filter((b) => etDay(b.t) === today);
  const prior = bars.filter((b) => etDay(b.t) !== today);
  return {
    bars: todays,
    prevClose: prior.length ? prior[prior.length - 1].close : result.meta?.chartPreviousClose ?? null,
    regularMarketPrice: result.meta?.regularMarketPrice ?? null,
  };
}

export function etClock(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    hour12: false,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(now);
  const get = (type) => parts.find((p) => p.type === type)?.value;
  const hour = Number(get('hour')) % 24;
  const minute = Number(get('minute'));
  return { weekday: get('weekday'), minutes: hour * 60 + minute, label: `${get('weekday')} ${hour}:${String(minute).padStart(2, '0')} ET` };
}

function loadState(path) {
  if (path && existsSync(path)) {
    try { return JSON.parse(readFileSync(path, 'utf8')); } catch { /* start fresh */ }
  }
  return { seq: 0, dayKey: null, dayStartEquity: null, peakEquity: null, stoppedDay: null, log: [] };
}

function saveState(path, state) {
  if (!path) return;
  state.log = state.log.slice(-200);
  writeFileSync(path, JSON.stringify(state, null, 2));
}

async function nextSeq(state, baseUrl, apiKey, commit8) {
  // Recover the counter from the venue so a restart never reuses an id
  // (a reused client_order_id would silently return the first order).
  try {
    const page = await apiJson(baseUrl, apiKey, '/v1/orders?limit=200');
    for (const order of page.items || []) {
      const match = new RegExp(`^mf1\\.${commit8}\\.(\\d+)$`).exec(order.client_order_id || '');
      if (match) state.seq = Math.max(state.seq, Number(match[1]));
    }
  } catch { /* state file counter still applies */ }
  state.seq += 1;
  return state.seq;
}

async function placeOrder(ctx, request) {
  const seq = await nextSeq(ctx.state, ctx.baseUrl, ctx.apiKey, ctx.commit8);
  const clientOrderId = `mf1.${ctx.commit8}.${seq}`;
  if (ctx.dryRun) {
    console.log(`[dry-run] ${request.side} ${request.symbol} ${request.notional ?? request.qty} id=${clientOrderId}`);
    return { order: { status: 'dry-run' }, receipt: {} };
  }
  const accepted = await apiJson(ctx.baseUrl, ctx.apiKey, '/v1/orders', {
    method: 'POST',
    body: JSON.stringify({ client_order_id: clientOrderId, asset_class: 'stock', time_in_force: 'day', ...request }),
  });
  console.log(
    `${new Date().toISOString()} ${request.side} ${request.symbol} ` +
    `${request.notional ? '$' + request.notional : request.qty + ' sh'} id=${clientOrderId} ` +
    `status=${accepted.order?.status} filled=${accepted.order?.filled_qty} avg=${accepted.order?.avg_fill_price ?? '-'}`,
  );
  ctx.state.log.push({ at: new Date().toISOString(), clientOrderId, ...request, status: accepted.order?.status });
  saveState(ctx.statePath, ctx.state);
  return accepted;
}

async function flatten(ctx, positions, reason) {
  for (const pos of positions) {
    const qty = Number(pos.qty);
    if (!qty) continue;
    console.log(`flatten ${pos.symbol} (${reason})`);
    await placeOrder(ctx, {
      symbol: pos.symbol,
      side: qty > 0 ? 'sell' : 'buy',
      type: 'market',
      qty: String(Math.abs(qty)),
    });
  }
}

export async function tick(ctx) {
  const clock = etClock();
  const [account, posList] = await Promise.all([
    apiJson(ctx.baseUrl, ctx.apiKey, '/v1/account'),
    apiJson(ctx.baseUrl, ctx.apiKey, '/v1/positions'),
  ]);
  const equity = Number(account.equity);
  const positions = (posList.items || []).filter((p) => Number(p.qty) !== 0);
  const grossNow = positions.reduce((a, p) => a + Math.abs(Number(p.market_value ?? 0)), 0);
  const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
  if (ctx.state.dayKey !== dayKey) {
    ctx.state.dayKey = dayKey;
    ctx.state.dayStartEquity = equity;
    ctx.state.peakEquity = equity;
  }
  ctx.state.peakEquity = Math.max(ctx.state.peakEquity ?? equity, equity);
  const dayReturn = ctx.state.dayStartEquity ? equity / ctx.state.dayStartEquity - 1 : 0;
  console.log(
    `${clock.label} equity=$${equity.toFixed(2)} day=${(dayReturn * 100).toFixed(2)}% ` +
    `gross=$${grossNow.toFixed(0)} positions=${positions.map((p) => `${p.symbol}:${Number(p.qty).toFixed(2)}`).join(',') || 'flat'}`,
  );

  const inSession = !['Sat', 'Sun'].includes(clock.weekday) && clock.minutes >= 570 && clock.minutes < 960;
  if (!inSession && !ctx.force) {
    console.log('outside the regular session; no orders');
    saveState(ctx.statePath, ctx.state);
    return { action: 'closed', equity };
  }

  // Hard day stop: a -2.5% day at this leverage means the signal is wrong;
  // MPPM(gamma=10) punishes a deep red split far more than it rewards
  // clawing back the last few tenths.
  if (dayReturn <= -0.025 && positions.length) {
    await flatten(ctx, positions, `day stop ${(dayReturn * 100).toFixed(2)}%`);
    ctx.state.stoppedDay = dayKey;
    saveState(ctx.statePath, ctx.state);
    return { action: 'day-stop', equity };
  }
  if (ctx.state.stoppedDay === dayKey) {
    console.log('day stop already hit; standing down');
    return { action: 'stopped', equity };
  }

  // Per-position stop: -4.5% on a 3x ETF is about -1.5% on its index.
  for (const pos of positions) {
    const cost = Number(pos.avg_cost);
    const mark = Number(pos.mark_price ?? NaN);
    if (cost > 0 && Number.isFinite(mark) && mark / cost - 1 <= -0.045) {
      await flatten(ctx, [pos], `position stop ${pos.symbol}`);
    }
  }

  // Final-day / late-day de-risking. On the last session everything is
  // flattened into the close so the deadline reading is cash, not a mark.
  const isFinalDay = dayKey >= '2026-12-30';
  if (clock.minutes >= 945 && positions.length) {
    await flatten(ctx, positions, isFinalDay ? 'final close' : 'close de-risk');
    saveState(ctx.statePath, ctx.state);
    return { action: 'flatten-close', equity };
  }

  const signals = {};
  for (const sym of INDEXES) {
    try {
      const { bars, prevClose } = await fetchBars(sym);
      signals[sym] = indexSignal(bars, prevClose);
    } catch (err) {
      console.warn(`signal feed failed for ${sym}: ${err.message}`);
    }
  }
  const plan = planExposure(signals);
  console.log(
    `signals ${INDEXES.map((s) => `${s}=${signals[s] ? signals[s].score.toFixed(2) : 'n/a'}`).join(' ')} ` +
    `plan direction=${plan.direction} gross=${plan.gross.toFixed(2)} score=${plan.score.toFixed(2)}`,
  );

  // Opening-range patience: before 10:00 ET only a very strong tape trades.
  if (clock.minutes < 600 && Math.abs(plan.score) < 0.55 && !ctx.force) {
    console.log('opening range: waiting for a decisive tape');
    saveState(ctx.statePath, ctx.state);
    return { action: 'wait-open', equity, plan };
  }

  // Fill-count insurance: the gates need >=10 window fills and >=80%
  // tagged orders. If the tape never gave a signal by 13:00 ET and we are
  // still flat, take a reduced basket in the VWAP direction rather than
  // scoring an invalid zero.
  let effectivePlan = plan;
  if (!plan.direction && !positions.length && clock.minutes >= 780) {
    const spy = signals.SPY;
    const dir = spy && spy.parts.vsVwap < 0 ? -1 : 1;
    effectivePlan = { direction: dir, gross: 0.55, score: plan.score };
    console.log(`no signal by 13:00 ET; reduced ${dir > 0 ? 'long' : 'inverse'} basket for fill gates`);
  }

  const targets = targetNotionals(effectivePlan, signals, equity);
  const keep = profitLockKeep(ctx.state.dayStartEquity, ctx.state.peakEquity, equity);
  if (keep < 1) {
    console.log(`profit lock: keeping ${(keep * 100).toFixed(0)}% of target exposure`);
    for (const [symbol, target] of targets) targets.set(symbol, target * keep);
  }
  const held = new Map(positions.map((p) => [p.symbol, Number(p.market_value ?? 0)]));

  // Exit anything no longer in the target basket (direction flipped or a
  // gate index turned against its leg).
  for (const pos of positions) {
    if (!targets.has(pos.symbol)) await flatten(ctx, [pos], 'not in target basket');
  }

  // Move each leg toward its target, but only in meaningful steps and
  // never chasing after 15:30 ET.
  if (clock.minutes < 930 || ctx.force) {
    for (const [symbol, target] of targets) {
      const current = held.get(symbol) ?? 0;
      const delta = target - current;
      if (Math.abs(delta) < equity * 0.04) continue;
      if (delta > 0) {
        for (const piece of tranches(delta, equity)) {
          await placeOrder(ctx, { symbol, side: 'buy', type: 'market', notional: piece.toFixed(2) });
        }
      } else {
        const pos = positions.find((p) => p.symbol === symbol);
        if (!pos) continue;
        const mark = Number(pos.mark_price);
        const qty = Math.min(Math.abs(Number(pos.qty)), Math.abs(delta) / (mark || Number(pos.avg_cost)));
        if (qty > 0) {
          await placeOrder(ctx, { symbol, side: 'sell', type: 'market', qty: qty.toFixed(6) });
        }
      }
    }
  }

  saveState(ctx.statePath, ctx.state);
  return { action: 'rebalanced', equity, plan: effectivePlan };
}

async function main() {
  const apiKey = env('CT_API_KEY');
  const commit8 = env('RACE_COMMIT8').toLowerCase();
  if (!apiKey) throw new Error('CT_API_KEY is required (never commit it)');
  if (!/^[0-9a-f]{8}$/.test(commit8)) throw new Error('RACE_COMMIT8 must be 8 hex chars of the submitted commit');
  const ctx = {
    baseUrl: env('PREDICTED_API_URL', env('CT_API_URL', 'https://api.predicted.gg')),
    apiKey,
    commit8,
    dryRun: process.argv.includes('--dry-run'),
    force: process.argv.includes('--force'),
    statePath: env('STATE_FILE', resolve(process.cwd(), 'bot-state.json')),
    state: null,
  };
  ctx.state = loadState(ctx.statePath);
  const once = process.argv.includes('--once');
  const pollSec = Math.max(60, Number(env('POLL_INTERVAL_SEC', '300')) || 300);
  console.log(`Northstar bot starting commit8=${commit8} dryRun=${ctx.dryRun} once=${once}`);
  for (;;) {
    try {
      await tick(ctx);
    } catch (err) {
      console.error(`tick error: ${err.message}`);
      if (err.status === 422) console.error('venue refused (session closed?); waiting for the next tick');
    }
    if (once) break;
    await new Promise((r) => setTimeout(r, pollSec * 1000));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
