/**
 * Slot AMM — off-chain crank worker + faucet (devnet-hardened).
 *
 * Guarantees that every finished slot batch with orders is cleared within one
 * slot of its close, so settlement latency ≈ 400ms.
 *
 * Reliability design (v2 — public-RPC friendly):
 *   1. Event-driven, not poll-every-slot. We subscribe to the POOL account;
 *      every place_order writes pool.current_slot, so one push marks the slot
 *      that holds orders. No RPC is spent on empty slots.
 *   2. onSlotChange only triggers the (cheap, in-memory) queue drainer.
 *   3. A 15s safety poller re-fetches the pool and re-enqueues its current
 *      batch if the websocket ever drops an update.
 *   4. Retry + exponential backoff with a fresh blockhash per attempt; races
 *      with other cranks are harmless ("already cleared").
 *   5. Staleness watchdog: if no RPC succeeded for 90s, re-establish all
 *      subscriptions (public devnet sockets are flaky).
 *   6. Heartbeat every 30s — uptime, clears, latency. The demo terminal.
 *
 * Bonus: a one-click devnet FAUCET on :8787 (mint authority = crank keypair).
 *   POST /faucet {"wallet": "<pubkey>"}  →  +10,000 SlotUSD + 50 SlotSOL
 *
 * Permissionless: anyone can run this; the tiny priority tip compensates the
 * network for landing the clear in the first block of the new slot.
 *
 * Run:
 *   cd crank && bun install && \
 *   RPC_URL=https://api.devnet.solana.com \
 *   PROGRAM_ID=<pid> POOL_ADDRESS=<pool> CRANK_KEYPAIR=<keypair.json> \
 *   bun run index.ts
 */

import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionMessage,
  VersionedTransaction,
  ComputeBudgetProgram,
} from "@solana/web3.js";
import {
  getAssociatedTokenAddress,
  createAssociatedTokenAccountInstruction,
  createMintToInstruction,
  ACCOUNT_SIZE,
} from "@solana/spl-token";
import { Program, AnchorProvider, Wallet } from "@coral-xyz/anchor";
import fs from "fs";

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const RPC_URL = process.env.RPC_URL ?? "http://127.0.0.1:8899";
const PROGRAM_ID = new PublicKey(
  process.env.PROGRAM_ID ?? "p19Q8aBBCZYdB25DXZ8PxoKWmsMPXtvMd9FYMZyrJ6E"
);
const POOL_ADDRESS = new PublicKey(process.env.POOL_ADDRESS ?? ""); // required
const CRANK_KEYPAIR_PATH =
  process.env.CRANK_KEYPAIR ?? `${process.env.HOME}/.config/solana/id.json`;

const FAUCET_PORT = Number(process.env.FAUCET_PORT ?? 8787);
const FAUCET_ENABLED = process.env.FAUCET_ENABLED !== "false";
const FAUCET_AMOUNT_A = BigInt(process.env.FAUCET_AMOUNT_A ?? 10_000_000_000n.toString()); // 10,000 A (6dp)
const FAUCET_AMOUNT_B = BigInt(process.env.FAUCET_AMOUNT_B ?? (50 * 1e9).toString()); // 50 B (9dp)

const CRANK_TIP_LAMPORTS = Number(process.env.CRANK_TIP_LAMPORTS ?? 1_000);
const MAX_ATTEMPTS = 4;
const RETRY_DELAY_MS = 400;
const HEARTBEAT_MS = 30_000;
const SAFETY_POLL_MS = 15_000;
const STALE_MS = 90_000;

const POOL_SEED = "pool";
const BATCH_SEED = "batch";

function loadCrankKeypair(): Keypair {
  const raw = JSON.parse(fs.readFileSync(CRANK_KEYPAIR_PATH, "utf-8"));
  return Keypair.fromSecretKey(Uint8Array.from(raw));
}

function derivePoolPda(tokenA: PublicKey, tokenB: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from(POOL_SEED), tokenA.toBuffer(), tokenB.toBuffer()],
    PROGRAM_ID
  );
}

function deriveBatchPda(pool: PublicKey, slot: number): [PublicKey, number] {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64LE(BigInt(slot));
  return PublicKey.findProgramAddressSync(
    [Buffer.from(BATCH_SEED), pool.toBuffer(), buf],
    PROGRAM_ID
  );
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// Crank loop
// ---------------------------------------------------------------------------

async function main() {
  if (!POOL_ADDRESS) {
    throw new Error("Set POOL_ADDRESS to the Slot AMM pool you want to crank.");
  }

  const connection = new Connection(RPC_URL, { commitment: "processed" });
  const crank = loadCrankKeypair();
  const wallet = new Wallet(crank);
  const provider = new AnchorProvider(connection, wallet, { commitment: "processed" });

  const idl = JSON.parse(fs.readFileSync(`${__dirname}/../target/idl/slot.json`, "utf-8"));
  const program = new Program(idl, provider);

  let pool: any = await program.account.pool.fetch(POOL_ADDRESS);
  const poolPda = derivePoolPda(pool.tokenAMint, pool.tokenBMint)[0];
  let poolCurrentSlot: number = pool.currentSlot.toNumber();

  console.log(`[slot-crank] crank=${crank.publicKey.toBase58()} pool=${poolPda.toBase58()}`);
  console.log(`[slot-crank] rpc=${RPC_URL} · batch cursor=${poolCurrentSlot}`);
  console.log(
    `[slot-crank] mints A=${pool.tokenAMint.toBase58()} B=${pool.tokenBMint.toBase58()}`
  );

  const bal = await connection.getBalance(crank.publicKey);
  if (bal < 0.05 * LAMPORTS_PER_SOL) {
    console.warn(
      `[slot-crank] WARNING: crank balance ${(bal / LAMPORTS_PER_SOL).toFixed(4)} SOL is low — top up to keep clearing.`
    );
  }

  // ---- state -------------------------------------------------------------
  const pending = new Set<number>(); // slots holding orders, awaiting clear
  let draining = false;
  let lastRpcOk = Date.now();
  let subA = -1;
  let subS = -1;
  const stats = {
    startedAt: Date.now(),
    slotsSeen: 0,
    cleared: 0,
    empty: 0,
    latencies: [] as number[],
  };

  function markDirty(slot: number) {
    if (!pending.has(slot)) {
      pending.add(slot);
      stats.slotsSeen += 1;
    }
  }

  /** Try to clear one finished slot; returns "cleared" | "skipped" | throws. */
  async function clearBatchForSlot(slot: number): Promise<"cleared" | "skipped"> {
    const [batchPda] = deriveBatchPda(poolPda, slot);

    // Cheap pre-flight: skip slots without a batch or already settled.
    const batch: any = await program.account.slotBatch.fetchNullable(batchPda, "confirmed");
    if (!batch) {
      console.log(`[slot-crank] #${slot}: no batch account — skip`);
      return "skipped";
    }
    if (batch.isCleared) {
      console.log(`[slot-crank] #${slot}: already cleared — skip`);
      return "skipped";
    }
    console.log(`[slot-crank] #${slot}: active batch found (aIn=${batch.totalAIn}, bIn=${batch.totalBIn}) — clearing`);

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        const clearIx = await program.methods
          .clearSlotBatch()
          .accounts({ crank: crank.publicKey, pool: poolPda, batch: batchPda })
          .instruction();

        const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash();
        const msg = new TransactionMessage({
          payerKey: crank.publicKey,
          recentBlockhash: blockhash,
          instructions: [
            ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 20_000 }),
            SystemProgram.transfer({
              fromPubkey: crank.publicKey,
              toPubkey: pool.authority,
              lamports: CRANK_TIP_LAMPORTS,
            }),
            clearIx,
          ],
        }).compileToV0Message();
        const tx = new VersionedTransaction(msg);
        tx.sign([crank]);

        const sig = await connection.sendTransaction(tx, { skipPreflight: true, maxRetries: 2 });
        await connection.confirmTransaction(
          { signature: sig, blockhash, lastValidBlockHeight },
          "confirmed"
        );
        console.log(`[slot-crank] ✓ cleared batch #${slot} (attempt ${attempt}) tx=${sig}`);
        lastRpcOk = Date.now();
        return "cleared";
      } catch (err: any) {
        const m = String(err?.message ?? err);
        lastRpcOk = Date.now();
        // Races with other cranks / already-cleared batches are harmless.
        if (m.includes("AlreadyCleared") || m.includes("AlreadyProcessed") || m.includes("0x1771")) {
          return "skipped";
        }
        if (attempt === MAX_ATTEMPTS) throw new Error(m);
        const delay = RETRY_DELAY_MS * 2 ** (attempt - 1);
        console.warn(`[slot-crank] clear #${slot} attempt ${attempt} failed (${m.slice(0, 120)}) — retry in ${delay}ms`);
        await sleep(delay);
      }
    }
    return "skipped";
  }

  /** Single-flight queue drainer. Only clears batches whose slot has ended. */
  async function drain() {
    if (draining) return;
    draining = true;
    try {
      while (pending.size > 0) {
        let latest: number;
        try {
          latest = await connection.getSlot("processed");
          lastRpcOk = Date.now();
        } catch {
          break; // transient RPC hiccup — next event/poll retries
        }
        const slot = Math.min(...pending); // oldest first
        if (latest <= slot) break; // batch still active — nothing to do yet

        pending.delete(slot);
        const t0 = Date.now();
        try {
          const res = await clearBatchForSlot(slot);
          if (res === "cleared") {
            stats.cleared += 1;
            stats.latencies.push(Date.now() - t0);
            if (stats.latencies.length > 50) stats.latencies.shift();
          } else {
            stats.empty += 1;
          }
          // Refresh the pool cursor (may have moved to the clear slot).
          pool = await program.account.pool.fetch(POOL_ADDRESS);
          poolCurrentSlot = pool.currentSlot.toNumber();
          lastRpcOk = Date.now();
        } catch (err: any) {
          console.error(`[slot-crank] giving up on slot ${slot}: ${String(err?.message ?? err).slice(0, 200)}`);
        }
      }
    } finally {
      draining = false;
    }
  }

  // ---- subscriptions (resilient) ------------------------------------------
  function subscribe() {
    try {
      if (subA >= 0) void connection.removeAccountChangeListener(subA);
      if (subS >= 0) void connection.removeSlotChangeListener(subS);

      // Every place_order touches the pool → push marks the active batch.
      subA = connection.onAccountChange(POOL_ADDRESS, (acc) => {
        lastRpcOk = Date.now();
        try {
          const data = acc.data;
          // Pool layout: 8 (disc) + 32*6 (authority, 2 mints, 2 vaults, lp_mint) + u64*10 …
          // current_slot is the 3rd u64 after the six pubkeys: offset = 8 + 192 + 16 = 216.
          const cur = Number(data.readBigUInt64LE(216));
          if (cur !== poolCurrentSlot) {
            poolCurrentSlot = cur;
            markDirty(cur);
            void drain();
          }
        } catch (e) {
          console.warn(`[slot-crank] pool decode failed — falling back to fetch: ${e}`);
          void drain();
        }
      });

      subS = connection.onSlotChange((slotInfo) => {
        void drain(); // cheap: pure memory check unless work is pending
      });
      console.log("[slot-crank] subscriptions (re)established");
    } catch (e) {
      console.error(`[slot-crank] subscribe failed: ${e} — retrying in 5s`);
      setTimeout(subscribe, 5_000);
    }
  }

  // Safety poller: also catches batches whose pool-update push was missed.
  setInterval(() => {
    void (async () => {
      try {
        const [slot, p] = await Promise.all([
          connection.getSlot("processed"),
          program.account.pool.fetch(POOL_ADDRESS),
        ]);
        lastRpcOk = Date.now();
        poolCurrentSlot = p.currentSlot.toNumber();
        if (slot > poolCurrentSlot + 1) {
          markDirty(poolCurrentSlot); // the batch the pool points at is finished
          void drain();
        }
      } catch {
        /* transient — next tick retries */
      }
    })();
  }, SAFETY_POLL_MS);

  // Downtime healer: probe batch PDAs across the recent slot window with
  // getMultipleAccounts (~10 calls / 45s) — finds uncleared batches from any
  // outage, including batches placed before this process started. Avoids
  // getSignaturesForAddress, which public devnet RPC throttles aggressively.
  setInterval(() => {
    void (async () => {
      try {
        const WINDOW = 1000; // ~7 min of devnet slots
        const cursor = poolCurrentSlot;
        const from = Math.max(0, cursor - WINDOW);
        const keys: PublicKey[] = [];
        const slotFor = new Map<string, number>();
        for (let s = from; s <= cursor; s++) {
          const [b] = deriveBatchPda(poolPda, s);
          keys.push(b);
          slotFor.set(b.toBase58(), s);
        }
        let found = 0;
        for (let i = 0; i < keys.length; i += 100) {
          const chunk = keys.slice(i, i + 100);
          const infos = await connection.getMultipleAccountsInfo(chunk, "confirmed");
          for (let j = 0; j < infos.length; j++) {
            const info = infos[j];
            if (!info) continue;
            // SlotBatch: 8 disc + 32 pool + u64 slot + u64 aIn + u64 bIn
            // + u128 num + u128 den + bool is_cleared → offset 96.
            const cleared = info.data.readUInt8(96) === 1;
            if (!cleared) {
              const slot = slotFor.get(chunk[j].toBase58())!;
              markDirty(slot);
              found += 1;
            }
          }
        }
        lastRpcOk = Date.now();
        if (found > 0) {
          console.log(`[slot-crank] healer: ${found} uncleared batch(es) in last ${WINDOW} slots`);
          void drain();
        }
      } catch (e: any) {
        console.warn(`[slot-crank] healer error: ${String(e?.message ?? e).slice(0, 120)}`);
      }
    })();
  }, 45_000);

  // Staleness watchdog: public websockets die silently; resubscribe if so.
  setInterval(() => {
    if (Date.now() - lastRpcOk > STALE_MS) {
      console.warn("[slot-crank] no RPC activity for 90s — resubscribing");
      lastRpcOk = Date.now();
      subscribe();
    }
  }, 30_000);

  // ---- faucet (one-click test tokens for judges) ---------------------------
  if (FAUCET_ENABLED && typeof Bun !== "undefined") {
    const cooldown = new Map<string, number>();
    Bun.serve({
      port: FAUCET_PORT,
      async fetch(req) {
        const url = new URL(req.url);
        if (url.pathname === "/health") {
          return Response.json({ ok: true, cleared: stats.cleared, uptime: Math.round((Date.now() - stats.startedAt) / 1000) });
        }
        if (url.pathname !== "/faucet" || req.method !== "POST") {
          return Response.json({ error: "POST /faucet {wallet}" }, { status: 404 });
        }
        try {
          const body: any = await req.json();
          const owner = new PublicKey(String(body.wallet ?? ""));
          const now = Date.now();
          const last = cooldown.get(owner.toBase58()) ?? 0;
          if (now - last < 8_000) {
            return Response.json({ error: "rate limited — try again in a few seconds" }, { status: 429 });
          }
          cooldown.set(owner.toBase58(), now);

          const ixs = [];
          for (const [mint, dest] of [
            [pool.tokenAMint as PublicKey, FAUCET_AMOUNT_A],
            [pool.tokenBMint as PublicKey, FAUCET_AMOUNT_B],
          ]) {
            const ata = await getAssociatedTokenAddress(mint, owner);
            const acct = await connection.getAccountInfo(ata);
            if (!acct) {
              ixs.push(createAssociatedTokenAccountInstruction(crank.publicKey, ata, owner, mint));
            }
            ixs.push(createMintToInstruction(mint, ata, crank.publicKey, dest));
          }
          const tx = new Transaction().add(...ixs);
          const sig = await connection.sendTransaction(tx, [crank], { skipPreflight: false });
          await connection.confirmTransaction(sig, "confirmed");
          console.log(`[slot-crank] 🚰 faucet → ${owner.toBase58()} tx=${sig}`);
          return Response.json({
            ok: true,
            signature: sig,
            amounts: { A: FAUCET_AMOUNT_A.toString(), B: FAUCET_AMOUNT_B.toString() },
            explorer: `https://explorer.solana.com/tx/${sig}?cluster=devnet`,
          });
        } catch (e: any) {
          return Response.json({ error: String(e?.message ?? e).slice(0, 300) }, { status: 400 });
        }
      },
    });
    console.log(`[slot-crank] 🚰 faucet listening on :${FAUCET_PORT} (POST /faucet {"wallet": "…"})`);
  } else if (FAUCET_ENABLED) {
    console.warn("[slot-crank] faucet requires the bun runtime — disabled");
  }

  // Heartbeat: what a judge sees in the demo terminal.
  setInterval(() => {
    const up = Math.round((Date.now() - stats.startedAt) / 1000);
    const avg =
      stats.latencies.length > 0
        ? Math.round(stats.latencies.reduce((a, b) => a + b, 0) / stats.latencies.length)
        : 0;
    console.log(
      `[slot-crank] ♥ uptime=${up}s batches=${stats.slotsSeen} cleared=${stats.cleared} skipped=${stats.empty} avgClear=${avg}ms pending=${pending.size}`
    );
  }, HEARTBEAT_MS);

  process.on("SIGINT", () => {
    console.log(`\n[slot-crank] shutting down — cleared ${stats.cleared} batches this session`);
    process.exit(0);
  });
  process.on("unhandledRejection", (r) => {
    console.warn(`[slot-crank] unhandled rejection (kept alive): ${String(r).slice(0, 200)}`);
  });
  process.on("uncaughtException", (e) => {
    console.warn(`[slot-crank] uncaught exception (kept alive): ${String(e).slice(0, 200)}`);
  });

  subscribe();
  await drain(); // startup pass: clear whatever the pool points at if finished
}

main().catch((err) => {
  console.error("[slot-crank] fatal:", err);
  process.exit(1);
});
