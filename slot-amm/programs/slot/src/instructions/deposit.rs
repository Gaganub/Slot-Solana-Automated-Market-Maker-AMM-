//! `deposit_liquidity` — LPs fund the AMM reserves pro-rata and receive LP tokens.

use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, MintTo, Transfer};

use crate::state::Pool;

#[derive(Accounts)]
pub struct DepositLiquidity<'info> {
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
        constraint = user_token_a.mint == pool.token_a_mint,
        constraint = user_token_b.mint == pool.token_b_mint,
    )]
    pub user_token_a: Box<Account<'info, TokenAccount>>,
    #[account(mut)]
    pub user_token_b: Box<Account<'info, TokenAccount>>,

    #[account(mut)]
    pub user_lp: Box<Account<'info, TokenAccount>>,

    #[account(mut)]
    pub token_a_vault: Box<Account<'info, TokenAccount>>,
    #[account(mut)]
    pub token_b_vault: Box<Account<'info, TokenAccount>>,

    pub token_program: Program<'info, Token>,
}

pub fn handler(ctx: Context<DepositLiquidity>, amount_a: u64, amount_b: u64, min_lp_minted: u64) -> Result<()> {
    require!(amount_a > 0 && amount_b > 0, crate::errors::SlotError::InvalidLiquidityAmount);

    let pool = &mut ctx.accounts.pool;
    let (reserve_a, reserve_b, lp_supply) = (pool.reserve_a, pool.reserve_b, pool.lp_supply);

    // First depositor seeds liquidity 1:1 on the A side (documented convention);
    // afterwards shares are strictly pro-rata on Token A.
    let lp_to_mint: u64 = if lp_supply == 0 || reserve_a == 0 || reserve_b == 0 {
        amount_a
    } else {
        let shares = (amount_a as u128)
            .checked_mul(lp_supply as u128)
            .and_then(|v| v.checked_div(reserve_a as u128))
            .ok_or_else(|| error!(crate::errors::SlotError::Overflow))?;
        // Validate the B leg matches the pool ratio within the pool's granularity.
        let expected_b = (amount_a as u128)
            .checked_mul(reserve_b as u128)
            .and_then(|v| v.checked_div(reserve_a as u128))
            .ok_or_else(|| error!(crate::errors::SlotError::Overflow))?;
        require!(
            (amount_b as u128) >= expected_b.saturating_sub(1)
                && (amount_b as u128) <= expected_b.saturating_add(1),
            crate::errors::SlotError::InvalidLiquidityAmount
        );
        require!(shares > 0, crate::errors::SlotError::LiquidityError);
        shares as u64
    };
    require!(lp_to_mint >= min_lp_minted, crate::errors::SlotError::LiquiditySlippageExceeded);

    let pool_key = pool.key();
    let pool_seeds = [b"pool".as_ref(), pool.token_a_mint.as_ref(), pool.token_b_mint.as_ref(), &[pool.bump]];
    let signer = [&pool_seeds[..]];

    // Pull both tokens into the vaults.
    let cpi_accounts = Transfer {
        from: ctx.accounts.user_token_a.to_account_info(),
        to: ctx.accounts.token_a_vault.to_account_info(),
        authority: ctx.accounts.user.to_account_info(),
    };
    token::transfer(CpiContext::new(ctx.accounts.token_program.to_account_info(), cpi_accounts), amount_a)?;

    let cpi_accounts = Transfer {
        from: ctx.accounts.user_token_b.to_account_info(),
        to: ctx.accounts.token_b_vault.to_account_info(),
        authority: ctx.accounts.user.to_account_info(),
    };
    token::transfer(CpiContext::new(ctx.accounts.token_program.to_account_info(), cpi_accounts), amount_b)?;

    // Mint LP shares to the depositor.
    let cpi_accounts = MintTo {
        mint: ctx.accounts.lp_mint.to_account_info(),
        to: ctx.accounts.user_lp.to_account_info(),
        authority: pool.to_account_info(),
    };
    token::mint_to(
        CpiContext::new_with_signer(ctx.accounts.token_program.to_account_info(), cpi_accounts, &signer),
        lp_to_mint,
    )?;

    pool.reserve_a = reserve_a
        .checked_add(amount_a)
        .ok_or_else(|| error!(crate::errors::SlotError::Overflow))?;
    pool.reserve_b = reserve_b
        .checked_add(amount_b)
        .ok_or_else(|| error!(crate::errors::SlotError::Overflow))?;
    pool.lp_supply = lp_supply
        .checked_add(lp_to_mint)
        .ok_or_else(|| error!(crate::errors::SlotError::Overflow))?;

    emit!(LiquidityDeposited {
        pool: pool_key,
        user: ctx.accounts.user.key(),
        amount_a,
        amount_b,
        lp_minted: lp_to_mint,
    });

    Ok(())
}

#[event]
pub struct LiquidityDeposited {
    pub pool: Pubkey,
    pub user: Pubkey,
    pub amount_a: u64,
    pub amount_b: u64,
    pub lp_minted: u64,
}
