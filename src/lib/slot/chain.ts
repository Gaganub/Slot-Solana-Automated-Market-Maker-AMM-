/**
 * chain.ts — the browser-side Solana layer for the Slot AMM.
 *
 * Talks to the LIVE devnet deployment:
 *   program p19Q8aBBCZYdB25DXZ8PxoKWmsMPXtvMd9FYMZyrJ6E
 *   pool    Yg1Y3Vp8fSN2KEA647q8DxDrpvkYahQD3SU4KthrZbq
 *
 * Everything the UI needs: wallet injection (Phantom/Solflare/Backpack),
 * PDA derivation, place_order with slot-targeting, batch polling, claim,
 * pool snapshots, recent-batch history and the crank faucet.
 */
import {
  Connection,
  PublicKey,
  SystemProgram,
  Transaction,
  LAMPORTS_PER_SOL,
} from "@solana/web3.js";
import {
  getAssociatedTokenAddress,
  AccountLayout,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import type { AccountInfo } from "@solana/web3.js";
import { Program, AnchorProvider, Wallet, type Idl } from "@coral-xyz/anchor";
import { Buffer } from "buffer"; // explicit polyfill import — Turbopack does not inject the Node global
import idlJson from "./idl.json";

// ---------------------------------------------------------------------------
// Deployment config (devnet) — overridable via localStorage("slot.chain")
// ---------------------------------------------------------------------------

export interface ChainConfig {
  rpc: string;
  programId: string;
  pool: string;
  faucetUrl: string;
}

export const DEVNET_CONFIG: ChainConfig = {
  rpc: "https://api.devnet.solana.com",
  programId: "p19Q8aBBCZYdB25DXZ8PxoKWmsMPXtvMd9FYMZyrJ6E",
  pool: "Yg1Y3Vp8fSN2KEA647q8DxDrpvkYahQD3SU4KthrZbq",
  faucetUrl: "http://localhost:8787",
};

export function loadConfig(): ChainConfig {
  if (typeof window === "undefined") return DEVNET_CONFIG;
  try {
    const raw = window.localStorage.getItem("slot.chain");
    return raw ? { ...DEVNET_CONFIG, ...JSON.parse(raw) } : DEVNET_CONFIG;
  } catch {
    return DEVNET_CONFIG;
  }
}

export const CHAIN = loadConfig();

// lazily constructed singletons ------------------------------------------------
let _connection: Connection | null = null;

/**
 * RPC routing — EVERY browser call goes through the same-origin
 * /api/devnet-rpc proxy first. Rationale:
 *   · Preview/sandbox browsers share a saturated egress IP → direct
 *     devnet calls 429 constantly, and each 429 used to trigger
 *     web3.js's internal retry loop (console.error spam + 5× load).
 *   · The proxy coalesces duplicate reads and caps upstream concurrency,
 *     so total devnet load stays far below the throttle threshold.
 * One silent retry covers transient proxy overflows; a direct call is
 * the last resort only. Failures stay QUIET — pollers skip the tick.
 */
const RPC_PROXY_PATH = "/api/devnet-rpc";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const rpcFetch: typeof fetch = async (input, init) => {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(RPC_PROXY_PATH, init);
      if (res.status !== 429 && res.status < 500) return res;
    } catch {
      /* retry once below */
    }
    if (attempt === 0) await sleep(350);
  }
  // Last resort: hit devnet straight from the browser egress.
  return fetch(input, init);
};

export function getConnection(): Connection {
  if (!_connection) {
    _connection = new Connection(CHAIN.rpc, {
      commitment: "confirmed",
      fetch: rpcFetch,
      // web3.js's built-in 429 retry logs console.error on EVERY retry
      // (which the Next dev overlay surfaces as hard errors) and
      // multiplies request volume 5× under throttle. We handle 429s
      // upstream at the proxy — retrying here only adds fuel.
      disableRetryOnRateLimit: true,
    });
  }
  return _connection;
}

let _program: Program | null = null;
const POOL_KEY = new PublicKey(CHAIN.pool);
export function getProgram(): Program {
  if (!_program) {
    const provider = new AnchorProvider(
      getConnection(),
      {} as Wallet, // read-only use — wallet signs per-tx below
      { commitment: "confirmed" }
    );
    _program = new Program(idlJson as unknown as Idl, provider);
  }
  return _program;
}

export const explorer = (addr: string, kind: "address" | "tx" = "address") =>
  `https://explorer.solana.com/${kind}/${addr}?cluster=devnet`;

// ---------------------------------------------------------------------------
// PDAs
// ---------------------------------------------------------------------------

export const POOL = POOL_KEY;

export function batchPda(slot: number): PublicKey {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64LE(BigInt(slot));
  return PublicKey.findProgramAddressSync(
    [Buffer.from("batch"), POOL.toBuffer(), buf],
    new PublicKey(CHAIN.programId)
  )[0];
}

export function orderPda(batch: PublicKey, user: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("order"), batch.toBuffer(), user.toBuffer()],
    new PublicKey(CHAIN.programId)
  )[0];
}

// ---------------------------------------------------------------------------
// Wallet injection (no wallet-adapter dependency)
// ---------------------------------------------------------------------------

export interface WalletProvider {
  name: string;
  publicKey: PublicKey;
  signTransaction(tx: Transaction): Promise<Transaction>;
  signAllTransactions?(txs: Transaction[]): Promise<Transaction[]>;
  connect(): Promise<{ publicKey: PublicKey }>;
}

type InjectedWindow = Window & {
  phantom?: { solana?: WalletProvider };
  solflare?: WalletProvider;
  backpack?: WalletProvider;
};

export function detectWallets(): { name: string; available: boolean }[] {
  if (typeof window === "undefined") return [];
  const w = window as InjectedWindow;
  return [
    { name: "Phantom", available: !!w.phantom?.solana?.isPhantom ?? !!w.phantom?.solana },
    { name: "Solflare", available: !!w.solflare },
    { name: "Backpack", available: !!w.backpack },
  ];
}

export function getWalletProvider(name: string): WalletProvider | null {
  const w = window as InjectedWindow;
  if (name === "Phantom") return w.phantom?.solana ?? null;
  if (name === "Solflare") return w.solflare ?? null;
  if (name === "Backpack") return w.backpack ?? null;
  return null;
}

export async function connectWallet(name: string): Promise<WalletProvider> {
  const provider = getWalletProvider(name);
  if (!provider) throw new Error(`${name} not installed — install the extension or continue as guest`);
  await provider.connect();
  setActiveProvider(provider);
  return provider;
}

/** Module-level registry so any component can reach the connected wallet. */
let _activeProvider: WalletProvider | null = null;
export function setActiveProvider(p: WalletProvider | null) {
  _activeProvider = p;
}
export function getActiveProvider(): WalletProvider | null {
  return _activeProvider;
}

// ---------------------------------------------------------------------------
// On-chain reads
// ---------------------------------------------------------------------------

export interface PoolState {
  reserveA: bigint;
  reserveB: bigint;
  currentSlot: number;
  feeNumerator: number;
  feeDenominator: number;
  totalBatchesCleared: number;
}

export async function fetchPool(): Promise<PoolState> {
  const pool: any = await getProgram().account.pool.fetch(POOL);
  return {
    reserveA: BigInt(pool.reserveA.toString()),
    reserveB: BigInt(pool.reserveB.toString()),
    currentSlot: pool.currentSlot.toNumber(),
    feeNumerator: pool.feeNumerator.toNumber(),
    feeDenominator: pool.feeDenominator.toNumber(),
    totalBatchesCleared: pool.totalBatchesCleared.toNumber(),
  };
}

export interface ChainBatch {
  slot: number;
  orderCount: number;
  totalAIn: bigint;
  totalBIn: bigint;
  cleared: boolean;
  priceNumerator?: bigint;
  priceDenominator?: bigint;
}

/**
 * Fetch a window of recent batches ending at `upToSlot` (inclusive).
 * ONE getMultipleAccounts call for the whole window (batched decode) —
 * never N individual fetches; public devnet throttles hard per IP.
 */
export async function fetchRecentBatches(
  upToSlot: number,
  count = 12
): Promise<ChainBatch[]> {
  const program = getProgram();
  const slots: number[] = [];
  for (let i = 0; i < count; i++) slots.push(upToSlot - i);
  const keys = slots.map(batchPda);
  const infos = await getConnection().getMultipleAccountsInfo(keys, "confirmed");
  const out: ChainBatch[] = [];
  for (let i = 0; i < slots.length; i++) {
    const info = infos[i];
    if (!info) continue;
    try {
      const b: any = program.coder.accounts.decode("SlotBatch", info.data);
      out.push({
        slot: slots[i],
        orderCount: b.orderCount,
        totalAIn: BigInt(b.totalAIn.toString()),
        totalBIn: BigInt(b.totalBIn.toString()),
        cleared: b.isCleared,
        priceNumerator: b.clearingPriceNumerator ? BigInt(b.clearingPriceNumerator.toString()) : undefined,
        priceDenominator: b.clearingPriceDenominator ? BigInt(b.clearingPriceDenominator.toString()) : undefined,
      });
    } catch {
      /* discriminator mismatch — not a batch account, skip */
    }
  }
  return out;
}

export interface UserOrderState {
  slot: number;
  isBuyB: boolean;
  amountIn: bigint;
  claimed: boolean;
  refunded: boolean;
  batch: ChainBatch | null;
}

// ---------------------------------------------------------------------------
// Order scanning — INCREMENTAL, bounded RPC per tick.
//
// The naive approach (re-probe a 2,500-slot window every poll = 25
// getMultipleAccounts calls) is what used to trip devnet's per-IP
// limiter and flood the console with 429 retries. Instead:
//   · place_order() registers the targeted slot → it is known instantly.
//   · Each poll probes only the NEW slots since the last scan (one
//     multi-call) plus refreshes every known order (one multi-call).
//   · A full bounded rescan (300 slots) runs on first load, wallet
//     switch, or requestRefresh() (after claim / faucet / place).
// ---------------------------------------------------------------------------

const ORDER_SCAN_WINDOW = 300; // slots per full rescan
const ORDER_DELTA_CAP = 48;    // max fresh slots probed per incremental tick
const KNOWN_KEEP = 120;        // newest orders kept for display

let scanUser: string | null = null;
let scannedThrough = 0;
const knownOrderSlots = new Set<number>();

/** Register a slot targeted by place_order — makes the order visible on the very next tick. */
export function trackPlacedSlot(slot: number): void {
  knownOrderSlots.add(slot);
}

/** Sequential multi-call fetch (chunks of 100) — throws on throttle so the poller skips the tick. */
async function multiGet(keys: PublicKey[]): Promise<(AccountInfo<Buffer> | null)[]> {
  const conn = getConnection();
  const out: (AccountInfo<Buffer> | null)[] = [];
  for (let i = 0; i < keys.length; i += 100) {
    const infos = await conn.getMultipleAccountsInfo(keys.slice(i, i + 100), "confirmed");
    out.push(...infos);
  }
  return out;
}

export async function fetchMyOrders(
  user: PublicKey,
  poolCurrentSlot: number,
  opts?: { full?: boolean }
): Promise<UserOrderState[]> {
  const program = getProgram();
  const userKey = user.toBase58();
  if (scanUser !== userKey) {
    scanUser = userKey;
    scannedThrough = 0;
    knownOrderSlots.clear();
  }

  // 1. Which slots to probe for NEW orders this tick?
  //    Full bounded rescan on: first load, forced refresh, wallet switch,
  //    or after a long hidden-tab gap (delta exceeded the cap).
  let probe: number[] = [];
  if (opts?.full || scannedThrough === 0 || poolCurrentSlot - scannedThrough > ORDER_DELTA_CAP) {
    const depth = Math.min(ORDER_SCAN_WINDOW, Math.max(poolCurrentSlot, 1));
    for (let i = 1; i <= depth; i++) probe.push(poolCurrentSlot - i);
  } else {
    const delta = Math.max(0, poolCurrentSlot - scannedThrough);
    for (let i = 1; i <= delta; i++) probe.push(poolCurrentSlot - i);
  }
  scannedThrough = poolCurrentSlot;

  // Keep the known set bounded — newest wins.
  if (knownOrderSlots.size > KNOWN_KEEP) {
    const keep = [...knownOrderSlots].sort((a, b) => b - a).slice(0, KNOWN_KEEP);
    knownOrderSlots.clear();
    for (const s of keep) knownOrderSlots.add(s);
  }

  const candidates = [...new Set([...probe, ...knownOrderSlots])];
  if (candidates.length === 0) return [];

  // 2. ONE multi-call straight on ORDER PDAs (they exist only where this
  //    user locked an order) — no two-phase batch probing.
  const orderInfos = await multiGet(candidates.map((s) => orderPda(batchPda(s), user)));
  const foundSlots: number[] = [];
  const foundOrders: any[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const info = orderInfos[i];
    if (!info) continue;
    try {
      foundOrders.push(program.coder.accounts.decode("UserOrder", info.data));
      foundSlots.push(candidates[i]);
    } catch {
      /* discriminator mismatch — skip */
    }
  }

  // Refresh the known set with what actually exists.
  knownOrderSlots.clear();
  for (const s of foundSlots) knownOrderSlots.add(s);

  if (foundSlots.length === 0) return [];

  // 3. ONE multi-call for the orders' batch accounts (clearing state, P*).
  const batchInfos = await multiGet(foundSlots.map((s) => batchPda(s)));
  const out: UserOrderState[] = [];
  for (let i = 0; i < foundSlots.length; i++) {
    const o = foundOrders[i];
    const bInfo = batchInfos[i];
    let batch: ChainBatch | null = null;
    if (bInfo) {
      try {
        const b: any = program.coder.accounts.decode("SlotBatch", bInfo.data);
        batch = {
          slot: foundSlots[i],
          orderCount: b.orderCount,
          totalAIn: BigInt(b.totalAIn.toString()),
          totalBIn: BigInt(b.totalBIn.toString()),
          cleared: b.isCleared,
          priceNumerator: b.clearingPriceNumerator ? BigInt(b.clearingPriceNumerator.toString()) : undefined,
          priceDenominator: b.clearingPriceDenominator ? BigInt(b.clearingPriceDenominator.toString()) : undefined,
        };
      } catch {
        /* skip */
      }
    }
    out.push({
      slot: foundSlots[i],
      isBuyB: o.isBuyB,
      amountIn: BigInt(o.amountIn.toString()),
      claimed: o.claimed,
      refunded: o.refunded,
      batch,
    });
  }
  return out.sort((a, b) => b.slot - a.slot);
}

export async function getTokenBalances(
  wallet: PublicKey,
  mintA: PublicKey,
  mintB: PublicKey
): Promise<{ a: bigint; b: bigint; sol: bigint; ataA: PublicKey; ataB: PublicKey }> {
  const conn = getConnection();
  const ataA = await getAssociatedTokenAddress(mintA, wallet);
  const ataB = await getAssociatedTokenAddress(mintB, wallet);
  // ONE RPC call for wallet lamports + both token accounts (batched).
  const infos = await conn.getMultipleAccountsInfo([wallet, ataA, ataB], "confirmed");
  const sol = BigInt(infos[0]?.lamports ?? 0);
  let a = 0n, b = 0n;
  try { if (infos[1]) a = AccountLayout.decode(infos[1].data).amount; } catch { /* none */ }
  try { if (infos[2]) b = AccountLayout.decode(infos[2].data).amount; } catch { /* none */ }
  return { a, b, sol, ataA, ataB };
}

// ---------------------------------------------------------------------------
// Writes — place / claim (wallet-signed)
// ---------------------------------------------------------------------------

export interface PlaceResult {
  signature: string;
  slot: number;
  batch: PublicKey;
}

/**
 * place_order — targets the slot the transaction will EXECUTE in (the batch
 * PDA is derived from that slot). The RPC view of "current slot" lags the
 * leader clock by 1-3 slots, so we probe candidates and auto-retry on the
 * seeds violation. minOut = 0 accepts the uniform price unconditionally.
 */
export async function placeOrder(
  wallet: WalletProvider,
  isBuyB: boolean,
  amountRaw: bigint,
  minOutRaw: bigint,
  onStatus?: (s: string) => void
): Promise<PlaceResult> {
  const conn = getConnection();
  const program = getProgram();
  const user = wallet.publicKey;

  for (let attempt = 1; attempt <= 6; attempt++) {
    const p = await conn.getSlot("processed");
    const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
    const target = p + 1;
    const batch = batchPda(target);
    onStatus?.(`aiming for slot ${target} (attempt ${attempt})…`);

    const ix = await program.methods
      .placeOrder(isBuyB, amountRaw.toString(), minOutRaw.toString())
      .accounts({
        user,
        pool: POOL,
        batch,
        order: orderPda(batch, user),
        userTokenIn: await getAssociatedTokenAddress(
          isBuyB ? MINTS.mintA : MINTS.mintB,
          user
        ),
        vaultIn: isBuyB ? MINTS.vaultA : MINTS.vaultB,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .instruction();

    const tx = new Transaction({ blockhash, lastValidBlockHeight, feePayer: user }).add(ix);
    const signed = await wallet.signTransaction(tx);
    onStatus?.("sending to the network…");
    const sig = await conn.sendRawTransaction(signed.serialize(), { skipPreflight: true, maxRetries: 0 });
    const st = await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
    if (!st.value.err) {
      trackPlacedSlot(target); // visible in the next incremental scan tick
      onStatus?.(`locked in slot ${target}`);
      return { signature: sig, slot: target, batch };
    }
    onStatus?.(`slot boundary raced — retrying…`);
  }
  throw new Error("could not land the order in an open slot after 6 attempts — try again");
}

export async function claimOrder(
  wallet: WalletProvider,
  slot: number,
  isBuyB: boolean,
  refunded = false
): Promise<string> {
  const conn = getConnection();
  const program = getProgram();
  const user = wallet.publicKey;
  const batch = batchPda(slot);
  const ix = await program.methods
    .claimTokens()
    .accounts({
      user,
      pool: POOL,
      batch,
      order: orderPda(batch, user),
      // refunded orders are paid back in the INPUT token
      userTokenOut: await getAssociatedTokenAddress(
        refunded ? (isBuyB ? MINTS.mintA : MINTS.mintB) : isBuyB ? MINTS.mintB : MINTS.mintA,
        user
      ),
      vaultOut: refunded ? (isBuyB ? MINTS.vaultA : MINTS.vaultB) : isBuyB ? MINTS.vaultB : MINTS.vaultA,
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .instruction();
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  const tx = new Transaction({ blockhash, lastValidBlockHeight, feePayer: user }).add(ix);
  const signed = await wallet.signTransaction(tx);
  const sig = await conn.sendRawTransaction(signed.serialize(), { skipPreflight: false });
  await conn.confirmTransaction(sig, "confirmed");
  return sig;
}

// ---------------------------------------------------------------------------
// Faucet (the crank serves POST /faucet on :8787)
// ---------------------------------------------------------------------------

export async function faucet(walletAddress: string): Promise<{ signature: string }> {
  const body = JSON.stringify({ wallet: walletAddress });
  const call = async (url: string): Promise<{ signature: string }> => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((json as { error?: string }).error ?? "faucet unavailable");
    return json as { signature: string };
  };
  try {
    return await call(`${CHAIN.faucetUrl}/faucet`);
  } catch {
    // Preview/sandbox: the browser cannot reach the crank's port directly —
    // go through the same-origin gateway, which proxies via XTransformPort.
    return await call(`/faucet?XTransformPort=8787`);
  }
}

// ---------------------------------------------------------------------------
// Static mints/vaults of the deployed pool (matches init-devnet-pool output)
// ---------------------------------------------------------------------------

export const MINTS = {
  mintA: new PublicKey("6H8GCLah4fiTdbDv2Lz88DLkJxyX73dVKXU5aTPRdco4"), // SlotUSD 6dp
  mintB: new PublicKey("8xjFEQi3Lj3wtEyrXAY3VTJFn6ikjGFFxdHE3fnoV8z8"), // SlotSOL 9dp
  vaultA: new PublicKey("AdGmAd2Xz9hweKpixGaptWVJb3tw4521oxUH3oJfysBd"),
  vaultB: new PublicKey("8YmEmLccG2K6pTwQp6a28nvZJQbGP9z9CdUFrGZ8rRh8"),
};

export const A_DECIMALS = 6;
export const B_DECIMALS = 9;

export { LAMPORTS_PER_SOL };
