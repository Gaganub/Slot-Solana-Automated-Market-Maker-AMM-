#!/usr/bin/env node
/**
 * gen-idl.js — regenerate the Anchor 0.30.1 IDL for the slot program.
 *
 * Discriminator rules (anchor_lang convention):
 *   instruction : sha256("global:" + snake_case_fn_name)[0..8]
 *   account     : sha256("account:" + CamelCaseName)[0..8]
 *   event       : sha256("event:"  + CamelCaseName)[0..8]
 *
 * Account lists MUST match the Rust #[derive(Accounts)] structs field-for-field,
 * in order — the client encodes remaining accounts in IDL order.
 */
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const PROGRAM_ID = "p19Q8aBBCZYdB25DXZ8PxoKWmsMPXtvMd9FYMZyrJ6E";

const disc = (preimage) => Array.from(createHash("sha256").update(preimage).digest().slice(0, 8));

const acc = (name, isMut = false, isSigner = false) => ({
  name,
  // anchor builds vary: 0.30.x reads writable/signer, older reads isMut/isSigner
  isMut,
  isSigner,
  writable: isMut,
  signer: isSigner,
});

const instructions = [
  {
    name: "initializePool",
    discriminator: disc("global:initialize_pool"),
    accounts: [
      acc("payer", true, true),
      acc("authority", false, true),
      acc("pool", true),
      acc("tokenAMint"),
      acc("tokenBMint"),
      acc("tokenAVault", true),
      acc("tokenBVault", true),
      acc("lpMint", true),
      acc("tokenProgram"),
      acc("systemProgram"),
    ],
    args: [
      { name: "feeNumerator", type: "u64" },
      { name: "feeDenominator", type: "u64" },
    ],
  },
  {
    name: "depositLiquidity",
    discriminator: disc("global:deposit_liquidity"),
    accounts: [
      acc("user", true, true),
      acc("pool", true),
      acc("lpMint", true),
      acc("userTokenA", true),
      acc("userTokenB", true),
      acc("userLp", true),
      acc("tokenAVault", true),
      acc("tokenBVault", true),
      acc("tokenProgram"),
    ],
    args: [
      { name: "amountA", type: "u64" },
      { name: "amountB", type: "u64" },
      { name: "minLpMinted", type: "u64" },
    ],
  },
  {
    name: "withdrawLiquidity",
    discriminator: disc("global:withdraw_liquidity"),
    accounts: [
      acc("user", true, true),
      acc("pool", true),
      acc("lpMint", true),
      acc("userLp", true),
      acc("userTokenA", true),
      acc("userTokenB", true),
      acc("tokenAVault", true),
      acc("tokenBVault", true),
      acc("tokenProgram"),
    ],
    args: [{ name: "lpBurn", type: "u64" }],
  },
  {
    name: "placeOrder",
    discriminator: disc("global:place_order"),
    accounts: [
      acc("user", true, true),
      acc("pool", true),
      acc("batch", true),
      acc("order", true),
      acc("userTokenIn", true),
      acc("vaultIn", true),
      acc("tokenProgram"),
      acc("systemProgram"),
    ],
    args: [
      { name: "isBuyB", type: "bool" },
      { name: "amountIn", type: "u64" },
      { name: "minAmountOut", type: "u64" },
    ],
  },
  {
    name: "clearSlotBatch",
    discriminator: disc("global:clear_slot_batch"),
    accounts: [acc("crank", true, true), acc("pool", true), acc("batch", true)],
    args: [],
  },
  {
    name: "claimTokens",
    discriminator: disc("global:claim_tokens"),
    accounts: [
      acc("user", true, true),
      acc("pool"),
      acc("batch"),
      acc("order", true),
      acc("userTokenOut", true),
      acc("vaultOut", true),
      acc("tokenProgram"),
    ],
    args: [],
  },
];

const fields = (arr) => arr.map(([name, type]) => ({ name, type }));

const accounts = [
  {
    name: "Pool",
    discriminator: disc("account:Pool"),
    type: {
      kind: "struct",
      fields: fields([
        ["authority", "pubkey"],
        ["tokenAMint", "pubkey"],
        ["tokenBMint", "pubkey"],
        ["tokenAVault", "pubkey"],
        ["tokenBVault", "pubkey"],
        ["lpMint", "pubkey"],
        ["reserveA", "u64"],
        ["reserveB", "u64"],
        ["currentSlot", "u64"],
        ["feeNumerator", "u64"],
        ["feeDenominator", "u64"],
        ["feesA", "u64"],
        ["feesB", "u64"],
        ["lpSupply", "u64"],
        ["totalBatchesCleared", "u64"],
        ["bump", "u8"],
        ["lpMintBump", "u8"],
        ["vaultABump", "u8"],
        ["vaultBBump", "u8"],
      ]),
    },
  },
  {
    name: "SlotBatch",
    discriminator: disc("account:SlotBatch"),
    type: {
      kind: "struct",
      fields: fields([
        ["pool", "pubkey"],
        ["slotNumber", "u64"],
        ["totalAIn", "u64"],
        ["totalBIn", "u64"],
        ["clearingPriceNumerator", "u128"],
        ["clearingPriceDenominator", "u128"],
        ["isCleared", "bool"],
        ["orderCount", "u32"],
        ["bump", "u8"],
      ]),
    },
  },
  {
    name: "UserOrder",
    discriminator: disc("account:UserOrder"),
    type: {
      kind: "struct",
      fields: fields([
        ["user", "pubkey"],
        ["batch", "pubkey"],
        ["isBuyB", "bool"],
        ["amountIn", "u64"],
        ["minAmountOut", "u64"],
        ["claimed", "bool"],
        ["refunded", "bool"],
        ["bump", "u8"],
      ]),
    },
  },
];

const events = [
  {
    name: "PoolInitialized",
    discriminator: disc("event:PoolInitialized"),
    fields: fields([
      ["pool", "pubkey"],
      ["tokenAMint", "pubkey"],
      ["tokenBMint", "pubkey"],
      ["feeNumerator", "u64"],
      ["feeDenominator", "u64"],
      ["slot", "u64"],
    ]),
  },
  {
    name: "OrderPlaced",
    discriminator: disc("event:OrderPlaced"),
    fields: fields([
      ["pool", "pubkey"],
      ["batch", "pubkey"],
      ["user", "pubkey"],
      ["slot", "u64"],
      ["isBuyB", "bool"],
      ["amountIn", "u64"],
      ["minAmountOut", "u64"],
    ]),
  },
  {
    name: "BatchCleared",
    discriminator: disc("event:BatchCleared"),
    fields: fields([
      ["pool", "pubkey"],
      ["batch", "pubkey"],
      ["slot", "u64"],
      ["priceNumerator", "u128"],
      ["priceDenominator", "u128"],
      ["netAToPool", "u64"],
      ["netBFromPool", "u64"],
      ["side", "u8"],
    ]),
  },
  {
    name: "TokensClaimed",
    discriminator: disc("event:TokensClaimed"),
    fields: fields([
      ["batch", "pubkey"],
      ["user", "pubkey"],
      ["isBuyB", "bool"],
      ["amountIn", "u64"],
      ["amountOut", "u64"],
      ["priceNumerator", "u128"],
      ["priceDenominator", "u128"],
    ]),
  },
  {
    name: "OrderRefunded",
    discriminator: disc("event:OrderRefunded"),
    fields: fields([
      ["batch", "pubkey"],
      ["user", "pubkey"],
      ["amountIn", "u64"],
    ]),
  },
];

const errors = [
  ["BatchStillActive", "Batch is still accumulating — clear_slot_batch may only run after the slot ends"],
  ["BatchAlreadyCleared", "Batch has already been cleared"],
  ["BatchNotCleared", "Batch has not been cleared yet — tokens cannot be claimed"],
  ["AlreadyClaimed", "Order has already been claimed or refunded"],
  ["OrderBatchMismatch", "Order does not belong to the provided batch"],
  ["OrderUserMismatch", "Order does not belong to the signer"],
  ["SlippageExceeded", "The uniform clearing price violated the order's min_amount_out — refunded"],
  ["InvalidFee", "Fee must satisfy 0 < fee_numerator < fee_denominator <= 100000"],
  ["ZeroAmount", "amount_in must be greater than zero"],
  ["Overflow", "Mathematical overflow"],
  ["DivisionByZero", "Division by zero — clearing price denominator is zero"],
  ["InvalidDirection", "Provided input vault does not match the requested trade direction"],
  ["InsufficientLiquidity", "Insufficient pool reserves to absorb the net imbalance"],
  ["InvalidLiquidityAmount", "Liquidity deposit must contain both tokens"],
  ["LiquiditySlippageExceeded", "Slippage tolerance exceeded on liquidity deposit"],
  ["LiquidityError", "LP supply underflow / uninitialized liquidity"],
  ["DustPayout", "Arithmetic floor division produced a zero payout for a non-zero order"],
].map(([name, msg], i) => ({ code: 6000 + i, name, msg }));

// anchor 0.30.1's BorshCoder resolves BOTH account and event layouts from
// idl.types (matched by name) — mirror every struct there as well.
const types = [
  ...accounts.map((a) => ({ name: a.name, type: a.type })),
  ...events.map((e) => ({ name: e.name, type: { kind: "struct", fields: e.fields } })),
];

const idl = {
  version: "0.1.0",
  name: "slot",
  address: PROGRAM_ID,
  instructions,
  accounts,
  events,
  errors,
  types,
  metadata: { address: PROGRAM_ID },
};

const out = process.argv[2] || path.join(__dirname, "..", "slot-amm", "target", "idl", "slot.json");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(idl, null, 2) + "\n");
console.log("IDL written to", out);
console.log("program:", PROGRAM_ID);
for (const i of instructions) console.log("  ix", i.name, i.discriminator.join(","));
