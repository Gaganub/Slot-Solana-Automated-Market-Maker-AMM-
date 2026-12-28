/**
 * Zustand store bridging the SlotEngine singleton to React.
 *
 * The engine publishes snapshots on every observable event (order added,
 * batch cleared, action performed). The 60fps slot-progress ring reads the
 * engine directly and bypasses React state (see SlotProgress).
 */
"use client";

import { create } from "zustand";
import { SlotEngine } from "@/lib/slot/engine";
import type { OrderSide, SlotSnapshot } from "@/lib/slot/types";

let engine: SlotEngine | null = null;

/** Lazily create the singleton. Deterministic (seeded) — SSR-safe. */
export function getEngine(): SlotEngine {
  if (!engine) {
    engine = new SlotEngine();
    engine.subscribe(() => {
      useSlotStore.setState({ snap: engine!.getSnapshot() });
    });
  }
  return engine;
}

interface SlotStore {
  snap: SlotSnapshot;
  speedMs: number;
  autoClaim: boolean;
  drawerOpen: boolean;

  setSpeed: (ms: number) => void;
  setAutoClaim: (v: boolean) => void;
  setDrawerOpen: (v: boolean) => void;
  placeOrder: (side: OrderSide, amountRaw: bigint, slippageBps: number) => { ok: boolean; error?: string };
  claim: (orderId: string) => void;
  claimAll: () => void;
  faucet: () => void;
  reset: () => void;
}

export const useSlotStore = create<SlotStore>((set) => ({
  // Engine construction is deterministic (seeded RNG + prefill), so this is
  // identical between SSR and the first client render — no hydration drift.
  snap: getEngine().getSnapshot(),

  speedMs: 400,
  autoClaim: true,
  drawerOpen: false,

  setSpeed: (ms) => {
    getEngine().setSlotLen(ms);
    set({ speedMs: ms });
  },

  setAutoClaim: (v) => {
    getEngine().setAutoClaim(v);
    set({ autoClaim: v });
  },

  setDrawerOpen: (v) => set({ drawerOpen: v }),

  placeOrder: (side, amountRaw, slippageBps) => {
    const res = getEngine().placeOrder(side, amountRaw, slippageBps);
    if (res.ok) set({ snap: getEngine().getSnapshot() });
    return { ok: res.ok, error: res.error };
  },

  claim: (orderId) => {
    getEngine().claim(orderId);
    set({ snap: getEngine().getSnapshot() });
  },

  claimAll: () => {
    getEngine().claimAll();
    set({ snap: getEngine().getSnapshot() });
  },

  faucet: () => {
    getEngine().faucet();
    set({ snap: getEngine().getSnapshot() });
  },

  reset: () => {
    getEngine().reset();
    set({ snap: getEngine().getSnapshot() });
  },
}));
