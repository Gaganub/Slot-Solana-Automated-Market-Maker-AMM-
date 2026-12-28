//! `place_order` — lock funds into the active slot batch.
//!
//! Lifecycle step 1 (intra-slot accumulation): funds move into the program
//! vault immediately, the aggregate batch totals are incremented and a
//! per-user-per-batch order PDA is created.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::clock::Clock;
use anchor_spl::token::{Token, TokenAccount, Transfer};

use crate::state::{Pool, SlotBatch, UserOrder};

#[derive(Accounts)]
#[instruction(is_buy_b: bool, amount_in: u64)]
pub struct PlaceOrder<'info> {
    #[account(mut)]
    pub user: Signer<'info>,

    #[account(
        mut,
        seeds = [b"pool", pool.token_a_mint.as_ref(), pool.token_b_mint.as_ref()],
        bump = pool.bump,
    )]
    pub pool: Box<Account<'info, Pool>>,

    /// The batch for THIS slot — created on first order of the slot.
    #[account(
        init_if_needed,
        payer = user,
        space = 8 + SlotBatch::INIT_SPACE,
        seeds = [b"batch", pool.key().as_ref(), &Clock::get()?.slot.to_le_bytes()],
        bump
    )]
    pub batch: Box<Account<'info, SlotBatch>>,

    /// One order per user per batch.
    #[account(
        init_if_needed,
        payer = user,
        space = 8 + UserOrder::INIT_SPACE,
        seeds = [b"order", batch.key().as_ref(), user.key().as_ref()],
        bump
    )]
    pub order: Box<Account<'info, UserOrder>>,

    /// User's input token account (A if buying B, B if selling B).
    #[account(mut)]
    pub user_token_in: Box<Account<'info, TokenAccount>>,

    /// The pool vault that receives the input.
    #[account(
        mut,
        constraint = vault_in.key() == pool.token_a_vault || vault_in.key() == pool.token_b_vault
            @ crate::errors::SlotError::InvalidDirection
    )]
    pub vault_in: Box<Account<'info, TokenAccount>>,

    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub fn handler(ctx: Context<PlaceOrder>, is_buy_b: bool, amount_in: u64, min_amount_out: u64) -> Result<()> {
    require!(amount_in > 0, crate::errors::SlotError::ZeroAmount);
    let clock = Clock::get()?;

    let pool = &mut ctx.accounts.pool;
    let batch = &mut ctx.accounts.batch;

    // Direction must match the vaults passed in: buying B means paying A.
    let expected_vault = if is_buy_b { pool.token_a_vault } else { pool.token_b_vault };
    require!(expected_vault == ctx.accounts.vault_in.key(), crate::errors::SlotError::InvalidDirection);
    let expected_mint = if is_buy_b { pool.token_a_mint } else { pool.token_b_mint };
    require!(ctx.accounts.user_token_in.mint == expected_mint, crate::errors::SlotError::InvalidDirection);

    // If this batch PDA was just created for this slot, initialize it FIRST
    // (a fresh batch reads slot_number = 0).
    if batch.pool == Pubkey::default() {
        batch.pool = pool.key();
        batch.slot_number = clock.slot;
        batch.total_a_in = 0;
        batch.total_b_in = 0;
        batch.clearing_price_numerator = 0;
        batch.clearing_price_denominator = 0;
        batch.is_cleared = false;
        batch.order_count = 0;
        batch.bump = ctx.bumps.batch;
    }

    // THEN reject late orders that would land in an already-closed slot —
    // the crank closes batches the moment the network crosses slots.
    if batch.is_cleared || batch.slot_number != clock.slot {
        return Err(crate::errors::SlotError::BatchStillActive.into());
    }
    pool.current_slot = clock.slot;

    // Lock funds in the program vault.
    let cpi_accounts = Transfer {
        from: ctx.accounts.user_token_in.to_account_info(),
        to: ctx.accounts.vault_in.to_account_info(),
        authority: ctx.accounts.user.to_account_info(),
    };
    anchor_spl::token::transfer(
        CpiContext::new(ctx.accounts.token_program.to_account_info(), cpi_accounts),
        amount_in,
    )?;

    // Accumulate into the batch aggregate.
    if is_buy_b {
        batch.total_a_in = batch
            .total_a_in
            .checked_add(amount_in)
            .ok_or_else(|| error!(crate::errors::SlotError::Overflow))?;
    } else {
        batch.total_b_in = batch
            .total_b_in
            .checked_add(amount_in)
            .ok_or_else(|| error!(crate::errors::SlotError::Overflow))?;
    }
    batch.order_count = batch.order_count.saturating_add(1);

    // Create / refresh the user order record.
    let order = &mut ctx.accounts.order;
    order.user = ctx.accounts.user.key();
    order.batch = batch.key();
    order.is_buy_b = is_buy_b;
    order.amount_in = order
        .amount_in
        .checked_add(amount_in)
        .ok_or_else(|| error!(crate::errors::SlotError::Overflow))?;
    order.min_amount_out = min_amount_out;
    order.claimed = false;
    order.refunded = false;
    order.bump = ctx.bumps.order;

    emit!(OrderPlaced {
        pool: pool.key(),
        batch: batch.key(),
        user: ctx.accounts.user.key(),
        slot: clock.slot,
        is_buy_b,
        amount_in,
        min_amount_out,
    });

    Ok(())
}

#[event]
pub struct OrderPlaced {
    pub pool: Pubkey,
    pub batch: Pubkey,
    pub user: Pubkey,
    pub slot: u64,
    pub is_buy_b: bool,
    pub amount_in: u64,
    pub min_amount_out: u64,
}
