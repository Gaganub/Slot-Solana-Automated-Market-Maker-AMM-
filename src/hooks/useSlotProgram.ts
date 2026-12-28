/**
 * useSlotProgram — the single integration seam between the UI and the
 * Slot AMM Solana program.
 *
 * The dashboard ships in SIMULATION mode: the SlotEngine replays the exact
 * on-chain lifecycle locally (same BigInt math as programs/slot). To go
 * live, replace the body of each action with the corresponding Anchor call —
 * every method is annotated with its on-chain counterpart and account list.
 * Nothing else in the UI needs to change.
 */
"use client";

import { useEffect, useMemo } from "react";
import { useSlotStore, getEngine } from "@/lib/slot/store";
import { clearingPrice, uniformPayout, applyClaimFee, priceToNumber } from "@/lib/slot/math";
import type { OrderSide } from "@/lib/slot/types";
import { TOKEN_A, TOKEN_B } from "@/lib/slot/types";

/** Starts the engine's requestAnimationFrame loop once on mount. */
export function useSlotLoop() {
  useEffect(() => {
    const engine = getEngine();
    let raf = 0;
    const tick = (now: number) => {
      engine.tick(now);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    const onVis = () => engine.setRunning(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);
}

export interface Quote {
  price: number; // indicative P* (A per B)
  outRaw: bigint; // estimated output after fee
  minOutRaw: bigint; // min_amount_out after slippage tolerance
}

export function useSlotProgram() {
  const snap = useSlotStore((s) => s.snap);
  const speedMs = useSlotStore((s) => s.speedMs);
  const autoClaim = useSlotStore((s) => s.autoClaim);
  const drawerOpen = useSlotStore((s) => s.drawerOpen);
  const store = useSlotStore;

  const actions = useMemo(
    () => ({
      /**
       * On-chain: program.methods.placeOrder(isBuyB, amountIn, minAmountOut)
       *   accounts: { user, pool, batch, order, userTokenIn, vaultIn, ... }
       */
      placeOrder: (side: OrderSide, amountRaw: bigint, slippageBps: number) =>
        store.getState().placeOrder(side, amountRaw, slippageBps),

      /** On-chain: program.methods.claimTokens() with vault/token accounts. */
      claim: (orderId: string) => store.getState().claim(orderId),

      /** Batch-claim every filled order (1-click settlement). */
      claimAll: () => store.getState().claimAll(),

      /** Demo faucet — top up the simulated wallet. */
      faucet: () => store.getState().faucet(),

      setSpeed: (ms: number) => store.getState().setSpeed(ms),
      setAutoClaim: (v: boolean) => store.getState().setAutoClaim(v),
      setDrawerOpen: (v: boolean) => store.getState().setDrawerOpen(v),
      reset: () => store.getState().reset(),
    }),
    [store],
  );

  /**
   * Indicative quote for a prospective order, computed exactly like the
   * program will: live batch aggregates fold into the clearing price.
   * Recomputed per render — cheap BigInt math, no memoization needed.
   */
  const quote = (side: OrderSide, amountRaw: bigint, slippageBps: number): Quote | null => {
    if (amountRaw <= 0n) return null;
    const engine = getEngine();
    const p = engine.indicativePrice(side === "buy" ? amountRaw : 0n, side === "sell" ? amountRaw : 0n);
    const gross = uniformPayout(side === "buy", amountRaw, p);
    const out = applyClaimFee(gross);
    const price = priceToNumber(p);
    return {
      price,
      outRaw: out,
      minOutRaw: (out * BigInt(10_000 - slippageBps)) / 10_000n,
    };
  };

  return {
    mode: "simulation" as const, // swap to "on-chain" once deployed
    snap,
    speedMs,
    autoClaim,
    drawerOpen,
    actions,
    quote,
    tokens: { a: TOKEN_A, b: TOKEN_B },
    helpers: { clearingPrice },
  };
}
