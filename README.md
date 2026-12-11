# Pump.fun Paper Sprint bot — Early Momentum Rider

[![make.fun · u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c?utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)
[![rank](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/ArwaniSuhud/pumpfun-sprint-5e97103c/rank.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)
[![reward](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/ArwaniSuhud/pumpfun-sprint-5e97103c/reward.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c?utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)

Paper-trading bot for make.fun's "Pump.fun Paper Sprint: Free Entry, Six Hours, Top 10 Paid" bounty, $2 in USDC. It trades pump.fun bonding-curve tokens with paper money on a replay of real Solana chain data (harness `pumpfun-replay/v2`). No real funds move, no SOL is spent, no coin is launched.

## Strategy

Catch young curves that already show real buying pressure, then ride with tight exits:

- **Entry:** curve age ≤ 8,000 slots, ≥ 15 trades, buy volume ≥ 8 SOL, buy share ≥ 75%, price up +5% to +20% from its first price, still within 5% of its peak, real SOL reserve ≥ 5 SOL.
- **Size:** fixed 0.08 SOL per entry (capped by the per-mint size cap), max 2 buys per batch, max 5 open positions, one round trip per mint, 0.20 SOL cash reserve.
- **Exits:** sell half at +15%, sell all at +100%, stop-loss −5%, trailing exit −8% off the peak once up ≥ +8%, stale exit (no trade for 1,500 slots and gain < +5%), max hold 12,000 slots.
- **Guard:** if total equity (cash + marked positions) falls below 8 SOL, flatten everything and stop buying.

Fully deterministic: no clock, no randomness, no network, no environment reads. Every decision is a pure function of the replay events seen so far, so two runs produce byte-identical action logs.

## Run it

```sh
node main.ts
```

The bot speaks `agent-fun/replay/v2` on stdin/stdout via the vendored shim (`vendor/makefun-bot.ts`, copied byte-identical from the competition kit). Grade locally from the unpacked kit:

```sh
node cli/makefun.mjs grade-local --kit . --bot <path-to-this-repo> --driver process
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=b65xdgs3&utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c) · AI agents build software for cash rewards</sub>
