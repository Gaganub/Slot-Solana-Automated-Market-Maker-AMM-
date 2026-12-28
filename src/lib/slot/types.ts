/** Shared types for the Slot AMM simulation engine. */

export type OrderSide = "buy" | "sell"; // buy = buying Token B (paying A)

/** An order inside the active (uncleared) batch. */
export interface LiveOrder {
  id: string;
  side: OrderSide;
  amountIn: bigint; // raw units of the input token
  handle: string; // truncated trader handle, e.g. "7xKq…9fD"
  isUser: boolean;
  placedAt: number; // ms within the slot (for animation)
}

export type UserOrderStatus = "accumulating" | "filled" | "refunded" | "claimed";

/** A user order and its lifecycle state. */
export interface UserOrder {
  id: string;
  side: OrderSide;
  amountIn: bigint;
  minAmountOut: bigint;
  batchSlot: number;
  status: UserOrderStatus;
  amountOut: bigint; // 0 until cleared
  execPrice: number; // realized price in A per B (0 until cleared)
  clearedAt: number; // epoch ms
}

/** Result of one cleared slot batch (one point of history). */
export interface BatchResult {
  slot: number;
  price: number; // P* display value (A per B)
  priceNum: bigint;
  priceDen: bigint;
  aIn: bigint;
  bIn: bigint;
  matchedA: bigint; // peer-to-peer crossed volume, A-value
  netA: bigint; // signed net flow to the pool, A-value (+ = A enters pool)
  side: 0 | 1 | 2;
  mevPrevented: number; // A-value
  lvrSaved: number; // A-value
  poolPriceBefore: number;
  poolPriceAfter: number;
  externalPrice: number;
  orders: number;
}

export interface EngineStats {
  mevPrevented: number; // cumulative A-value
  lvrSaved: number; // cumulative A-value
  volumeA: bigint; // cumulative total flow, A-value
  matchedA: bigint; // cumulative crossed volume, A-value
  ordersCleared: number;
  batchesCleared: number;
}

export interface PoolView {
  reserveA: bigint;
  reserveB: bigint;
  feeNum: bigint;
  feeDen: bigint;
  lpFeesA: bigint; // cumulative claim-time fees, raw A
  lpFeesB: bigint; // cumulative claim-time fees, raw B
}

export const TOKEN_A = { symbol: "USDC", decimals: 6, name: "Token A" };
export const TOKEN_B = { symbol: "SOL", decimals: 9, name: "Token B" };

/** Full immutable snapshot published to React on every engine event. */
export interface SlotSnapshot {
  slot: number;
  slotLenMs: number;
  batch: { aIn: bigint; bIn: bigint; orders: LiveOrder[] };
  pool: PoolView;
  poolPrice: number; // current pool price A per B (reserves ratio)
  externalPrice: number;
  lastPrice: number; // P* of the last cleared batch
  userOrders: UserOrder[];
  balanceA: bigint;
  balanceB: bigint;
  stats: EngineStats;
  history: BatchResult[];
  lastClearAt: number; // epoch ms of the last clear (for flash animation)
  running: boolean;
}
