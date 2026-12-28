//! Closed-form clearing math.
//!
//! Everything here runs on u128 to mirror the spec's overflow-safety strategy.
//! Solana's compute budget is trivially satisfied: the whole clear routine is
//! O(1) — a handful of multiplies and divides, no loops over orders.

use crate::errors::SlotError;
use anchor_lang::prelude::*;

/// Uniform clearing price as an exact rational:
///
///   P* = (R_a + A_in) / (R_b + B_in)
///
/// `P` is the price of Token B expressed in Token A: 1 B = P* A.
/// The price of A in terms of B is the reciprocal.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Price {
    pub numerator: u128,
    pub denominator: u128,
}

impl Price {
    /// Floor value of `x * P*` (convert a Token B amount into Token A).
    pub fn mul_floor(&self, x: u128) -> Result<u128> {
        x.checked_mul(self.numerator)
            .and_then(|v| v.checked_div(self.denominator))
            .ok_or_else(|| error!(SlotError::Overflow))
    }

    /// Floor value of `x / P*` (convert a Token A amount into Token B).
    pub fn div_floor(&self, x: u128) -> Result<u128> {
        x.checked_mul(self.denominator)
            .and_then(|v| v.checked_div(self.numerator))
            .ok_or_else(|| error!(SlotError::Overflow))
    }
}

/// Compute P* from pool reserves and batch aggregates.
///
/// Note the beautiful property (proved in the README): routing the net
/// imbalance `A_net = A_in - B_in * P*` through the constant-product curve
/// at this price returns exactly `A_net / P*` of the other token — i.e. the
/// net flow executes exactly on the curve, so the pool never deviates from
/// constant product and every trader fills at the same uniform price.
pub fn clearing_price(
    reserve_a: u64,
    reserve_b: u64,
    total_a_in: u64,
    total_b_in: u64,
) -> Result<Price> {
    let p_num = reserve_a as u128 + total_a_in as u128;
    let p_den = reserve_b as u128 + total_b_in as u128;
    require!(p_num > 0 && p_den > 0, SlotError::DivisionByZero);
    Ok(Price { numerator: p_num, denominator: p_den })
}

/// Demand comparison in u128 to decide which side is the residual flow:
///   a_demand = A_in * R_b   (demand pressure for Token B)
///   b_demand = B_in * R_a   (demand pressure for Token A)
/// Equal demands => perfectly balanced batch, pool untouched.
pub fn demand(a_in: u64, b_in: u64, r_a: u64, r_b: u64) -> Result<(u128, u128)> {
    let a_demand = (a_in as u128).checked_mul(r_b as u128).ok_or_else(|| error!(SlotError::Overflow))?;
    let b_demand = (b_in as u128).checked_mul(r_a as u128).ok_or_else(|| error!(SlotError::Overflow))?;
    Ok((a_demand, b_demand))
}

/// Net Token A routed to the pool when demand for B exceeds supply:
///   A_net = A_in - floor(B_in * P*)
/// and the matching constant-product payout in Token B:
///   B_net = floor(A_net / P*)
pub fn net_flow_a_side(a_in: u64, b_in: u64, p: &Price) -> Result<(u128, u128)> {
    let a_in = a_in as u128;
    let b_sell_a_out = p.mul_floor(b_in as u128)?; // A paid to sellers of B
    require!(a_in >= b_sell_a_out, SlotError::Overflow);
    let net_a = a_in - b_sell_a_out;
    let net_b = p.div_floor(net_a)?;
    Ok((net_a, net_b))
}

/// Symmetric case: net Token B routed to the pool.
///   B_net = B_in - floor(A_in / P*)
///   A_net = floor(B_net * P*)
pub fn net_flow_b_side(a_in: u64, b_in: u64, p: &Price) -> Result<(u128, u128)> {
    let b_in = b_in as u128;
    let a_buy_b_out = p.div_floor(a_in as u128)?; // B paid to buyers of B
    require!(b_in >= a_buy_b_out, SlotError::Overflow);
    let net_b = b_in - a_buy_b_out;
    let net_a = p.mul_floor(net_b)?;
    Ok((net_a, net_b))
}

/// Apply the LP fee to the pool leg of the net flow.
/// The pool receives `gross_in` and pays `gross_out`; the fee is taken from
/// the pool's payout leg so LPs retain it inside the reserves.
pub fn apply_fee_on_out(gross_out: u64, fee_numerator: u64, fee_denominator: u64) -> Result<(u64, u64)> {
    let fee = (gross_out as u128)
        .checked_mul(fee_numerator as u128)
        .and_then(|v| v.checked_div(fee_denominator as u128))
        .ok_or_else(|| error!(SlotError::Overflow))?;
    let fee = fee as u64;
    Ok((gross_out - fee, fee))
}

/// Constant-product output for a hypothetical sequential execution step.
/// Used by tests and the off-chain simulator to quantify what the batch
/// design saves versus a classic sequentially-executed AMM.
pub fn cp_out(amount_in: u128, reserve_in: u128, reserve_out: u128) -> Result<u128> {
    let num = amount_in.checked_mul(reserve_out).ok_or_else(|| error!(SlotError::Overflow))?;
    let den = reserve_in.checked_add(amount_in).ok_or_else(|| error!(SlotError::Overflow))?;
    require!(den > 0, SlotError::DivisionByZero);
    Ok(num / den)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn balanced_batch_leaves_reserves_untouched() {
        // R_a=1000, R_b=100 => P*=10. A_in=500, B_in=50 => a_demand=b_demand=50_000.
        let p = clearing_price(1000, 100, 500, 50).unwrap();
        assert_eq!(p.numerator, 1500);
        assert_eq!(p.denominator, 150);
        let (a_demand, b_demand) = demand(500, 50, 1000, 100).unwrap();
        assert_eq!(a_demand, b_demand);
        // Sellers of B receive B_in * P* = 500 A; buyers of B receive A_in / P* = 50 B.
        assert_eq!(p.mul_floor(50).unwrap(), 500);
        assert_eq!(p.div_floor(500).unwrap(), 50);
    }

    #[test]
    fn net_flow_is_curve_exact() {
        // R_a = 1_000_000, R_b = 10_000 (P* = 100). A_in = 100_000, B_in = 200.
        let r_a: u64 = 1_000_000;
        let r_b: u64 = 10_000;
        let a_in: u64 = 100_000;
        let b_in: u64 = 200;
        let p = clearing_price(r_a, r_b, a_in, b_in).unwrap();
        let (net_a, net_b) = net_flow_a_side(a_in, b_in, &p).unwrap();
        // Verify constant product is preserved (up to floor dust).
        let k0 = (r_a as u128) * (r_b as u128);
        let k1 = (r_a as u128 + net_a) * (r_b as u128 - net_b);
        let diff = if k0 > k1 { k0 - k1 } else { k1 - k0 };
        assert!(diff * 10_000 < k0, "netting must stay on the curve");
    }
}
