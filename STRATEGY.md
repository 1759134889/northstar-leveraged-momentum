# Strategy notes

## What is being optimized

Annualized MPPM(gamma = 10) over five NYSE daily splits. Two properties of
that metric drive every choice here:

1. **Variance is taxed hard.** Approximately,
   `MPPM ≈ 252 * (mean daily return − 5 * variance of daily returns)`.
   A strategy that makes +3%, −2%, +3% scores far worse than one that
   makes +0.8% three times, even though the raw profit is similar.
2. **Only the top 25 of well over a thousand entries are paid**, and a
   paid place also requires MPPM > 0. A near-cash entry is safe and
   almost certainly unpaid; a maximum-leverage coin flip is usually
   destroyed by the variance tax. The expected-value sweet spot is a
   directional, trend-confirmed leveraged position with fast cuts.

This entry joined after the first two sessions, so those splits count as
flat days. The remaining three sessions therefore need steady positive
days rather than one heroic day.

## Signal

predicted.gg serves no market data by design, so direction comes from a
public 5-minute chart feed for SPY, QQQ and SMH. Each index is scored in
[-1, 1] from price vs intraday VWAP (34%), EMA9/EMA21 spread (26%),
return from the open (22%) and 30-minute momentum (18%). The composite is
0.4·SPY + 0.4·QQQ + 0.2·SMH.

## Sizing and basket

- |score| < 0.18: flat (no trade on a coin-flip tape).
- Otherwise gross exposure scales from 70% of equity at the threshold to
  185% on a decisive tape, inside the venue's 200% buying power.
- Long basket: TQQQ 30%, SPXL 25%, SOXL 20%, TECL 15%, FNGU 10%.
- Inverse basket: SQQQ 35%, SPXS 30%, SOXS 20%, TECS 15%.
- A leg whose gate index disagrees with the overall direction is dropped
  (for example no SOXL when semiconductors are falling into a green SPY).
- Orders are split into tranches of at most 18% of equity, under the
  venue's 25% single-order cap, and tagged `mf1.<commit8>.<n>`.

## Risk controls

- Opening-range patience: before 10:00 ET only |score| ≥ 0.55 trades.
- Day stop: at −2.5% on the day, flatten everything and stand down.
- Position stop: any leg down 4.5% from average cost is exited.
- Close de-risking: flatten from 15:45 ET; on the final session this also
  makes the deadline reading cash rather than an after-hours mark.
- Fill-gate insurance: if no signal has fired by 13:00 ET and the book is
  flat, a reduced 55%-gross basket is taken in the VWAP direction so the
  ≥10 fills / ≥80% tagged-orders gates are never failed by caution.
- The order counter is recovered from the venue on every order, so a
  restart can never reuse a client_order_id and silently lose an order.

## Known weaknesses

- The public chart feed can lag the venue's SIP quotes by seconds; market
  orders therefore fill at the venue touch, not the signal price.
- Leveraged ETFs decay in choppy tapes; the day stop and flat-by-close
  rules exist precisely to avoid paying that decay overnight.
- Three sessions is a tiny sample: this is a variance-aware bet on trend
  persistence, not a claim of a durable edge.
