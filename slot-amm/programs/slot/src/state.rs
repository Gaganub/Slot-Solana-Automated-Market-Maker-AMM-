//! On-chain state accounts for the Slot AMM.

use anchor_lang::prelude::*;

/// Global pool state: pair metadata, AMM reserves, fee schedule.
#[account]
#[derive(InitSpace)]
pub struct Pool {
    pub authority: Pubkey,
    pub token_a_mint: Pubkey,
    pub token_b_mint: Pubkey,
    pub token_a_vault: Pubkey,
    pub token_b_vault: Pubkey,
    pub lp_mint: Pubkey,
    pub reserve_a: u64,
    pub reserve_b: u64,
    /// Slot number of the currently accumulating batch.
    pub current_slot: u64,
    /// Batch clearing fee, applied ONLY to the net imbalance routed through
    /// the AMM reserves. Peer-to-peer crossed volume is fee-free.
    pub fee_numerator: u64,   // e.g., 20 for 0.20%
    pub fee_denominator: u64, // 10000
    /// Cumulative fees accrued to LPs, in raw units of each token.
    pub fees_a: u64,
    pub fees_b: u64,
    pub lp_supply: u64,
    pub total_batches_cleared: u64,
    pub bump: u8,
    pub lp_mint_bump: u8,
    pub vault_a_bump: u8,
    pub vault_b_bump: u8,
}

/// One batch per Solana slot. Accumulates aggregate flow for that slot and
/// records the uniform clearing price once cleared.
///
/// PDA seeds: ["batch", pool.key(), slot_number(le bytes)]
#[account]
#[derive(InitSpace)]
pub struct SlotBatch {
    pub pool: Pubkey,
    pub slot_number: u64,
    /// Total Token A deposited by users buying Token B.
    pub total_a_in: u64,
    /// Total Token B deposited by users selling Token B (buying Token A).
    pub total_b_in: u64,
    /// Uniform clearing price P* = numerator / denominator, stored as a
    /// u128 rational to avoid any float or precision loss on-chain.
    pub clearing_price_numerator: u128,
    pub clearing_price_denominator: u128,
    pub is_cleared: bool,
    pub order_count: u32,
    pub bump: u8,
}

/// A single user order inside a batch.
///
/// PDA seeds: ["order", batch.key(), user.key()]
/// => one order per user per batch (users may place one order of each size
/// per slot; submit additional orders in the next slot).
#[account]
#[derive(InitSpace)]
pub struct UserOrder {
    pub user: Pubkey,
    pub batch: Pubkey,
    /// true if swapping A for B (buying B); false if swapping B for A.
    pub is_buy_b: bool,
    pub amount_in: u64,
    /// User-defined slippage limit: minimum output accepted at the uniform
    /// clearing price. If violated, claim refunds the input token.
    pub min_amount_out: u64,
    pub claimed: bool,
    /// True when the uniform price did not satisfy min_amount_out and the
    /// order was refunded instead of filled.
    pub refunded: bool,
    pub bump: u8,
}
