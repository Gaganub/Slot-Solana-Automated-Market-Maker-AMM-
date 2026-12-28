#!/usr/bin/env node
/**
 * init-devnet-pool.mjs — one-shot devnet setup for the Slot AMM demo.
 *
 *  1. Creates two demo mints (unless MINT_A / MINT_B env are provided)
 *     · Mint A "Slot USD"  6dp  (USDC stand-in)
 *     · Mint B "Slot SOL"  9dp  (SOL stand-in)
 *  2. Initializes the pool (fee 20/10000 = 0.20%)
 *  3. Seeds liquidity 2,000,000 A + 13,200 B  →  P ≈ 151.5 A per B
 *  4. Prints everything the frontend + crank need.
 *
 * Usage:
 *   node scripts/init-devnet-pool.mjs
 * Env:
 *   RPC_URL          default https://api.devnet.solana.com
 *   PAYER_KEYPAIR    default keypairs/payer-devnet.json (must hold devnet SOL)
 *   MINT_A / MINT_B  reuse existing mints instead of creating new ones
 */
import fs from "node:fs";
import path from "node:path";
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  createInitializeMint2Instruction,
  createInitializeAccount3Instruction,
  createMintToInstruction,
  TOKEN_PROGRAM_ID,
  MINT_SIZE,
  ACCOUNT_SIZE,
  getAccount,
} from "@solana/spl-token";
import { Program, AnchorProvider, BN } from "@coral-xyz/anchor";

const RPC_URL = process.env.RPC_URL ?? "https://api.devnet.solana.com";
const KP_PATH = path.resolve(process.env.PAYER_KEYPAIR ?? "keypairs/payer-devnet.json");
const IDL_PATH = path.resolve("target/idl/slot.json");

const payer = Keypair.fromSecretKey(new Uint8Array(JSON.parse(fs.readFileSync(KP_PATH, "utf8"))));
const connection = new Connection(RPC_URL, "confirmed");
const idl = JSON.parse(fs.readFileSync(IDL_PATH, "utf8"));
const provider = new AnchorProvider(connection, { publicKey: payer.publicKey }, {});
const program = new Program(idl, provider);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function send(txBuilder, extraSigners = []) {
  for (let i = 0; i < 5; i++) {
    try {
      const built = await txBuilder();
      const ixs = Array.isArray(built) ? built : [built];
      const tx = new Transaction().add(...ixs);
      return await sendAndConfirmTransaction(connection, tx, [payer, ...extraSigners], { skipPreflight: false });
    } catch (e) {
      if (i === 4) throw e;
      console.log(`  retry (${String(e).slice(0, 90)})`);
      await sleep(700);
    }
  }
}
const u6 = (n) => new BN(n * 10 ** 6);
const u9 = (n) => new BN(BigInt(n * 10 ** 9).toString());

const balance = await connection.getBalance(payer.publicKey);
console.log(`payer: ${payer.publicKey.toBase58()}  (${balance / LAMPORTS_PER_SOL} SOL)`);
if (balance < 1 * LAMPORTS_PER_SOL) {
  console.error("!! payer needs at least ~1 SOL on devnet — fund it via https://faucet.solana.com");
  process.exit(1);
}

// ── 1. mints ────────────────────────────────────────────────────────────────
let mintA, mintB;
if (process.env.MINT_A && process.env.MINT_B) {
  mintA = new PublicKey(process.env.MINT_A);
  mintB = new PublicKey(process.env.MINT_B);
  console.log(`reusing mints: A=${mintA.toBase58()} B=${mintB.toBase58()}`);
} else {
  const mk = async (decimals) => {
    const m = Keypair.generate();
    const lamports = await connection.getMinimumBalanceForRentExemption(MINT_SIZE);
    await send(
      () => [
        SystemProgram.createAccount({
          fromPubkey: payer.publicKey,
          newAccountPubkey: m.publicKey,
          space: MINT_SIZE,
          lamports,
          programId: TOKEN_PROGRAM_ID,
        }),
        createInitializeMint2Instruction(m.publicKey, decimals, payer.publicKey, null),
      ],
      [m]
    );
    return m.publicKey;
  };
  mintA = await mk(6);
  mintB = await mk(9);
  console.log(`created mints: A(Slot USD)=${mintA.toBase58()}  B(Slot SOL)=${mintB.toBase58()}`);
}

// ── 2. pool + vaults + LP mint PDAs ────────────────────────────────────────
const [pool] = PublicKey.findProgramAddressSync([Buffer.from("pool"), mintA.toBuffer(), mintB.toBuffer()], program.programId);
const [vaultA] = PublicKey.findProgramAddressSync([Buffer.from("vault_a"), pool.toBuffer()], program.programId);
const [vaultB] = PublicKey.findProgramAddressSync([Buffer.from("vault_b"), pool.toBuffer()], program.programId);
const [lpMint] = PublicKey.findProgramAddressSync([Buffer.from("lp_mint"), pool.toBuffer()], program.programId);

const poolInfo = await connection.getAccountInfo(pool);
if (poolInfo) {
  console.log(`pool already exists: ${pool.toBase58()} — skipping init`);
} else {
  await send(() =>
    program.methods
      .initializePool(new BN(20), new BN(10_000))
      .accounts({
        payer: payer.publicKey,
        authority: payer.publicKey,
        pool,
        tokenAMint: mintA,
        tokenBMint: mintB,
        tokenAVault: vaultA,
        tokenBVault: vaultB,
        lpMint,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .transaction()
  );
  console.log(`pool initialized: ${pool.toBase58()}`);
}

// ── 3. payer token accounts + liquidity ────────────────────────────────────
const mkAta = async (mint, owner, space = ACCOUNT_SIZE) => {
  const acc = Keypair.generate();
  const lamports = await connection.getMinimumBalanceForRentExemption(space);
  await send(
    () => [
      SystemProgram.createAccount({
        fromPubkey: payer.publicKey,
        newAccountPubkey: acc.publicKey,
        space,
        lamports,
        programId: TOKEN_PROGRAM_ID,
      }),
      createInitializeAccount3Instruction(acc.publicKey, mint, owner, TOKEN_PROGRAM_ID),
    ],
    [acc]
  );
  return acc.publicKey;
};

const taA = await mkAta(mintA, payer.publicKey);
const taB = await mkAta(mintB, payer.publicKey);
await send(() => [createMintToInstruction(mintA, taA, payer.publicKey, 10_000_000e6)]);
await send(() => [createMintToInstruction(mintB, taB, payer.publicKey, BigInt(200_000e9))]);

const userLp = await mkAta(lpMint, payer.publicKey);

const AMOUNT_A = 2_000_000e6; // 2,000,000 Slot USD
const AMOUNT_B = 13_200e9;    // 13,200 Slot SOL  → P* ≈ 151.5
await send(() =>
  program.methods
    .depositLiquidity(u6(AMOUNT_A / 1e6), u9(AMOUNT_B / 1e9), new BN(0))
    .accounts({
      user: payer.publicKey,
      pool,
      lpMint,
      userTokenA: taA,
      userTokenB: taB,
      userLp,
      tokenAVault: vaultA,
      tokenBVault: vaultB,
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .transaction()
);
console.log("liquidity seeded: 2,000,000 A + 13,200 B  (P* ≈ 151.5 A per B)");

console.log("\n============================================================");
console.log("  Slot AMM devnet pool ready");
console.log(`  program:   ${program.programId.toBase58()}`);
console.log(`  pool:      ${pool.toBase58()}`);
console.log(`  mint A:    ${mintA.toBase58()}  (6dp, USD-like)`);
console.log(`  mint B:    ${mintB.toBase58()}  (9dp, SOL-like)`);
console.log(`  vaults:    ${vaultA.toBase58()} / ${vaultB.toBase58()}`);
console.log("============================================================");
console.log("\nstart the crank:");
console.log(`  cd crank && PROGRAM_ID=${program.programId.toBase58()} \\`);
console.log(`    POOL_ADDRESS=${pool.toBase58()} RPC_URL=${RPC_URL} \\`);
console.log(`    CRANK_KEYPAIR=${KP_PATH} npm run start`);
