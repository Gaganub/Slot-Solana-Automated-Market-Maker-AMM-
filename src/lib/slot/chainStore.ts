/**
 * chainStore — shared client state for the LIVE devnet wiring.
 *
 * ChainPanel owns the single polling loop (devnet RPC) and publishes
 * snapshots here; Header (SOL balance), SwapCard (real pool quote +
 * real balances) and SlotProgress (devnet slot badge) are read-only
 * subscribers. One poller, many thin consumers — RPC load stays in
 * exactly one place.
 *
 * Guests never touch this store: their components read the simulation
 * engine store instead.
 */
"use client";

import { create } from "zustand";
import type { ChainBatch, PoolState, UserOrderState } from "./chain";

export interface ChainBalances {
  a: bigint; // SlotUSD raw (6dp)
  b: bigint; // SlotSOL raw (9dp)
  sol: bigint; // native lamports
}

interface ChainState {
  /** Devnet tip (getSlot "processed"), refreshed every 1s. */
  slot: number | null;
  /** Pool account snapshot, refreshed every 3s. */
  pool: PoolState | null;
  /** Recent batch window ending at the pool's current slot. */
  batches: ChainBatch[];
  /** The connected wallet's orders within the probe window. */
  orders: UserOrderState[];
  /** Connected wallet's token + native balances. */
  balances: ChainBalances | null;
  /** Bumped by write actions (place / claim / faucet) to trigger an immediate poll. */
  refreshSeq: number;

  setSlot: (n: number) => void;
  setPool: (p: PoolState) => void;
  setBatches: (b: ChainBatch[]) => void;
  setOrders: (o: UserOrderState[]) => void;
  setBalances: (b: ChainBalances) => void;
  requestRefresh: () => void;
}

export const useChainStore = create<ChainState>((set) => ({
  slot: null,
  pool: null,
  batches: [],
  orders: [],
  balances: null,
  refreshSeq: 0,

  setSlot: (slot) => set({ slot }),
  setPool: (pool) => set({ pool }),
  setBatches: (batches) => set({ batches }),
  setOrders: (orders) => set({ orders }),
  setBalances: (balances) => set({ balances }),
  requestRefresh: () => set((s) => ({ refreshSeq: s.refreshSeq + 1 })),
}));
