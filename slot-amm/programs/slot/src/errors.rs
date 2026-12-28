//! Program errors.

use anchor_lang::prelude::*;

#[error_code]
pub enum SlotError {
    #[msg("Batch is still accumulating — clear_slot_batch may only run after the slot ends")]
    BatchStillActive,
    #[msg("Batch has already been cleared")]
    BatchAlreadyCleared,
    #[msg("Batch has not been cleared yet — tokens cannot be claimed")]
    BatchNotCleared,
    #[msg("Order has already been claimed or refunded")]
    AlreadyClaimed,
    #[msg("Order does not belong to the provided batch")]
    OrderBatchMismatch,
    #[msg("Order does not belong to the signer")]
    OrderUserMismatch,
    #[msg("The uniform clearing price violated the order's min_amount_out — refunded")]
    SlippageExceeded,
    #[msg("Fee must satisfy 0 < fee_numerator < fee_denominator <= 100000")]
    InvalidFee,
    #[msg("amount_in must be greater than zero")]
    ZeroAmount,
    #[msg("Mathematical overflow")]
    Overflow,
    #[msg("Division by zero — clearing price denominator is zero")]
    DivisionByZero,
    #[msg("Provided input vault does not match the requested trade direction")]
    InvalidDirection,
    #[msg("Insufficient pool reserves to absorb the net imbalance")]
    InsufficientLiquidity,
    #[msg("Liquidity deposit must contain both tokens")]
    InvalidLiquidityAmount,
    #[msg("Slippage tolerance exceeded on liquidity deposit")]
    LiquiditySlippageExceeded,
    #[msg("LP supply underflow / uninitialized liquidity")]
    LiquidityError,
    #[msg("Arithmetic floor division produced a zero payout for a non-zero order")]
    DustPayout,
}
