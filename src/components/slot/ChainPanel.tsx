/**
 * ChainPanel — the LIVE devnet control surface.
 *
 * Mounted by AppShell ONLY for real (non-guest) wallets. Owns the single
 * devnet polling loop and publishes into chainStore:
 *
 *   · getSlot("processed")            every 1s      (1 RPC)
 *   · fetchPool()                     every 3s      (1 RPC, chained)
 *   · fetchRecentBatches(slot, 10)    every 3s      (1 batched RPC)
 *   · balances + fetchMyOrders        every 5s      (≤3 batched RPCs,
 *                                                    incremental scan)
 *
 * Total steady-state load ≈ 2–3 RPC calls/second — comfortably under
 * the public devnet endpoint's per-IP throttle. All reads are batched
 * multi-calls; the /api/devnet-rpc proxy coalesces any overlap.
 *
 * Every fetch is guarded: a failed tick is simply skipped — the panel
 * degrades to placeholders, never crashes.
 */
"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Droplets, ExternalLink, Globe, Loader2 } from "lucide-react";
import { PublicKey } from "@solana/web3.js";
import { Button } from "@/components/ui/button";
import { useViewStore } from "@/store/view";
import { useChainStore } from "@/lib/slot/chainStore";
import {
  A_DECIMALS,
  B_DECIMALS,
  CHAIN,
  MINTS,
  batchPda,
  claimOrder,
  explorer,
  fetchMyOrders,
  fetchPool,
  fetchRecentBatches,
  faucet as chainFaucet,
  getActiveProvider,
  getConnection,
  getTokenBalances,
  getWalletProvider,
  setActiveProvider,
  type UserOrderState,
} from "@/lib/slot/chain";
import { fmtToken } from "@/lib/slot/format";

/** Human price scale: rawA/rawB → SlotUSD per SlotSOL (10^(9−6)). */
const HUMAN_SCALE = 1e3;

/** 6 significant figures for clearing prices, e.g. 151.78. */
function fmtSig6(n: number): string {
  if (!Number.isFinite(n) || n === 0) return "0";
  return Number(n.toPrecision(6)).toString();
}

const humanPrice = (num: bigint, den: bigint) => (Number(num) / Number(den)) * HUMAN_SCALE;

/** Expected gross output at the batch's clearing price (spec formula). */
function expectedOut(o: UserOrderState): bigint | null {
  const b = o.batch;
  if (!b?.priceNumerator || !b.priceDenominator) return null;
  return o.isBuyB
    ? (o.amountIn * b.priceDenominator) / b.priceNumerator
    : (o.amountIn * b.priceNumerator) / b.priceDenominator;
}

function BatchRow({ slot, orderCount, totalAIn, totalBIn, cleared, priceNumerator, priceDenominator }: {
  slot: number;
  orderCount: number;
  totalAIn: bigint;
  totalBIn: bigint;
  cleared: boolean;
  priceNumerator?: bigint;
  priceDenominator?: bigint;
}) {
  const p = cleared && priceNumerator && priceDenominator ? fmtSig6(humanPrice(priceNumerator, priceDenominator)) : null;
  return (
    <div className="grid grid-cols-[minmax(0,1.15fr)_0.5fr_minmax(0,1.6fr)_minmax(0,0.95fr)_auto] items-center gap-2 px-2.5 py-1.5 text-[11px] odd:bg-zinc-900/40">
      <a
        href={explorer(batchPda(slot).toBase58())}
        target="_blank"
        rel="noreferrer"
        className="flex items-center gap-1 font-mono tabular-nums text-zinc-300 transition-colors hover:text-emerald-300"
        title={`Batch PDA for slot ${slot} on Solana Explorer`}
      >
        #{slot.toLocaleString("en-US")}
        <ExternalLink className="h-2.5 w-2.5 shrink-0 text-zinc-600" />
      </a>
      <span className="font-mono tabular-nums text-zinc-400">{orderCount}</span>
      <span className="truncate font-mono tabular-nums text-zinc-500" title="totalAIn · totalBIn">
        <span className="text-emerald-400/80">{fmtToken(totalAIn, A_DECIMALS, 0)} A</span>
        {" · "}
        <span className="text-rose-400/80">{fmtToken(totalBIn, B_DECIMALS, 2)} B</span>
      </span>
      <span className="font-mono tabular-nums text-zinc-200">{p ?? "—"}</span>
      {cleared ? (
        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-emerald-300">cleared</span>
      ) : (
        <span className="flex items-center gap-1 rounded bg-amber-500/10 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-amber-300/90">
          <span className="h-1 w-1 animate-pulse rounded-full bg-amber-400" />
          accumulating
        </span>
      )}
    </div>
  );
}

export function ChainPanel() {
  const wallet = useViewStore((s) => s.wallet);
  const address = wallet?.address ?? null;
  const isReal = !!wallet && !wallet.guest;

  const slot = useChainStore((s) => s.slot);
  const pool = useChainStore((s) => s.pool);
  const batches = useChainStore((s) => s.batches);
  const orders = useChainStore((s) => s.orders);
  const balances = useChainStore((s) => s.balances);

  const [claiming, setClaiming] = useState<number | null>(null);
  const [minting, setMinting] = useState(false);

  // Silent reconnect after a page refresh — the provider registry in
  // chain.ts is memory-only, but session wallets persist. Extensions
  // that were already trusted resolve connect() without prompting.
  useEffect(() => {
    if (!isReal || !wallet) return;
    if (getActiveProvider()) return;
    const p = getWalletProvider(wallet.name);
    if (!p) return;
    p.connect()
      .then(() => setActiveProvider(p))
      .catch(() => { /* stays disconnected — writes surface a clear error */ });
  }, [isReal, wallet]);

  // The single polling loop for the whole app (real wallets only).
  useEffect(() => {
    if (!isReal || !address) return;
    let alive = true;
    let poolSlot = 0;
    let firstUserDone = false;

    const run = (fn: () => Promise<void>) => {
      fn().catch(() => { /* 429 / timeout — skip this tick, never crash */ });
    };
    const hidden = () => typeof document !== "undefined" && document.hidden;
    // requestRefresh() (claim / faucet / place) bumps refreshSeq → the
    // next orders tick runs a full bounded rescan instead of the delta.
    let lastSeq = useChainStore.getState().refreshSeq;

    const pollSlot = () => run(async () => {
      if (hidden()) return;
      const s = await getConnection().getSlot("processed");
      if (alive) useChainStore.getState().setSlot(s);
    });

    const pollBatches = () => run(async () => {
      if (hidden() || !poolSlot) return;
      const bs = await fetchRecentBatches(poolSlot, 10);
      if (alive) useChainStore.getState().setBatches(bs);
    });

    const pollUser = () => run(async () => {
      if (hidden() || !poolSlot) return;
      const user = new PublicKey(address);
      // Independent guarded calls: a throttle on one must not block the other.
      try {
        const bal = await getTokenBalances(user, MINTS.mintA, MINTS.mintB);
        if (alive) useChainStore.getState().setBalances({ a: bal.a, b: bal.b, sol: bal.sol });
      } catch { /* skip tick */ }
      try {
        const seq = useChainStore.getState().refreshSeq;
        const full = seq !== lastSeq;
        if (full) lastSeq = seq;
        const os = await fetchMyOrders(user, poolSlot, { full });
        if (alive) useChainStore.getState().setOrders(os);
      } catch { /* skip tick */ }
    });

    const pollPool = () => run(async () => {
      if (hidden()) return;
      const p = await fetchPool();
      if (!alive) return;
      poolSlot = p.currentSlot;
      useChainStore.getState().setPool(p);
      pollBatches(); // rides the 3s pool cadence
      if (!firstUserDone) {
        firstUserDone = true;
        pollUser(); // bootstrap the first orders/balances read as soon as we know the slot
      }
    });

    pollSlot();
    pollPool();
    const t1 = setInterval(pollSlot, 1000);
    const t2 = setInterval(pollPool, 3000);
    const t3 = setInterval(pollUser, 5000);
    return () => {
      alive = false;
      clearInterval(t1);
      clearInterval(t2);
      clearInterval(t3);
    };
  }, [isReal, address]);

  const doClaim = async (o: UserOrderState) => {
    const provider = getActiveProvider();
    if (!provider) {
      toast.error("Wallet connection lost", { description: "Exit to the landing page and reconnect." });
      return;
    }
    setClaiming(o.slot);
    try {
      const sig = await claimOrder(provider, o.slot, o.isBuyB, o.refunded);
      toast.success(
        o.refunded ? `Refund claimed · slot ${o.slot.toLocaleString("en-US")}` : `Claimed · slot ${o.slot.toLocaleString("en-US")}`,
        {
          description: o.refunded ? "Input tokens returned from the batch vault." : "Payout transferred at the uniform clearing price.",
          action: { label: "View on Explorer", onClick: () => window.open(explorer(sig, "tx"), "_blank", "noopener") },
        },
      );
      useChainStore.getState().requestRefresh();
    } catch (e) {
      toast.error("Claim failed", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setClaiming(null);
    }
  };

  const doFaucet = async () => {
    if (!address) return;
    setMinting(true);
    try {
      const { signature } = await chainFaucet(address);
      toast.success("Faucet: +10,000 SlotUSD + 50 SlotSOL", {
        description: "Minted to your wallet by the crank's faucet service.",
        action: { label: "View on Explorer", onClick: () => window.open(explorer(signature, "tx"), "_blank", "noopener") },
      });
      useChainStore.getState().requestRefresh();
    } catch (e) {
      toast.error("Faucet unavailable", { description: e instanceof Error ? e.message : "try again shortly" });
    } finally {
      setMinting(false);
    }
  };

  const impliedPrice = useMemo(
    () => (pool ? (Number(pool.reserveA) * HUMAN_SCALE) / Number(pool.reserveB) : null),
    [pool],
  );

  const programShort = `${CHAIN.programId.slice(0, 4)}…${CHAIN.programId.slice(-4)}`;
  const poolShort = `${CHAIN.pool.slice(0, 4)}…${CHAIN.pool.slice(-4)}`;
  const openOrders = orders.filter((o) => !o.claimed).length;

  return (
    <section aria-label="Live devnet pool state" className="rounded-xl border border-zinc-800 bg-zinc-900/60">
      {/* header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 px-4 py-3">
        <div className="flex items-center gap-2">
          <Globe className="h-4 w-4 text-emerald-400" />
          <h2 className="text-sm font-semibold text-zinc-100">Devnet Pool</h2>
          <span className="relative flex h-2 w-2" title="Polling live chain state">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
          </span>
          <span className="font-mono text-[10px] uppercase tracking-[0.22em] text-emerald-300/90">live</span>
        </div>
        <div className="flex items-center gap-3 font-mono text-[10px]">
          <a
            href={explorer(CHAIN.programId)}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1 text-zinc-500 transition-colors hover:text-emerald-300"
          >
            program {programShort}
            <ExternalLink className="h-2.5 w-2.5" />
          </a>
          <a
            href={explorer(CHAIN.pool)}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1 text-zinc-500 transition-colors hover:text-emerald-300"
          >
            pool {poolShort}
            <ExternalLink className="h-2.5 w-2.5" />
          </a>
        </div>
      </div>

      {/* reserves + implied price */}
      <div className="grid grid-cols-1 gap-3 px-4 pt-3 sm:grid-cols-3">
        <div className="rounded-lg border border-zinc-800 bg-zinc-900 p-3">
          <div className="text-[10px] uppercase tracking-wider text-zinc-500">Reserve A · SlotUSD</div>
          <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-zinc-100">
            {pool ? fmtToken(pool.reserveA, A_DECIMALS, 0) : "—"}
          </div>
          <div className="mt-0.5 font-mono text-[10px] text-zinc-600">6 decimals · fee applied at claim</div>
        </div>
        <div className="rounded-lg border border-zinc-800 bg-zinc-900 p-3">
          <div className="text-[10px] uppercase tracking-wider text-zinc-500">Reserve B · SlotSOL</div>
          <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-zinc-100">
            {pool ? fmtToken(pool.reserveB, B_DECIMALS, 0) : "—"}
          </div>
          <div className="mt-0.5 font-mono text-[10px] text-zinc-600">9 decimals · {pool ? `${pool.totalBatchesCleared.toLocaleString("en-US")} batches cleared` : "…"}</div>
        </div>
        <div className="rounded-lg border border-emerald-500/15 bg-emerald-500/5 p-3">
          <div className="text-[10px] uppercase tracking-wider text-zinc-500">Implied pool price</div>
          <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-emerald-300">
            ≈ {impliedPrice !== null ? impliedPrice.toLocaleString("en-US", { maximumFractionDigits: 1, minimumFractionDigits: 1 }) : "—"}
          </div>
          <div className="mt-0.5 font-mono text-[10px] text-zinc-600">
            SlotUSD per SlotSOL · fee {pool ? `${((pool.feeNumerator / pool.feeDenominator) * 100).toFixed(2)}%` : "…"}
          </div>
        </div>
      </div>

      {/* recent batches */}
      <div className="px-4 pt-3">
        <div className="mb-1.5 flex items-center justify-between">
          <h3 className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Recent batches</h3>
          <span className="font-mono text-[10px] tabular-nums text-zinc-600">
            devnet slot {slot !== null ? slot.toLocaleString("en-US") : "…"}
          </span>
        </div>
        <div className="max-h-60 overflow-y-auto rounded-lg border border-zinc-800">
          <div className="sticky top-0 z-10 grid grid-cols-[minmax(0,1.15fr)_0.5fr_minmax(0,1.6fr)_minmax(0,0.95fr)_auto] items-center gap-2 border-b border-zinc-800 bg-zinc-900 px-2.5 py-1.5 font-mono text-[9px] uppercase tracking-wider text-zinc-600">
            <span>slot</span>
            <span>orders</span>
            <span>flow A · B</span>
            <span>P*</span>
            <span>status</span>
          </div>
          {batches.length === 0 ? (
            <div className="flex h-16 items-center justify-center text-xs text-zinc-600">
              {pool ? "no batches in this window — place the first order" : "reading devnet pool…"}
            </div>
          ) : (
            batches.map((b) => <BatchRow key={b.slot} {...b} />)
          )}
        </div>
      </div>

      {/* my orders */}
      <div className="px-4 pt-3">
        <div className="mb-1.5 flex items-center justify-between">
          <h3 className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">My orders</h3>
          {openOrders > 0 && (
            <span className="rounded bg-emerald-400/10 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-emerald-300">
              {openOrders} open
            </span>
          )}
        </div>
        <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
          {orders.length === 0 ? (
            <div className="flex h-16 items-center justify-center rounded-lg border border-dashed border-zinc-800 text-xs text-zinc-600">
              {pool ? "no orders yet — lock one in from the swap card" : "scanning recent slots…"}
            </div>
          ) : (
            orders.map((o) => {
              const settled = o.claimed;
              const refundable = o.refunded && !o.claimed;
              const claimable = !settled && !refundable && o.batch?.cleared;
              const accumulating = !o.batch || !o.batch.cleared;
              const out = expectedOut(o);
              return (
                <div key={o.slot} className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-[11px]">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-bold ${o.isBuyB ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300"}`}>
                      {o.isBuyB ? "BUY" : "SELL"}
                    </span>
                    <a
                      href={explorer(batchPda(o.slot).toBase58())}
                      target="_blank"
                      rel="noreferrer"
                      className="shrink-0 font-mono tabular-nums text-zinc-400 transition-colors hover:text-emerald-300"
                      title="View batch on Solana Explorer"
                    >
                      slot {o.slot.toLocaleString("en-US")}
                    </a>
                    <span className="truncate font-mono tabular-nums text-zinc-300">
                      {fmtToken(o.amountIn, o.isBuyB ? A_DECIMALS : B_DECIMALS, o.isBuyB ? 0 : 2)}{" "}
                      <span className="text-zinc-500">{o.isBuyB ? "SlotUSD" : "SlotSOL"}</span>
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {accumulating && (
                      <span className="flex items-center gap-1 font-mono text-[10px] text-amber-300/90">
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-400" />
                        accumulating
                      </span>
                    )}
                    {claimable && o.batch?.priceNumerator && o.batch?.priceDenominator && (
                      <>
                        <span className="font-mono text-[10px] tabular-nums text-zinc-400">
                          P* {fmtSig6(humanPrice(o.batch.priceNumerator, o.batch.priceDenominator))}
                        </span>
                        <Button
                          size="sm"
                          onClick={() => void doClaim(o)}
                          disabled={claiming === o.slot}
                          className="h-6 rounded-md bg-emerald-500 px-2.5 text-[10px] font-semibold text-zinc-950 hover:bg-emerald-400"
                        >
                          {claiming === o.slot ? <Loader2 className="h-3 w-3 animate-spin" /> : "Claim"}
                        </Button>
                      </>
                    )}
                    {refundable && (
                      <>
                        <span className="font-mono text-[10px] text-rose-300/90">refunded</span>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void doClaim(o)}
                          disabled={claiming === o.slot}
                          className="h-6 rounded-md border-amber-400/30 bg-amber-400/10 px-2.5 text-[10px] font-semibold text-amber-300 hover:bg-amber-400/20"
                        >
                          {claiming === o.slot ? <Loader2 className="h-3 w-3 animate-spin" /> : "Claim refund"}
                        </Button>
                      </>
                    )}
                    {settled && (
                      <span className="font-mono text-[10px] tabular-nums text-emerald-300">
                        settled ✓{" "}
                        {out !== null
                          ? `≈ ${fmtToken(out, o.isBuyB ? B_DECIMALS : A_DECIMALS, 4)} ${o.isBuyB ? "SlotSOL" : "SlotUSD"}`
                          : ""}
                      </span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* balances + faucet */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-zinc-800 px-4 py-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] tabular-nums">
          <span className="text-zinc-500">
            wallet <span className="text-zinc-200">{balances ? fmtToken(balances.a, A_DECIMALS, 2) : "…"}</span> SlotUSD
          </span>
          <span className="text-zinc-500">
            <span className="text-zinc-200">{balances ? fmtToken(balances.b, B_DECIMALS, 3) : "…"}</span> SlotSOL
          </span>
          <span className="text-zinc-500">
            <span className="text-zinc-200">{balances ? fmtToken(balances.sol, B_DECIMALS, 4) : "…"}</span> SOL
          </span>
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={() => void doFaucet()}
          disabled={minting}
          className="h-7 gap-1.5 rounded-md border-emerald-400/30 bg-emerald-400/10 px-2.5 text-[11px] text-emerald-300 hover:bg-emerald-400/20"
        >
          <Droplets className={`h-3.5 w-3.5 ${minting ? "animate-pulse" : ""}`} />
          Faucet · +10,000 SlotUSD + 50 SlotSOL
        </Button>
      </div>
    </section>
  );
}
