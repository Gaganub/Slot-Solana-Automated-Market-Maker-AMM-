/**
 * Slot AMM — TypeScript port of the on-chain closed-form clearing math.
 *
 * BigInt is used for every product that the Rust program computes in u128,
 * so this module mirrors on-chain behavior bit-for-bit (floor divisions in
 * the same order, saturating subs at the same points).
 *
 * Price convention: P* is the price of Token B expressed in Token A
 * (1 B = P* A). Token A = USDC (6 dp), Token B = SOL (9 dp) in the demo.
 */

export type Price = { num: bigint; den: bigint };

export const FEE_NUM = 20n; // 0.20% — applied to payouts at claim time
export const FEE_DEN = 10_000n;

/**
 * Scale factor to convert the RAW-unit price ratio into a human price.
 * P*_raw = rawA / rawB; human price = rawA/10^decA / (rawB/10^decB)
 *        = P*_raw × 10^(decB − decA) = P*_raw × 10^3 for USDC(6)/SOL(9).
 */
export const RAW_PRICE_SCALE = 1e3;

/** Human-readable price (A per B) from the raw rational P*. */
export function priceToNumber(p: Price): number {
  return (Number(p.num) / Number(p.den)) * RAW_PRICE_SCALE;
}

/** P* = (R_a + A_in) / (R_b + B_in) — exact closed-form uniform clearing price. */
export function clearingPrice(
  reserveA: bigint,
  reserveB: bigint,
  totalAIn: bigint,
  totalBIn: bigint,
): Price {
  const num = reserveA + totalAIn;
  const den = reserveB + totalBIn;
  if (num <= 0n || den <= 0n) return { num: 1n, den: 1n };
  return { num, den };
}

/** Floor of x * P*  (Token B amount -> Token A amount). */
export function priceMul(p: Price, x: bigint): bigint {
  return (x * p.num) / p.den;
}

/** Floor of x / P*  (Token A amount -> Token B amount). */
export function priceDiv(p: Price, x: bigint): bigint {
  return (x * p.den) / p.num;
}

/** Demand pressures (u128 products on-chain): A_in·R_b vs B_in·R_a. */
export function demand(
  aIn: bigint,
  bIn: bigint,
  rA: bigint,
  rB: bigint,
): { aDemand: bigint; bDemand: bigint } {
  return { aDemand: aIn * rB, bDemand: bIn * rA };
}

/**
 * Net flow when demand for Token B wins (A_in·R_b > B_in·R_a):
 *   net_a = A_in − B_in·P*        (residual A absorbed by the pool)
 *   net_b = net_a / P*            (pool pays exactly on the CP curve)
 */
export function netFlowASide(aIn: bigint, bIn: bigint, p: Price): { netA: bigint; netB: bigint } {
  const sellerPayoutA = priceMul(p, bIn); // all sellers of B fill at P*
  const netA = aIn - sellerPayoutA;
  if (netA <= 0n) return { netA: 0n, netB: 0n };
  return { netA, netB: priceDiv(p, netA) };
}

/** Mirror case: net demand for Token A. */
export function netFlowBSide(aIn: bigint, bIn: bigint, p: Price): { netA: bigint; netB: bigint } {
  const buyerCostB = priceDiv(p, aIn); // B that buys of B receive from sellers
  const netB = bIn - buyerCostB;
  if (netB <= 0n) return { netA: 0n, netB: 0n };
  return { netB, netA: priceMul(p, netB) };
}

/** Constant-product output for one sequential execution step (sim counterfactual). */
export function cpOut(amountIn: bigint, reserveIn: bigint, reserveOut: bigint): bigint {
  return (amountIn * reserveOut) / (reserveIn + amountIn);
}

/** Gross uniform payout for an order (before claim-time fee). */
export function uniformPayout(isBuyB: boolean, amountIn: bigint, p: Price): bigint {
  return isBuyB ? priceDiv(p, amountIn) : priceMul(p, amountIn);
}

/** Claim-time fee: out = gross × (1 − fee). Mirrors payout-side fee design. */
export function applyClaimFee(grossOut: bigint, feeNum: bigint = FEE_NUM, feeDen: bigint = FEE_DEN): bigint {
  return (grossOut * (feeDen - feeNum)) / feeDen;
}

/** Volume that crossed peer-to-peer, valued in Token A: min(A_in, B_in·P*). */
export function matchedVolumeA(aIn: bigint, bIn: bigint, p: Price): bigint {
  const bValue = priceMul(p, bIn);
  return aIn < bValue ? aIn : bValue;
}
