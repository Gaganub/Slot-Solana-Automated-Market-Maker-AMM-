/**
 * Slot AMM — client-side simulation engine.
 *
 * Replays the exact on-chain lifecycle locally so the dashboard can run
 * without a deployed program:
 *
 *   intra-slot accumulation (bots + you) -> slot closes -> closed-form
 *   clearing P* = (R_a + A_in)/(R_b + B_in) -> peer-to-peer netting ->
 *   net imbalance routed through CP reserves -> settlement at uniform price.
 *
 * Every clearing computation uses the same BigInt code path as the Anchor
 * program (src/lib/slot/math.ts is a 1:1 port of programs/slot/src/math.rs).
 *
 * MEV metrics (simulated, clearly labeled in the UI):
 *  - "Toxic MEV prevented" per batch = Σ over orders of the value a trader
 *    loses when the SAME flow is executed sequentially on a classic AMM
 *    (arrival order). In the sequential world that value is captured by
 *    latency adversaries (sandwich/frontrunners). Batch clearing withholds it.
 *  - "LP capital saved (LVR)" per batch = crossed volume x relative price
 *    shift — the adverse-selection exposure the pool avoids because matched
 *    volume never touches the reserves.
 */

import {
  applyClaimFee,
  clearingPrice,
  cpOut,
  demand,
  matchedVolumeA,
  netFlowASide,
  netFlowBSide,
  priceMul,
  priceDiv,
  priceToNumber,
  uniformPayout,
  type Price,
} from "./math";
import {
  TOKEN_A,
  TOKEN_B,
  type BatchResult,
  type EngineStats,
  type LiveOrder,
  type OrderSide,
  type SlotSnapshot,
  type UserOrder,
} from "./types";

// ---------------------------------------------------------------------------
// Deterministic RNG (stable SSR + reset behavior)
// ---------------------------------------------------------------------------

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

// ---------------------------------------------------------------------------
// Constants — Token A = USDC (6dp), Token B = SOL (9dp)
// ---------------------------------------------------------------------------

const START_SLOT = 314_928_100;
const RESERVE_A = 2_500_000n * 10n ** 6n; // 2.5M USDC
const RESERVE_B = 16_500n * 10n ** 9n; // 16,500 SOL  -> ~151.5 USDC/SOL
const START_BAL_A = 25_000n * 10n ** 6n;
const START_BAL_B = 150n * 10n ** 9n;
const PRICE_ANCHOR = 151.5;
const HISTORY_CAP = 90;
const PREFILL_BATCHES = 40;

export type EngineEvent =
  | { type: "cleared"; order: UserOrder; slot: number }
  | { type: "placed"; slot: number }
  | { type: "claimed"; order: UserOrder }
  | { type: "reset" };

interface Wave {
  remaining: number;
  side: OrderSide;
}

export class SlotEngine {
  private rng = mulberry32(0x510757);
  private listeners = new Set<() => void>();
  private orderSeq = 1;

  // lifecycle
  running = true;
  autoClaim = true;
  slotLenMs = 400;
  private elapsed = 0;
  private lastTick = 0;
  private arrivalDebt = 0;
  progress = 0; // 0..1 within the active slot (read directly by the ring)

  // state
  slot = START_SLOT;
  private batchAIn = 0n;
  private batchBIn = 0n;
  private batchOrders: LiveOrder[] = [];
  reserveA = RESERVE_A;
  reserveB = RESERVE_B;
  externalPrice = PRICE_ANCHOR;
  balanceA = START_BAL_A;
  balanceB = START_BAL_B;
  userOrders: UserOrder[] = [];
  history: BatchResult[] = [];
  lastPrice = PRICE_ANCHOR;
  lastClearAt = 0;
  private wave: Wave | null = null;

  stats: EngineStats = {
    mevPrevented: 0,
    lvrSaved: 0,
    volumeA: 0n,
    matchedA: 0n,
    ordersCleared: 0,
    batchesCleared: 0,
  };

  lpFeesA = 0n;
  lpFeesB = 0n;

  onEvent: ((e: EngineEvent) => void) | null = null;

  constructor() {
    this.prefill();
  }

  // -------------------------------------------------------------------------
  // Subscriptions / snapshot
  // -------------------------------------------------------------------------

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private notify() {
    for (const fn of this.listeners) fn();
  }

  getSnapshot(): SlotSnapshot {
    return {
      slot: this.slot,
      slotLenMs: this.slotLenMs,
      batch: { aIn: this.batchAIn, bIn: this.batchBIn, orders: [...this.batchOrders] },
      pool: {
        reserveA: this.reserveA,
        reserveB: this.reserveB,
        feeNum: 20n,
        feeDen: 10_000n,
        lpFeesA: this.lpFeesA,
        lpFeesB: this.lpFeesB,
      },
      poolPrice: this.poolPrice(),
      externalPrice: this.externalPrice,
      lastPrice: this.lastPrice,
      userOrders: [...this.userOrders],
      balanceA: this.balanceA,
      balanceB: this.balanceB,
      stats: { ...this.stats },
      history: this.history,
      lastClearAt: this.lastClearAt,
      running: this.running,
    };
  }

  poolPrice(): number {
    // price of 1 B in A: (R_a / 10^6) / (R_b / 10^9)
    return Number(this.reserveA) / 1e6 / (Number(this.reserveB) / 1e9);
  }

  /** Live indicative clearing price including everything already in the batch. */
  indicativePrice(extraA = 0n, extraB = 0n): Price {
    return clearingPrice(this.reserveA, this.reserveB, this.batchAIn + extraA, this.batchBIn + extraB);
  }

  // -------------------------------------------------------------------------
  // Main loop — call from requestAnimationFrame
  // -------------------------------------------------------------------------

  tick(now: number) {
    if (!this.running) {
      this.lastTick = now;
      return;
    }
    const dt = Math.min(now - this.lastTick, 100);
    this.lastTick = now;
    if (dt <= 0) return;

    this.elapsed += dt;
    this.progress = Math.min(1, this.elapsed / this.slotLenMs);

    // Bot arrivals — Poisson-ish, scaled so flow per SLOT is speed-independent.
    const lambdaPerSlot = this.wave ? 14 : 8;
    this.arrivalDebt += (lambdaPerSlot * dt) / this.slotLenMs;
    let spawned = 0;
    while (this.arrivalDebt >= 1 && spawned < 3) {
      this.arrivalDebt -= 1;
      this.spawnBot();
      spawned++;
    }

    let cleared = false;
    while (this.elapsed >= this.slotLenMs) {
      this.elapsed -= this.slotLenMs;
      this.closeBatch();
      cleared = true;
    }
    if (!cleared && spawned === 0) return; // nothing changed — skip render
    this.notify();
  }

  // -------------------------------------------------------------------------
  // Bot flow
  // -------------------------------------------------------------------------

  private spawnBot() {
    if (this.wave && this.rng() < 0.18) {
      this.wave = null; // waves decay
    } else if (!this.wave && this.rng() < 1 / 16) {
      this.wave = {
        remaining: 5 + Math.floor(this.rng() * 9),
        side: this.rng() < 0.5 ? "buy" : "sell",
      };
    }

    // Direction: arbitrage bots pull the pool toward the external price;
    // toxic waves override direction for a stretch of slots.
    const gap = this.externalPrice / this.poolPrice() - 1;
    let side: OrderSide = this.rng() < 0.5 ? "buy" : "sell";
    if (this.wave && this.rng() < 0.85) {
      side = this.wave.side;
      this.wave.remaining--;
    } else if (gap > 0 && this.rng() < Math.min(0.9, gap * 60)) {
      side = "buy"; // SOL is worth more outside -> buy it from the pool
    } else if (gap < 0 && this.rng() < Math.min(0.9, -gap * 60)) {
      side = "sell";
    }

    // Notional: log-uniform $200..$6,000, whales ~2% up to $60k, capped at 3% of pool.
    let notional = Math.exp(Math.log(200) + this.rng() * (Math.log(6000) - Math.log(200)));
    if (this.rng() < 0.02) notional = 10_000 + this.rng() * 50_000;
    const poolValueA = Number(this.reserveA) / 1e6;
    notional = Math.min(notional, poolValueA * 0.03);

    const price = this.poolPrice();
    const amountIn =
      side === "buy"
        ? BigInt(Math.round(notional * 1e6)) // pay USDC
        : BigInt(Math.round((notional / price) * 1e9)); // pay SOL

    if (amountIn <= 0n) return;
    this.pushOrder(side, amountIn, this.makeHandle(), false);
  }

  private pushOrder(side: OrderSide, amountIn: bigint, handle: string, isUser: boolean) {
    this.batchOrders.push({
      id: `o${this.orderSeq++}`,
      side,
      amountIn,
      handle,
      isUser,
      placedAt: this.elapsed,
    });
    if (side === "buy") this.batchAIn += amountIn;
    else this.batchBIn += amountIn;
  }

  private makeHandle(): string {
    const pick = () => BASE58[Math.floor(this.rng() * BASE58.length)];
    let a = "";
    let b = "";
    for (let i = 0; i < 4; i++) {
      a += pick();
      b += pick();
    }
    return `${a}…${b}`;
  }

  // -------------------------------------------------------------------------
  // Batch clearing — the core
  // -------------------------------------------------------------------------

  private closeBatch() {
    const aIn = this.batchAIn;
    const bIn = this.batchBIn;
    const orders = this.batchOrders;
    const rA0 = this.reserveA;
    const rB0 = this.reserveB;
    const poolPriceBefore = this.poolPrice();

    const p = clearingPrice(rA0, rB0, aIn, bIn);
    const { aDemand, bDemand } = demand(aIn, bIn, rA0, rB0);

    // --- peer-to-peer matched volume (A-value) ---
    const matchedA = matchedVolumeA(aIn, bIn, p);

    // --- simulated sequential counterfactual -> toxic MEV ---
    const mevRaw = this.simulateSequentialMEV(orders, rA0, rB0, p);

    // --- net imbalance through the CP reserves (exact on-chain math) ---
    let netA = 0n;
    let netB = 0n;
    let side: 0 | 1 | 2 = 0;
    if (aDemand > bDemand) {
      const f = netFlowASide(aIn, bIn, p);
      netA = f.netA;
      netB = f.netB;
      this.reserveA = rA0 + netA;
      this.reserveB = rB0 >= netB ? rB0 - netB : 0n; // saturating_sub
      side = 1;
    } else if (bDemand > aDemand) {
      const f = netFlowBSide(aIn, bIn, p);
      netA = f.netA;
      netB = f.netB;
      this.reserveB = rB0 + netB;
      this.reserveA = rA0 >= netA ? rA0 - netA : 0n; // saturating_sub
      side = 2;
    }
    const signedNetA =
      side === 1 ? netA : side === 2 ? -netA : 0n; // A-value of net flow (+ = A enters)

    // --- resolve user orders at the uniform price ---
    const clearedUser: UserOrder[] = [];
    for (const uo of this.userOrders) {
      if (uo.status !== "accumulating" || uo.batchSlot !== this.slot) continue;
      const gross = uniformPayout(uo.side === "buy", uo.amountIn, p);
      const out = applyClaimFee(gross);
      uo.amountOut = out;
      uo.execPrice =
        out === 0n
          ? 0
          : uo.side === "buy"
            ? Number(uo.amountIn) / 1e6 / (Number(out) / 1e9)
            : Number(out) / 1e6 / (Number(uo.amountIn) / 1e9);
      const refunded = out < uo.minAmountOut;
      if (refunded) {
        uo.status = "refunded";
        if (uo.side === "buy") this.balanceA += uo.amountIn;
        else this.balanceB += uo.amountIn;
      } else if (this.autoClaim) {
        uo.status = "claimed";
        if (uo.side === "buy") this.balanceB += out;
        else this.balanceA += out;
      } else {
        uo.status = "filled";
      }
      // Claim-time fee accrues to LPs (stays inside the vaults).
      if (!refunded) {
        const fee = gross - out;
        if (uo.side === "buy") this.lpFeesB += fee;
        else this.lpFeesA += fee;
      }
      clearedUser.push(uo);
      this.onEvent?.({ type: "cleared", order: { ...uo }, slot: this.slot });
    }

    // --- stats & history ---
    const poolPriceAfter = this.poolPrice();
    const priceDisplay = priceToNumber(p);
    const relShift = Math.abs(priceDisplay - poolPriceBefore) / Math.max(poolPriceBefore, 1e-9);
    const lvr = Number(matchedA) * relShift;
    const totalAValue = aIn > priceMul(p, bIn) ? aIn : priceMul(p, bIn);

    this.stats = {
      mevPrevented: this.stats.mevPrevented + Number(mevRaw) / 1e6,
      lvrSaved: this.stats.lvrSaved + lvr / 1e6,
      volumeA: this.stats.volumeA + totalAValue,
      matchedA: this.stats.matchedA + matchedA,
      ordersCleared: this.stats.ordersCleared + orders.length,
      batchesCleared: this.stats.batchesCleared + 1,
    };

    const result: BatchResult = {
      slot: this.slot,
      price: priceDisplay,
      priceNum: p.num,
      priceDen: p.den,
      aIn,
      bIn,
      matchedA,
      netA: signedNetA,
      side,
      mevPrevented: Number(mevRaw) / 1e6,
      lvrSaved: lvr / 1e6,
      poolPriceBefore,
      poolPriceAfter,
      externalPrice: this.externalPrice,
      orders: orders.length,
    };
    this.history.push(result);
    if (this.history.length > HISTORY_CAP) this.history.splice(0, this.history.length - HISTORY_CAP);
    this.lastPrice = priceDisplay;
    this.lastClearAt = Date.now();

    // --- external price random walk + gentle mean reversion ---
    const gauss = (this.rng() + this.rng() + this.rng() - 1.5) * 2; // ~N(0,1)-ish
    this.externalPrice *= Math.exp(gauss * 0.0006);
    this.externalPrice += (PRICE_ANCHOR - this.externalPrice) * 0.004;

    // --- next batch ---
    this.slot += 1;
    this.batchAIn = 0n;
    this.batchBIn = 0n;
    this.batchOrders = [];
  }

  /** Sequential-AMM counterfactual: value traders lose to execution order. */
  private simulateSequentialMEV(orders: LiveOrder[], rA0: bigint, rB0: bigint, p: Price): bigint {
    let sA = rA0;
    let sB = rB0;
    let mev = 0n;
    for (const o of orders) {
      if (o.side === "buy") {
        const outB = cpOut(o.amountIn, sA, sB);
        sA += o.amountIn;
        sB = sB >= outB ? sB - outB : 0n;
        const uniA = o.amountIn; // uniform fill is worth exactly what was paid
        const seqA = priceMul(p, outB); // sequential fill valued at P*
        if (uniA > seqA) mev += uniA - seqA;
      } else {
        const outA = cpOut(o.amountIn, sB, sA);
        sB += o.amountIn;
        sA = sA >= outA ? sA - outA : 0n;
        const uniA = priceMul(p, o.amountIn);
        if (uniA > outA) mev += uniA - outA;
      }
    }
    return mev;
  }

  // -------------------------------------------------------------------------
  // User actions
  // -------------------------------------------------------------------------

  /** Demo faucet — tops up the simulated wallet (simulation mode only). */
  faucet(): void {
    this.balanceA += 10_000n * 10n ** 6n; // +10,000 USDC
    this.balanceB += 50n * 10n ** 9n; // +50 SOL
    this.notify();
  }

  placeOrder(side: OrderSide, amountIn: bigint, slippageBps: number): { ok: boolean; error?: string; order?: UserOrder } {
    if (amountIn <= 0n) return { ok: false, error: "Enter an amount" };
    const bal = side === "buy" ? this.balanceA : this.balanceB;
    if (amountIn > bal) return { ok: false, error: `Insufficient ${side === "buy" ? TOKEN_A.symbol : TOKEN_B.symbol} balance` };

    // Lock funds into the batch vault (faithful to place_order on-chain).
    if (side === "buy") this.balanceA -= amountIn;
    else this.balanceB -= amountIn;

    const extraA = side === "buy" ? amountIn : 0n;
    const extraB = side === "sell" ? amountIn : 0n;
    const pLive = this.indicativePrice(extraA, extraB);
    const gross = uniformPayout(side === "buy", amountIn, pLive);
    const estOut = applyClaimFee(gross);
    const minAmountOut = (estOut * BigInt(10_000 - slippageBps)) / 10_000n;

    const order: UserOrder = {
      id: `u${this.orderSeq++}`,
      side,
      amountIn,
      minAmountOut,
      batchSlot: this.slot,
      status: "accumulating",
      amountOut: 0n,
      execPrice: 0,
      clearedAt: 0,
    };
    this.userOrders.push(order);
    if (this.userOrders.length > 40) this.userOrders.splice(0, this.userOrders.length - 40);

    this.pushOrder(side, amountIn, "You", true);
    this.onEvent?.({ type: "placed", slot: this.slot });
    this.notify();
    return { ok: true, order };
  }

  claim(orderId: string): boolean {
    const o = this.userOrders.find((x) => x.id === orderId && x.status === "filled");
    if (!o) return false;
    o.status = "claimed";
    o.clearedAt = Date.now();
    if (o.side === "buy") this.balanceB += o.amountOut;
    else this.balanceA += o.amountOut;
    this.onEvent?.({ type: "claimed", order: { ...o } });
    this.notify();
    return true;
  }

  claimAll(): number {
    let n = 0;
    for (const o of [...this.userOrders]) {
      if (o.status === "filled" && this.claim(o.id)) n++;
    }
    return n;
  }

  setSlotLen(ms: number) {
    this.slotLenMs = ms;
    this.notify();
  }

  setAutoClaim(v: boolean) {
    this.autoClaim = v;
    this.notify();
  }

  setRunning(v: boolean) {
    this.running = v;
    this.notify();
  }

  reset() {
    this.rng = mulberry32(0x510757);
    this.slot = START_SLOT;
    this.batchAIn = 0n;
    this.batchBIn = 0n;
    this.batchOrders = [];
    this.reserveA = RESERVE_A;
    this.reserveB = RESERVE_B;
    this.externalPrice = PRICE_ANCHOR;
    this.balanceA = START_BAL_A;
    this.balanceB = START_BAL_B;
    this.userOrders = [];
    this.history = [];
    this.lastPrice = PRICE_ANCHOR;
    this.lastClearAt = 0;
    this.wave = null;
    this.elapsed = 0;
    this.progress = 0;
    this.stats = {
      mevPrevented: 0,
      lvrSaved: 0,
      volumeA: 0n,
      matchedA: 0n,
      ordersCleared: 0,
      batchesCleared: 0,
    };
    this.lpFeesA = 0n;
    this.lpFeesB = 0n;
    this.prefill();
    this.onEvent?.({ type: "reset" });
    this.notify();
  }

  /** Seed history with synthetic batches so charts/counters are alive on load. */
  private prefill() {
    for (let i = 0; i < PREFILL_BATCHES; i++) {
      const n = 4 + Math.floor(this.rng() * 7);
      for (let j = 0; j < n; j++) this.spawnBot();
      this.closeBatch();
    }
    this.history.splice(0, this.history.length - 45);
  }
}
