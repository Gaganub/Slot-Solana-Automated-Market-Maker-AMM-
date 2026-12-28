#!/usr/bin/env node
/** Manual clear of a specific batch slot — debug + fallback tool. */
import fs from "node:fs";
import path from "node:path";
import {
  Connection, Keypair, PublicKey, SystemProgram, Transaction,
  TransactionMessage, VersionedTransaction, ComputeBudgetProgram,
} from "@solana/web3.js";
import { Program, AnchorProvider, Wallet } from "@coral-xyz/anchor";

const RPC_URL = process.env.RPC_URL ?? "https://api.devnet.solana.com";
const SLOT = Number(process.argv[2]);
if (!SLOT) { console.error("usage: node clear-slot.mjs <slot>"); process.exit(1); }

const kp = Keypair.fromSecretKey(new Uint8Array(JSON.parse(fs.readFileSync("keypairs/payer-devnet.json", "utf8"))));
const connection = new Connection(RPC_URL, "confirmed");
const idl = JSON.parse(fs.readFileSync(path.resolve("target/idl/slot.json"), "utf8"));
const program = new Program(idl, new AnchorProvider(connection, new Wallet(kp), {}));

const POOL = new PublicKey("Yg1Y3Vp8fSN2KEA647q8DxDrpvkYahQD3SU4KthrZbq");
const PID = program.programId;
const buf = Buffer.alloc(8); buf.writeBigUInt64LE(BigInt(SLOT));
const [batch] = PublicKey.findProgramAddressSync([Buffer.from("batch"), POOL.toBuffer(), buf], PID);

const batchAcct = await program.account.slotBatch.fetchNullable(batch, "confirmed");
console.log("batch:", batch.toBase58(), batchAcct ? `cleared=${batchAcct.isCleared} aIn=${batchAcct.totalAIn}` : "null");
if (!batchAcct || batchAcct.isCleared) { console.log("nothing to clear"); process.exit(0); }

const ix = await program.methods.clearSlotBatch()
  .accounts({ crank: kp.publicKey, pool: POOL, batch })
  .instruction();
const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash();
const msg = new TransactionMessage({
  payerKey: kp.publicKey, recentBlockhash: blockhash,
  instructions: [ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 20000 }), ix],
}).compileToV0Message();
const tx = new VersionedTransaction(msg); tx.sign([kp]);
const sig = await connection.sendTransaction(tx, { skipPreflight: true, maxRetries: 2 });
const st = await connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
console.log("clear result:", st.value.err ? JSON.stringify(st.value.err) : "OK", sig);
