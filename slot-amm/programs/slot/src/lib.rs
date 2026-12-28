//! Slot AMM — a batch-clearing AMM synchronized with Solana's 400ms slot production.
//!
//! Instead of executing swaps sequentially (which creates MEV: sandwich attacks,
//! latency sniping, ordered-flow extraction), Slot accumulates all orders submitted
//! during a slot into a batch and clears the entire batch at a single uniform
//! clearing price P* = (R_a + A_in) / (R_b + B_in) computed in closed form.
//!
//! Key properties:
//!  * Ordering inside a slot is irrelevant — everyone gets the same price.
//!  * Overlapping volume crosses peer-to-peer with zero pool slippage.
//!  * Only the net imbalance is executed against the constant-product reserves.
//!  * Closed-form clearing stays far below the 1.4M CU limit (no loops).

pub mod errors;
pub mod instructions;
pub mod math;
pub mod state;

use anchor_lang::prelude::*;

pub use instructions::*;

declare_id!("p19Q8aBBCZYdB25DXZ8PxoKWmsMPXtvMd9FYMZyrJ6E");

#[program]
pub mod slot {
    use super::*;

    /// Create the pair, its token vaults, the LP mint and the first SlotBatch.
    pub fn initialize_pool(
        ctx: Context<InitializePool>,
        fee_numerator: u64,   // e.g. 20
        fee_denominator: u64, // e.g. 10000  -> 0.20%
    ) -> Result<()> {
        instructions::initialize::handler(ctx, fee_numerator, fee_denominator)
    }

    /// LPs fund the AMM reserves pro-rata and receive LP tokens.
    pub fn deposit_liquidity(
        ctx: Context<DepositLiquidity>,
        amount_a: u64,
        amount_b: u64,
        min_lp_minted: u64,
    ) -> Result<()> {
        instructions::deposit::handler(ctx, amount_a, amount_b, min_lp_minted)
    }

    /// Burn LP tokens and receive pro-rata reserves back.
    pub fn withdraw_liquidity(ctx: Context<WithdrawLiquidity>, lp_burn: u64) -> Result<()> {
        instructions::withdraw::handler(ctx, lp_burn)
    }

    /// Lock `amount_in` of Token A or Token B into the active slot batch.
    /// Direction is validated against the vaults passed in the context.
    pub fn place_order(
        ctx: Context<PlaceOrder>,
        is_buy_b: bool, // true: swap Token A -> Token B
        amount_in: u64,
        min_amount_out: u64, // user-defined slippage limit on the uniform price
    ) -> Result<()> {
        instructions::order::handler(ctx, is_buy_b, amount_in, min_amount_out)
    }

    /// Close the finished slot batch: compute the uniform clearing price in
    /// closed form, net overlapping flow peer-to-peer and push only the net
    /// imbalance through the constant-product reserves.
    pub fn clear_slot_batch(ctx: Context<ClearBatch>) -> Result<()> {
        instructions::clear::handler(ctx)
    }

    /// Settle a cleared order at the uniform clearing price.
    /// If the uniform price violated the user's min_amount_out, the order is
    /// refunded in its input token instead of being filled.
    pub fn claim_tokens(ctx: Context<ClaimTokens>) -> Result<()> {
        instructions::claim::handler(ctx)
    }
}
