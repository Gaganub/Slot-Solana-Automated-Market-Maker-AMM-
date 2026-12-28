//! `claim_tokens` — settle a cleared order at the uniform clearing price.
//!
//! Lifecycle step 4 (settlement): every order in the same batch receives the
//! exact same price P*. If P* violated the user's min_amount_out the order is
//! refunded in the input token instead of being filled.

use anchor_lang::prelude::*;
use anchor_spl::token::{Token, TokenAccount, Transfer};

use crate::state::{Pool, SlotBatch, UserOrder};

#[derive(Accounts)]
pub struct ClaimTokens<'info> {
    #[account(mut)]
    pub user: Signer<'info>,

    #[account(
        seeds = [b"pool", pool.token_a_mint.as_ref(), pool.token_b_mint.as_ref()],
        bump = pool.bump,
    )]
    pub pool: Box<Account<'info, Pool>>,

    #[account(
        seeds = [b"batch", pool.key().as_ref(), &batch.slot_number.to_le_bytes()],
        bump = batch.bump,
        has_one = pool,
    )]
    pub batch: Box<Account<'info, SlotBatch>>,

    #[account(
        mut,
        seeds = [b"order", batch.key().as_ref(), user.key().as_ref()],
        bump = order.bump,
        has_one = user,
        has_one = batch,
    )]
    pub order: Box<Account<'info, UserOrder>>,

    #[account(mut)]
    pub user_token_out: Box<Account<'info, TokenAccount>>,

    #[account(
        mut,
        constraint = vault_out.key() == pool.token_a_vault || vault_out.key() == pool.token_b_vault
            @ crate::errors::SlotError::InvalidDirection
    )]
    pub vault_out: Box<Account<'info, TokenAccount>>,

    pub token_program: Program<'info, Token>,
}

pub fn handler(ctx: Context<ClaimTokens>) -> Result<()> {
    let pool = &ctx.accounts.pool;
    let batch = &ctx.accounts.batch;
    let order = &mut ctx.accounts.order;

    require!(batch.is_cleared, crate::errors::SlotError::BatchNotCleared);
    require!(!order.claimed, crate::errors::SlotError::AlreadyClaimed);

    let p_num = batch.clearing_price_numerator;
    let p_den = batch.clearing_price_denominator;

    // Exact uniform payout for this order, floored to the token's native unit.
    // Buyers of B paid A and receive amount_in / P*; sellers of B paid B and
    // receive amount_in * P*. Everyone in the batch gets the same price.
    let (expected_out, refund_needed) = if order.is_buy_b {
        let out = (order.amount_in as u128)
            .checked_mul(p_den)
            .and_then(|v| v.checked_div(p_num))
            .ok_or_else(|| error!(crate::errors::SlotError::Overflow))?;
        let out = u64::try_from(out).map_err(|_| error!(crate::errors::SlotError::Overflow))?;
        (out, out < order.min_amount_out)
    } else {
        let out = (order.amount_in as u128)
            .checked_mul(p_num)
            .and_then(|v| v.checked_div(p_den))
            .ok_or_else(|| error!(crate::errors::SlotError::Overflow))?;
        let out = u64::try_from(out).map_err(|_| error!(crate::errors::SlotError::Overflow))?;
        (out, out < order.min_amount_out)
    };

    let pool_seeds = [b"pool".as_ref(), pool.token_a_mint.as_ref(), pool.token_b_mint.as_ref(), &[pool.bump]];
    let signer = [&pool_seeds[..]];

    if refund_needed {
        // Slippage guard hit: refund the original input token. The client
        // passes the INPUT vault / user input token account as `vault_out` /
        // `user_token_out` in this case.
        let cpi_accounts = Transfer {
            from: ctx.accounts.vault_out.to_account_info(),
            to: ctx.accounts.user_token_out.to_account_info(),
            authority: pool.to_account_info(),
        };
        anchor_spl::token::transfer(
            CpiContext::new_with_signer(ctx.accounts.token_program.to_account_info(), cpi_accounts, &signer),
            order.amount_in,
        )?;
        order.claimed = true;
        order.refunded = true;

        emit!(OrderRefunded {
            batch: batch.key(),
            user: ctx.accounts.user.key(),
            amount_in: order.amount_in,
        });
        return Ok(());
    }

    require!(ctx.accounts.vault_out.amount >= expected_out, crate::errors::SlotError::InsufficientLiquidity);

    let cpi_accounts = Transfer {
        from: ctx.accounts.vault_out.to_account_info(),
        to: ctx.accounts.user_token_out.to_account_info(),
        authority: pool.to_account_info(),
    };
    anchor_spl::token::transfer(
        CpiContext::new_with_signer(ctx.accounts.token_program.to_account_info(), cpi_accounts, &signer),
        expected_out,
    )?;

    order.claimed = true;

    emit!(TokensClaimed {
        batch: batch.key(),
        user: ctx.accounts.user.key(),
        is_buy_b: order.is_buy_b,
        amount_in: order.amount_in,
        amount_out: expected_out,
        price_numerator: p_num,
        price_denominator: p_den,
    });

    Ok(())
}

#[event]
pub struct TokensClaimed {
    pub batch: Pubkey,
    pub user: Pubkey,
    pub is_buy_b: bool,
    pub amount_in: u64,
    pub amount_out: u64,
    pub price_numerator: u128,
    pub price_denominator: u128,
}

#[event]
pub struct OrderRefunded {
    pub batch: Pubkey,
    pub user: Pubkey,
    pub amount_in: u64,
}
