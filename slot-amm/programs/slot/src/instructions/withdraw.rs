//! `withdraw_liquidity` — burn LP tokens for pro-rata reserves.
//! (Addition to the base spec: without it deposited LP funds would be locked forever.)

use anchor_lang::prelude::*;
use anchor_spl::token::{self, Burn, Mint, Token, TokenAccount, Transfer};

use crate::state::Pool;

#[derive(Accounts)]
pub struct WithdrawLiquidity<'info> {
    #[account(mut)]
    pub user: Signer<'info>,

    #[account(
        mut,
        seeds = [b"pool", pool.token_a_mint.as_ref(), pool.token_b_mint.as_ref()],
        bump = pool.bump,
        has_one = token_a_vault,
        has_one = token_b_vault,
        has_one = lp_mint,
    )]
    pub pool: Box<Account<'info, Pool>>,

    #[account(mut)]
    pub lp_mint: Box<Account<'info, Mint>>,

    #[account(
        mut,
        constraint = user_lp.mint == pool.lp_mint
    )]
    pub user_lp: Box<Account<'info, TokenAccount>>,

    #[account(mut)]
    pub user_token_a: Box<Account<'info, TokenAccount>>,
    #[account(mut)]
    pub user_token_b: Box<Account<'info, TokenAccount>>,

    #[account(mut)]
    pub token_a_vault: Box<Account<'info, TokenAccount>>,
    #[account(mut)]
    pub token_b_vault: Box<Account<'info, TokenAccount>>,

    pub token_program: Program<'info, Token>,
}

pub fn handler(ctx: Context<WithdrawLiquidity>, lp_burn: u64) -> Result<()> {
    require!(lp_burn > 0, crate::errors::SlotError::ZeroAmount);
    let pool = &mut ctx.accounts.pool;
    require!(pool.lp_supply >= lp_burn, crate::errors::SlotError::LiquidityError);

    let out_a = (pool.reserve_a as u128)
        .checked_mul(lp_burn as u128)
        .and_then(|v| v.checked_div(pool.lp_supply as u128))
        .ok_or_else(|| error!(crate::errors::SlotError::Overflow))? as u64;
    let out_b = (pool.reserve_b as u128)
        .checked_mul(lp_burn as u128)
        .and_then(|v| v.checked_div(pool.lp_supply as u128))
        .ok_or_else(|| error!(crate::errors::SlotError::Overflow))? as u64;

    let pool_seeds = [b"pool".as_ref(), pool.token_a_mint.as_ref(), pool.token_b_mint.as_ref(), &[pool.bump]];
    let signer = [&pool_seeds[..]];

    let cpi_accounts = Burn {
        mint: ctx.accounts.lp_mint.to_account_info(),
        from: ctx.accounts.user_lp.to_account_info(),
        authority: ctx.accounts.user.to_account_info(),
    };
    token::burn(CpiContext::new(ctx.accounts.token_program.to_account_info(), cpi_accounts), lp_burn)?;

    let cpi_accounts = Transfer {
        from: ctx.accounts.token_a_vault.to_account_info(),
        to: ctx.accounts.user_token_a.to_account_info(),
        authority: pool.to_account_info(),
    };
    token::transfer(
        CpiContext::new_with_signer(ctx.accounts.token_program.to_account_info(), cpi_accounts, &signer),
        out_a,
    )?;

    let cpi_accounts = Transfer {
        from: ctx.accounts.token_b_vault.to_account_info(),
        to: ctx.accounts.user_token_b.to_account_info(),
        authority: pool.to_account_info(),
    };
    token::transfer(
        CpiContext::new_with_signer(ctx.accounts.token_program.to_account_info(), cpi_accounts, &signer),
        out_b,
    )?;

    pool.reserve_a = pool.reserve_a.saturating_sub(out_a);
    pool.reserve_b = pool.reserve_b.saturating_sub(out_b);
    pool.lp_supply = pool.lp_supply.saturating_sub(lp_burn);

    emit!(LiquidityWithdrawn { pool: pool.key(), user: ctx.accounts.user.key(), amount_a: out_a, amount_b: out_b });
    Ok(())
}

#[event]
pub struct LiquidityWithdrawn {
    pub pool: Pubkey,
    pub user: Pubkey,
    pub amount_a: u64,
    pub amount_b: u64,
}
