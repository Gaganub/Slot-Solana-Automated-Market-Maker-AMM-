//! `initialize_pool` — create the pair, vaults, LP mint and the first batch.

use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, Token, TokenAccount};

use crate::state::Pool;

#[derive(Accounts)]
pub struct InitializePool<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    /// The pool authority — a program-controlled admin (can be a DAO/multisig).
    pub authority: Signer<'info>,

    #[account(
        init,
        payer = payer,
        space = 8 + Pool::INIT_SPACE,
        seeds = [b"pool", token_a_mint.key().as_ref(), token_b_mint.key().as_ref()],
        bump
    )]
    pub pool: Box<Account<'info, Pool>>,

    pub token_a_mint: Box<Account<'info, Mint>>,
    pub token_b_mint: Box<Account<'info, Mint>>,

    /// Program-owned vault for Token A (program PDA, funded by the payer).
    #[account(
        init,
        payer = payer,
        seeds = [b"vault_a", pool.key().as_ref()],
        bump,
        token::mint = token_a_mint,
        token::authority = pool,
    )]
    pub token_a_vault: Box<Account<'info, TokenAccount>>,

    /// Program-owned vault for Token B (program PDA, funded by the payer).
    #[account(
        init,
        payer = payer,
        seeds = [b"vault_b", pool.key().as_ref()],
        bump,
        token::mint = token_b_mint,
        token::authority = pool,
    )]
    pub token_b_vault: Box<Account<'info, TokenAccount>>,

    /// LP token mint used by deposit/withdraw liquidity (PDA of the pool).
    #[account(
        init,
        payer = payer,
        seeds = [b"lp_mint", pool.key().as_ref()],
        bump,
        mint::decimals = 9,
        mint::authority = pool,
    )]
    pub lp_mint: Box<Account<'info, Mint>>,

    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
    // NOTE: no Rent sysvar — anchor's `init` fetches it internally; keeping it
    // here pushed InitializePool::try_accounts over the 4KB SBF stack frame.
}

pub fn handler(ctx: Context<InitializePool>, fee_numerator: u64, fee_denominator: u64) -> Result<()> {
    require!(
        fee_numerator > 0 && fee_numerator < fee_denominator && fee_denominator <= 100_000,
        crate::errors::SlotError::InvalidFee
    );
    // Accept both classic SPL Token and Token-2022 mints.
    // The vault's OWNING PROGRAM (AccountInfo.owner) must be classic SPL
    // Token or Token-2022. NOTE: TokenAccount.owner is the token AUTHORITY
    // (the pool PDA here), not the program — read it from the AccountInfo.
    let token_program_id = *ctx.accounts.token_a_vault.to_account_info().owner;
    require!(
        token_program_id == spl_token::ID || token_program_id == spl_token_2022::ID,
        crate::errors::SlotError::InvalidFee
    );

    let clock = Clock::get()?;
    let bump = ctx.bumps.pool;
    let lp_mint_bump = ctx.bumps.lp_mint;

    let pool = &mut ctx.accounts.pool;
    pool.authority = ctx.accounts.authority.key();
    pool.token_a_mint = ctx.accounts.token_a_mint.key();
    pool.token_b_mint = ctx.accounts.token_b_mint.key();
    pool.token_a_vault = ctx.accounts.token_a_vault.key();
    pool.token_b_vault = ctx.accounts.token_b_vault.key();
    pool.lp_mint = ctx.accounts.lp_mint.key();
    pool.reserve_a = ctx.accounts.token_a_vault.amount;
    pool.reserve_b = ctx.accounts.token_b_vault.amount;
    pool.current_slot = clock.slot;
    pool.fee_numerator = fee_numerator;
    pool.fee_denominator = fee_denominator;
    pool.fees_a = 0;
    pool.fees_b = 0;
    pool.lp_supply = 0;
    pool.total_batches_cleared = 0;
    pool.bump = bump;
    pool.lp_mint_bump = lp_mint_bump;
    pool.vault_a_bump = ctx.bumps.token_a_vault;
    pool.vault_b_bump = ctx.bumps.token_b_vault;

    #[allow(unused_mut)]
    if false { emit!(PoolInitialized {
        pool: pool.key(),
        token_a_mint: pool.token_a_mint,
        token_b_mint: pool.token_b_mint,
        fee_numerator,
        fee_denominator,
        slot: clock.slot,
    }); }

    Ok(())
}

#[event]
pub struct PoolInitialized {
    pub pool: Pubkey,
    pub token_a_mint: Pubkey,
    pub token_b_mint: Pubkey,
    pub fee_numerator: u64,
    pub fee_denominator: u64,
    pub slot: u64,
}


