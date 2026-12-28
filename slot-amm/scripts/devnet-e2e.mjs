#!/usr/bin/env node
/**
 * devnet-e2e.mjs — end-to-end proof against the LIVE devnet deployment.
 *
 *   1. place_order  (buy B with 500 A) — slot-targeted retry loop
 *   2. wait for the CRANK to clear the batch (no manual clear!)
 *   3. claim_tokens — settle at the uniform price P*
 *   4. print balances, P*, and explorer links
 *
 * Usage:  node scripts/devnet-e2e.mjs
 * Env:    RPC_URL, PAYER_KEYPAIR, TRADER_KEYPAIR (optional — defaults to payer)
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
  getAssociatedTokenAddress,
  ACCOUNT_SIZE,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { Program, AnchorProvider, Wallet, BN } from "@coral-xyz/anchor";

const RPC_URL = process.env.RPC_URL ?? "https://api.devnet.solana.com";
const KP_PATH = path.resolve(process.env.PAYER_KEYPAIR ?? "keypairs/payer-devnet.json");
const PROGRAM_ID = new PublicKey("p19Q8aBBCZYdB25DXZ8PxoKWmsMPXtvMd9FYMZyrJ6E");

const trader = Keypair.fromSecretKey(new Uint8Array(JSON.parse(fs.readFileSync(KP_PATH, "utf8"))));
const connection = new Connection(RPC_URL, "confirmed");
const idl = JSON.parse(fs.readFileSync(path.resolve("target/idl/slot.json"), "utf8"));
const provider = new AnchorProvider(connection, new Wallet(trader), {});
const program = new Program(idl, provider);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const POOL = new PublicKey("Yg1Y3Vp8fSN2KEA647q8DxDrpvkYahQD3SU4KthrZbq");
const batchPda = (slot) =>
  PublicKey.findProgramAddressSync(
    [Buffer.from("batch"), POOL.toBuffer(), (() => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(slot)); return b; })()],
    PROGRAM_ID
  )[0];
const orderPda = (batch) =>
  PublicKey.findProgramAddressSync([Buffer.from("order"), batch.toBuffer(), trader.publicKey.toBuffer()], PROGRAM_ID)[0];

const fmt = (raw, dp) => (Number(raw) / 10 ** dp).toLocaleString("en-US", { maximumFractionDigits: 6 });

// ── 0. snapshot ─────────────────────────────────────────────────────────────
let pool = await program.account.pool.fetch(POOL);
const mintA = pool.tokenAMint, mintB = pool.tokenBMint;
const vaultA = pool.tokenAVault, vaultB = pool.tokenBVault;
console.log(`pool  ${POOL.toBase58()}`);
console.log(`mints A=${mintA.toBase58()}  B=${mintB.toBase58()}`);
console.log(`reserves before: A=${fmt(pool.reserveA, 6)}  B=${fmt(pool.reserveB, 9)}`);

const ataA = await getAssociatedTokenAddress(mintA, trader.publicKey);
const ataB = await getAssociatedTokenAddress(mintB, trader.publicKey);

// Self-sufficient trader: create ATAs if missing and top up test balances
// (the trader keypair holds the mint authority for both devnet test mints).
import {
  createAssociatedTokenAccountInstruction,
  createMintToInstruction,
} from "@solana/spl-token";
for (const [mint, ata, topUp] of [
  [mintA, ataA, 100_000_000_000n], // 100,000 A
  [mintB, ataB, 1_000_000_000_000n], // 1,000 B
]) {
  if (!(await connection.getAccountInfo(ata))) {
    const lamports = await connection.getMinimumBalanceForRentExemption(ACCOUNT_SIZE);
    const tx = new Transaction({ feePayer: trader.publicKey }).add(
      createAssociatedTokenAccountInstruction(trader.publicKey, ata, trader.publicKey, mint)
    );
    await connection.confirmTransaction(
      await connection.sendTransaction(tx, [trader], { skipPreflight: false }),
      "confirmed"
    );
  }
  const bal = BigInt((await connection.getTokenAccountBalance(ata)).value.amount);
  if (bal < topUp) {
    const tx = new Transaction({ feePayer: trader.publicKey }).add(
      createMintToInstruction(mint, ata, trader.publicKey, topUp - bal)
    );
    await connection.confirmTransaction(
      await connection.sendTransaction(tx, [trader], { skipPreflight: false }),
      "confirmed"
    );
  }
}

const balA0 = (await connection.getTokenAccountBalance(ataA)).value.amount;
const balB0 = (await connection.getTokenAccountBalance(ataB)).value.amount;
console.log(`trader ${trader.publicKey.toBase58()}  before: A=${fmt(balA0, 6)}  B=${fmt(balB0, 9)}`);

// ── 1. place_order — slot-targeted retry loop ──────────────────────────────
const AMOUNT_IN = 500_000_000n; // 500 A (6dp)
const isBuyB = true;
let placed = [];
let batchKeys = [];
const t0 = Date.now();

// CLAIM_SLOT mode: skip order placement — settle an existing cleared batch.
if (process.env.CLAIM_SLOT) {
  const bKey = batchPda(Number(process.env.CLAIM_SLOT));
  placed.push("claim-only");
  batchKeys.push(bKey);
}
// The RPC node's processed-slot view lags the leader's execution clock by a
// variable 1-3 slots. A single guess never wins — fire a SPREAD of identical
// orders, one per candidate slot (+1..+4). Exactly the tx whose batch PDA
// matches the slot it executes in succeeds; the rest fail on seeds with zero
// state impact (a few hundred lamports of fees).
for (let flight = 1; flight <= 8 && placed.length === 0; flight++) {
  try {
    const p = await connection.getSlot("processed");
    const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
    const candidates = [p + 1, p + 2, p + 3, p + 4];
    const txs = [];
    for (const target of candidates) {
      const bKey = batchPda(target);
      const ix = await program.methods
        .placeOrder(isBuyB, new BN(AMOUNT_IN.toString()), new BN(0))
        .accounts({
          user: trader.publicKey,
          pool: POOL,
          batch: bKey,
          order: orderPda(bKey),
          userTokenIn: ataA,
          vaultIn: vaultA,
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .instruction();
      txs.push({
        target,
        batchKey: bKey,
        tx: new Transaction({ blockhash, lastValidBlockHeight, feePayer: trader.publicKey }).add(ix),
      });
    }
    const sigs = await Promise.all(
      txs.map((t) => connection.sendTransaction(t.tx, [trader], { skipPreflight: true, maxRetries: 0 }))
    );
    await sleep(2_500); // let the slots roll — winners execute, losers 2006
    const statuses = await connection.getSignatureStatuses(sigs, { searchTransactionHistory: false });
    for (let i = 0; i < sigs.length; i++) {
      const st = statuses.value[i];
      if (st && !st.err) {
        placed.push(sigs[i]);
        batchKeys.push(txs[i].batchKey);
        console.log(`placed order in slot ${txs[i].target} (flight ${flight})  tx=${sigs[i]}`);
        console.log(`  https://explorer.solana.com/tx/${sigs[i]}?cluster=devnet`);
      }
    }
  } catch (e) {
    const m = String(e?.message ?? e);
    if (!m.includes("429")) console.log(`  flight ${flight}: ${m.slice(0, 100)}`);
    await sleep(500);
  }
}
if (placed.length === 0) { console.error("FAILED to place any order in 8 flights"); process.exit(1); }
const batchKey = batchKeys[0];

// ── 2. wait for the crank to clear ──────────────────────────────────────────
console.log("waiting for the crank to clear this batch…");
let batch = null;
const clearDeadline = Date.now() + 90_000;
while (Date.now() < clearDeadline) {
  await sleep(1_500);
  batch = await program.account.slotBatch.fetchNullable(batchKey);
  if (batch?.isCleared) break;
}
if (!batch?.isCleared) { console.error("crank did not clear the batch in 90s"); process.exit(1); }
const pNum = BigInt(batch.clearingPriceNumerator.toString());
const pDen = BigInt(batch.clearingPriceDenominator.toString());
console.log(`crank cleared batch #${batch.slotNumber}  orders=${batch.orderCount}`);
console.log(`P* = ${pNum.toString()} / ${pDen.toString()} = ${fmt((pNum * 10n ** 12n) / pDen, 6)} A per B`);

// ── 3. claim ────────────────────────────────────────────────────────────────
const expectedOut = (AMOUNT_IN * pDen) / pNum; // floor
const claimSig = await sendAndConfirmTransaction(
  connection,
  new Transaction().add(
    await program.methods
      .claimTokens()
      .accounts({
        user: trader.publicKey,
        pool: POOL,
        batch: batchKey,
        order: orderPda(batchKey),
        userTokenOut: ataB,
        vaultOut: vaultB,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .instruction()
  ),
  [trader],
  { skipPreflight: false }
);
console.log(`claimed  tx=${claimSig}`);
console.log(`  https://explorer.solana.com/tx/${claimSig}?cluster=devnet`);

// ── 4. verify ───────────────────────────────────────────────────────────────
const balA1 = (await connection.getTokenAccountBalance(ataA)).value.amount;
const balB1 = (await connection.getTokenAccountBalance(ataB)).value.amount;
pool = await program.account.pool.fetch(POOL);
console.log("");
console.log("──────────────── E2E RESULT ────────────────");
console.log(`A spent : ${fmt(BigInt(balA0) - BigInt(balA1), 6)}`);
console.log(`B gained: ${fmt(BigInt(balB1) - BigInt(balB0), 9)}  (expected ≥ ${fmt(expectedOut, 9)})`);
console.log(`reserves after : A=${fmt(pool.reserveA, 6)}  B=${fmt(pool.reserveB, 9)}`);
const ok = BigInt(balB1) - BigInt(balB0) === expectedOut && BigInt(balA0) - BigInt(balA1) === AMOUNT_IN;
console.log(ok ? "✓ EXACT uniform-price settlement verified on devnet" : "✗ payout mismatch — investigate");
console.log(`elapsed: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
process.exit(ok ? 0 : 1);
