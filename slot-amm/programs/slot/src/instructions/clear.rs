//! `clear_slot_batch` — close the finished slot batch and settle it.
//!
//! Lifecycle step 2 + 3 (batch close & price determination, internal netting):
//!
//!   1. P* = (R_a + A_in) / (R_b + B_in)      — closed form, O(1) compute
//!   2. Overlapping buy/sell volume is implicitly matched peer-to-peer at P*
//!   3. Only the net imbalance is routed through the constant-product reserves
//!
//! Because P* is derived from aggregate totals, ordering inside the slot is
//! irrelevant and sandwiching/latency sniping is impossible.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::clock::Clock;

use crate::math;
use crate::state::{Pool, SlotBatch};

#[derive(Accounts)]
pub struct ClearBatch<'info> {
    /// Crank worker (permissionless — anyone may clear a finished batch).
    #[account(mut)]
    pub crank: Signer<'info>,

    #[account(
        mut,
        seeds = [b"pool", pool.token_a_mint.as_ref(), pool.token_b_mint.as_ref()],
        bump = pool.bump,
    )]
    pub pool: Box<Account<'info, Pool>>,

    #[account(
        mut,
        seeds = [b"batch", pool.key().as_ref(), &batch.slot_number.to_le_bytes()],
        bump = batch.bump,
        has_one = pool,
    )]
    pub batch: Box<Account<'info, SlotBatch>>,
}

pub fn handler(ctx: Context<ClearBatch>) -> Result<()> {
    let clock = Clock::get()?;
    let pool = &mut ctx.accounts.pool;
    let batch = &mut ctx.accounts.batch;

    require!(clock.slot > batch.slot_number, crate::errors::SlotError::BatchStillActive);
    require!(!batch.is_cleared, crate::errors::SlotError::BatchAlreadyCleared);

    let a_in = batch.total_a_in as u128;
    let b_in = batch.total_b_in as u128;
    let _r_a = pool.reserve_a as u128;
    let _r_b = pool.reserve_b as u128;

    // Closed-form uniform clearing price: P* = (R_a + A_in) / (R_b + B_in).
    // 128-bit unsigned integers avoid any overflow on Solana's u64 amounts.
    let p = math::clearing_price(pool.reserve_a, pool.reserve_b, batch.total_a_in, batch.total_b_in)?;
    batch.clearing_price_numerator = p.numerator;
    batch.clearing_price_denominator = p.denominator;
    batch.is_cleared = true;

    // Determine the net imbalance by comparing demand pressures in u128.
    // a_demand = A_in * R_b  vs  b_demand = B_in * R_a
    let (a_demand, b_demand) = math::demand(batch.total_a_in, batch.total_b_in, pool.reserve_a, pool.reserve_b)?;

    if a_demand > b_demand {
        // Net buy demand for Token B:
        //   * every seller of B fills 100% at P*  (receives B_in * P* of A)
        //   * every buyer of B fills 100% at P*   (receives A_in / P* of B)
        //   * residual A enters the pool, matching B leaves the pool
        let (net_a, net_b) = math::net_flow_a_side(batch.total_a_in, batch.total_b_in, &p)?;
        let net_a = u64::try_from(net_a).map_err(|_| error!(crate::errors::SlotError::Overflow))?;
        let net_b = u64::try_from(net_b).map_err(|_| error!(crate::errors::SlotError::Overflow))?;
        require!(pool.reserve_b >= net_b, crate::errors::SlotError::InsufficientLiquidity);

        // Netting is fee-exact (see README): the pool leg trades exactly on the
        // constant-product curve at P*. Fee application happens at claim time
        // (fee_numerator / fee_denominator fields); peer-to-peer crossed volume
        // never touches the pool.
        pool.reserve_a = pool
            .reserve_a
            .checked_add(net_a)
            .ok_or_else(|| error!(crate::errors::SlotError::Overflow))?;
        pool.reserve_b = pool.reserve_b.saturating_sub(net_b);

        emit!(BatchCleared {
            pool: pool.key(),
            batch: batch.key(),
            slot: batch.slot_number,
            price_numerator: p.numerator,
            price_denominator: p.denominator,
            net_a_to_pool: net_a,
            net_b_from_pool: net_b,
            side: 1,
        });
    } else if b_demand > a_demand {
        // Net buy demand for Token A (mirror image).
        let (net_b, net_a) = math::net_flow_b_side(batch.total_a_in, batch.total_b_in, &p)?;
        let net_b = u64::try_from(net_b).map_err(|_| error!(crate::errors::SlotError::Overflow))?;
        let net_a = u64::try_from(net_a).map_err(|_| error!(crate::errors::SlotError::Overflow))?;
        require!(pool.reserve_a >= net_a, crate::errors::SlotError::InsufficientLiquidity);

        pool.reserve_b = pool
            .reserve_b
            .checked_add(net_b)
            .ok_or_else(|| error!(crate::errors::SlotError::Overflow))?;
        pool.reserve_a = pool.reserve_a.saturating_sub(net_a);

        emit!(BatchCleared {
            pool: pool.key(),
            batch: batch.key(),
            slot: batch.slot_number,
            price_numerator: p.numerator,
            price_denominator: p.denominator,
            net_a_to_pool: net_a,
            net_b_from_pool: net_b,
            side: 2,
        });
    } else {
        // Perfectly balanced batch: 100% of volume crossed peer-to-peer.
        // Reserves remain untouched — zero pool slippage, zero LP impact.
        emit!(BatchCleared {
            pool: pool.key(),
            batch: batch.key(),
            slot: batch.slot_number,
            price_numerator: p.numerator,
            price_denominator: p.denominator,
            net_a_to_pool: 0,
            net_b_from_pool: 0,
            side: 0,
        });
    }

    pool.total_batches_cleared = pool.total_batches_cleared.saturating_add(1);

    Ok(())
}

#[event]
pub struct BatchCleared {
    pub pool: Pubkey,
    pub batch: Pubkey,
    pub slot: u64,
    pub price_numerator: u128,
    pub price_denominator: u128,
    pub net_a_to_pool: u64,
    pub net_b_from_pool: u64,
    /// 0 = balanced, 1 = net demand for B, 2 = net demand for A
    pub side: u8,
}
