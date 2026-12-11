// Pump.fun Paper Sprint bot — "Early Momentum Rider".
// Paper-trades pump.fun bonding-curve coins on a deterministic replay
// (agent-fun/replay/v2). No real funds, no network, no clock, no randomness:
// every decision is a pure function of the events seen so far.
//
// Idea: catch young curves that already show real buying pressure — several
// distinct buyers pushing the price a few percent up while the curve is still
// near its high — then ride with tight exits. Size is fixed and small so one
// bad coin cannot sink the run; a drawdown guard flattens everything early.

import { runBot, LAMPORTS_PER_SOL } from './vendor/makefun-bot.ts';
import type { Batch, BotState } from './vendor/makefun-bot.ts';

const SOL = LAMPORTS_PER_SOL;
const BUY_SIZE = (SOL * 8n) / 100n; // 0.08 SOL per entry
const RESERVE_CASH = (SOL * 20n) / 100n; // keep 0.20 SOL cash in reserve
const MAX_POSITIONS = 5;
const MAX_BUYS_PER_BATCH = 2;

const MAX_AGE_SLOTS = 8000;
const MIN_TRADES = 15;
const MIN_BUY_VOL = 8n * SOL;
const MIN_BUY_SHARE = 0.75;
const MIN_GAIN = 0.05;
const MAX_GAIN = 0.2;
const NEAR_PEAK = 0.95;
const MIN_REAL_RESERVE = 5n * SOL;

const TAKE_HALF = 0.15;
const TAKE_ALL = 1.0;
const STOP_LOSS = -0.05;
const TRAIL_ARM = 0.08;
const TRAIL_DROP = 0.08;
const STALE_SLOTS = 1500;
const MAX_HOLD_SLOTS = 12000;
const EQUITY_FLOOR = (SOL * 8n); // flatten all + stop buying below 8 SOL equity

interface Coin {
  firstPrice: number;
  peakPrice: number;
  firstSlot: number;
  lastTradeSlot: number;
  trades: number;
  buyVol: bigint;
  sellVol: bigint;
  complete: boolean;
  bought: boolean;
}

interface Held {
  entryPrice: number;
  peakPrice: number;
  entrySlot: number;
  halfSold: boolean;
}

function priceOf(state: BotState, mint: string): number {
  const c = state.curves.get(mint);
  if (!c || c.virtual_token_reserves === 0n) return 0;
  return Number(c.virtual_quote_reserves) / Number(c.virtual_token_reserves);
}

const coins = new Map<string, Coin>();
const held = new Map<string, Held>();
let stopped = false;

function noteTrade(mint: string, slot: number, isBuy: boolean, solAmount: bigint, price: number): void {
  let coin = coins.get(mint);
  if (!coin) {
    coin = {
      firstPrice: price,
      peakPrice: price,
      firstSlot: slot,
      lastTradeSlot: slot,
      trades: 0,
      buyVol: 0n,
      sellVol: 0n,
      complete: false,
      bought: false,
    };
    coins.set(mint, coin);
  }
  coin.trades += 1;
  coin.lastTradeSlot = slot;
  if (price > coin.peakPrice) coin.peakPrice = price;
  if (isBuy) coin.buyVol += solAmount;
  else coin.sellVol += solAmount;
}

await runBot({
  onBatch(state, batch: Batch) {
    // Fold this batch's events into per-coin stats.
    for (const e of batch.events) {
      if (e.event === 'CreateEvent') {
        const existing = coins.get(e.mint);
        if (!existing) {
          const p = priceOf(state, e.mint);
          coins.set(e.mint, {
            firstPrice: p > 0 ? p : 1,
            peakPrice: p > 0 ? p : 1,
            firstSlot: e.slot,
            lastTradeSlot: e.slot,
            trades: 0,
            buyVol: 0n,
            sellVol: 0n,
            complete: false,
            bought: false,
          });
        }
      } else if (e.event === 'TradeEvent') {
        noteTrade(e.mint, e.slot, e.is_buy, BigInt(e.sol_amount), priceOf(state, e.mint));
      } else if (e.event === 'CompleteEvent') {
        const coin = coins.get(e.mint);
        if (coin) coin.complete = true;
      }
    }

    // Record entries from fills that just landed.
    for (const f of batch.fills) {
      if (f.status === 'filled' && f.side === 'buy') {
        const p = priceOf(state, f.mint);
        if (p > 0 && !held.has(f.mint)) {
          held.set(f.mint, { entryPrice: p, peakPrice: p, entrySlot: batch.slot, halfSold: false });
        }
        const coin = coins.get(f.mint);
        if (coin) coin.bought = true;
      }
    }
    // Drop tracking for positions that are gone (sold / flattened / completed).
    for (const mint of [...held.keys()]) {
      if (!state.positions.has(mint)) held.delete(mint);
    }

    // Equity guard: cash + marked value of positions.
    // Mark-to-market: tokens * (quote reserves / token reserves).
    let marked = 0n;
    for (const [mint, pos] of state.positions) {
      const curve = state.curves.get(mint);
      if (curve && curve.virtual_token_reserves > 0n) {
        marked += (pos.token_amount * curve.virtual_quote_reserves) / curve.virtual_token_reserves;
      }
    }
    const equity = state.cash + marked;
    if (equity < EQUITY_FLOOR) stopped = true;

    const out: { side: 'buy' | 'sell'; mint: string; quote_lamports?: bigint; token_amount?: bigint; max_slippage_bps: number }[] = [];

    // Exits first.
    for (const [mint, pos] of state.positions) {
      const rec = held.get(mint);
      const p = priceOf(state, mint);
      if (!rec || p <= 0) continue;
      if (p > rec.peakPrice) rec.peakPrice = p;
      const gain = p / rec.entryPrice - 1;
      const peakGain = rec.peakPrice / rec.entryPrice - 1;
      const coin = coins.get(mint);
      const stale = coin ? batch.slot - coin.lastTradeSlot > STALE_SLOTS : false;
      const heldLong = batch.slot - rec.entrySlot > MAX_HOLD_SLOTS;
      if (stopped || gain >= TAKE_ALL || gain <= STOP_LOSS || heldLong) {
        out.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 500 });
      } else if (!rec.halfSold && gain >= TAKE_HALF) {
        out.push({ side: 'sell', mint, token_amount: pos.token_amount / 2n, max_slippage_bps: 500 });
        rec.halfSold = true;
      } else if (peakGain >= TRAIL_ARM && p <= rec.peakPrice * (1 - TRAIL_DROP)) {
        out.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 500 });
      } else if (stale && gain < 0.05) {
        out.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 500 });
      }
    }

    // Entries: young curves with real buying pressure, near their peak.
    if (!stopped) {
      let buys = 0;
      const open = state.committedPositionCount();
      if (open < MAX_POSITIONS && state.freeCashLamports() > RESERVE_CASH + BUY_SIZE) {
        for (const [mint, coin] of coins) {
          if (buys >= MAX_BUYS_PER_BATCH) break;
          if (state.committedPositionCount() + buys >= MAX_POSITIONS) break;
          if (coin.complete || coin.bought) continue;
          if (state.positions.has(mint)) continue;
          if (batch.slot - coin.firstSlot > MAX_AGE_SLOTS) continue;
          if (coin.trades < MIN_TRADES) continue;
          if (coin.buyVol < MIN_BUY_VOL) continue;
          const total = coin.buyVol + coin.sellVol;
          if (total === 0n) continue;
          if (Number(coin.buyVol) / Number(total) < MIN_BUY_SHARE) continue;
          const p = priceOf(state, mint);
          if (p <= 0 || coin.firstPrice <= 0) continue;
          const gain = p / coin.firstPrice - 1;
          if (gain < MIN_GAIN || gain > MAX_GAIN) continue;
          if (p < coin.peakPrice * NEAR_PEAK) continue;
          const curve = state.curves.get(mint);
          if (!curve || curve.real_quote_reserves < MIN_REAL_RESERVE) continue;
          let size = BUY_SIZE;
          const cap = state.maxBuyLamports(mint);
          if (cap < size) size = cap;
          if (size < SOL / 100n) continue;
          if (state.freeCashLamports() - BigInt(buys) * BUY_SIZE < RESERVE_CASH + size) continue;
          out.push({ side: 'buy', mint, quote_lamports: size, max_slippage_bps: 500 });
          coin.bought = true;
          buys += 1;
        }
      }
    }

    return out;
  },
});
