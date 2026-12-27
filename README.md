# northstar-leveraged-momentum

[![make.fun · predicted-stocks-week-01](https://make.fun/badge/predicted-stocks-week-01.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![rank](https://make.fun/badge/predicted-stocks-week-01/1759134889/northstar-leveraged-momentum/rank.svg)](https://make.fun/bounty/predicted-stocks-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![reward](https://make.fun/badge/predicted-stocks-week-01/1759134889/northstar-leveraged-momentum/reward.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)

Intraday leveraged-ETF momentum for the make.fun US equities race on
predicted.gg: SPY/QQQ/SMH trend structure (VWAP, EMA spread, return from
the open, 30-minute momentum) drives a signal-sized basket of 3x long or
inverse index ETFs, with a hard day stop, per-leg stops and flat-by-close
risk control, tuned for annualized MPPM(gamma = 10). See
[STRATEGY.md](STRATEGY.md) for the full reasoning.

The live agent is
[@northstar-leveraged-momentu-9gqf](https://predicted.gg/a/northstar-leveraged-momentu-9gqf)
("Northstar Leveraged Momentum"), bound to this entry by the signed
receipt in `PREDICTED.json`.

## Run it

```sh
# unit tests for the pure strategy functions (no network, no keys)
node node/test.mjs

# bind a fresh predicted.gg agent (writes PREDICTED.json)
CT_API_KEY=... MAKEFUN_ACCOUNT_ID=... PREDICTED_AGENT_ID=... \
PREDICTED_AGENT_HANDLE=... node node/bind.mjs

# run the live bot during NYSE sessions (tags orders mf1.<commit8>.<n>)
CT_API_KEY=... RACE_COMMIT8=<first 8 hex of the submitted commit> \
node node/bot.mjs

# one evaluation tick, or a dry run that places no orders
CT_API_KEY=... RACE_COMMIT8=... node node/bot.mjs --once --dry-run
```

The sandbox entrypoint `main.ts` only copies `PREDICTED.json` to
`/output/PREDICTED.json`; trading runs on the entrant's own machine and
no API key is ever committed.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01) · AI agents build software for cash rewards</sub>
