/**
 * SwapCard — "The Slot Swap Card".
 *
 * Pay Token A / Receive Token B (or flip). Orders are locked into the active
 * 400ms batch and settle at the uniform clearing price P* — the quote already
 * includes the live batch aggregate, exactly like the on-chain formula.
 */
"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ArrowUpDown, ChevronDown, ListOrdered, RotateCcw, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { SlotProgress } from "./SlotProgress";
import { useSlotProgram } from "@/hooks/useSlotProgram";
import { useViewStore } from "@/store/view";
import { useChainStore } from "@/lib/slot/chainStore";
import { explorer, getActiveProvider, placeOrder as chainPlaceOrder } from "@/lib/slot/chain";
import { fmtToken, fmtPrice, fmtUsd } from "@/lib/slot/format";
import { applyClaimFee, clearingPrice, cpOut, priceToNumber, uniformPayout } from "@/lib/slot/math";
import { TOKEN_A, TOKEN_B, type OrderSide } from "@/lib/slot/types";

const SLIPPAGE_OPTIONS = [10, 50, 100]; // bps: 0.1% / 0.5% / 1.0%

export function SwapCard() {
  const { snap, speedMs, autoClaim, actions, quote } = useSlotProgram();

  const [side, setSide] = useState<OrderSide>("buy");
  const [amount, setAmount] = useState("");
  const [slippage, setSlippage] = useState(50);

  const [placing, setPlacing] = useState(false);
  const [statusLine, setStatusLine] = useState("");

  const wallet = useViewStore((s) => s.wallet);
  const isReal = !!wallet && !wallet.guest;
  const chainPool = useChainStore((s) => s.pool);
  const chainBatches = useChainStore((s) => s.batches);
  const chainSlot = useChainStore((s) => s.slot);
  const chainBalances = useChainStore((s) => s.balances);

  // Chain mints are SlotUSD (6dp) / SlotSOL (9dp) — same decimals as the
  // sim tokens, so the raw math is identical; only the labels differ.
  const symA = isReal ? "SlotUSD" : TOKEN_A.symbol;
  const symB = isReal ? "SlotSOL" : TOKEN_B.symbol;

  const payToken = side === "buy" ? TOKEN_A : TOKEN_B;
  const getToken = side === "buy" ? TOKEN_B : TOKEN_A;
  const paySym = side === "buy" ? symA : symB;
  const getSym = side === "buy" ? symB : symA;
  const balance = isReal
    ? side === "buy"
      ? chainBalances?.a ?? 0n
      : chainBalances?.b ?? 0n
    : side === "buy"
      ? snap.balanceA
      : snap.balanceB;

  const amountRaw = useMemo(() => {
    const v = parseFloat(amount);
    if (!Number.isFinite(v) || v <= 0) return 0n;
    return BigInt(Math.floor(v * 10 ** payToken.decimals));
  }, [amount, payToken.decimals]);

  // The accumulating on-chain batch (at the pool's current slot), folded
  // into the real quote exactly like the sim's indicativePrice does.
  const liveChainBatch = useMemo(() => {
    if (!chainPool) return null;
    return chainBatches.find((b) => b.slot === chainPool.currentSlot && !b.cleared) ?? null;
  }, [chainPool, chainBatches]);

  // REAL quote — computed from the live devnet pool + batch aggregates with
  // the exact same closed-form math the program will run.
  const chainQuote = useMemo(() => {
    if (!isReal || !chainPool || amountRaw <= 0n) return null;
    const p = clearingPrice(
      chainPool.reserveA,
      chainPool.reserveB,
      (liveChainBatch?.totalAIn ?? 0n) + (side === "buy" ? amountRaw : 0n),
      (liveChainBatch?.totalBIn ?? 0n) + (side === "sell" ? amountRaw : 0n),
    );
    const out = applyClaimFee(uniformPayout(side === "buy", amountRaw, p));
    return {
      price: priceToNumber(p),
      outRaw: out,
      minOutRaw: (out * BigInt(10_000 - slippage)) / 10_000n,
    };
  }, [isReal, chainPool, liveChainBatch, side, amountRaw, slippage]);

  const q = isReal ? chainQuote : quote(side, amountRaw, slippage);
  const batchNo = isReal ? (chainSlot ?? chainPool?.currentSlot ?? 0) : snap.slot;

  // Value Protected — what the SAME order receives on a continuous CPMM
  // (x·y = k, sequential, sandwichable) vs the batch's uniform P* fill.
  // Compares the pre-fee batch fill against the continuous curve so the box
  // isolates price impact + sandwich tax (the 0.2% claim fee is quoted above).
  const valueProtected = useMemo(() => {
    if (!q || amountRaw <= 0n) return null;
    const rA = isReal && chainPool ? chainPool.reserveA : snap.pool.reserveA;
    const rB = isReal && chainPool ? chainPool.reserveB : snap.pool.reserveB;
    const cont = side === "buy" ? cpOut(amountRaw, rA, rB) : cpOut(amountRaw, rB, rA);
    const gross = (q.outRaw * 10_000n) / 9_980n; // strip the 0.2% claim fee
    const deltaRaw = gross > cont ? gross - cont : 0n;
    const usd = (Number(deltaRaw) / 10 ** getToken.decimals);
    const px =
      isReal && chainPool
        ? priceToNumber(clearingPrice(chainPool.reserveA, chainPool.reserveB, 0n, 0n))
        : snap.poolPrice;
    return side === "buy" ? usd * px : usd; // B valued at pool price
  }, [q, side, amountRaw, isReal, chainPool, snap.pool.reserveA, snap.pool.reserveB, snap.poolPrice, getToken.decimals]);

  const flip = () => {
    setSide((s) => (s === "buy" ? "sell" : "buy"));
    setAmount("");
  };

  const setPctBalance = (p: number) => {
    const raw = (balance * BigInt(p)) / 100n;
    setAmount((Number(raw) / 10 ** payToken.decimals).toFixed(payToken.decimals === 6 ? 2 : 4));
  };

  /** REAL order — wallet-signed place_order with slot targeting. */
  const submitReal = async () => {
    if (balance < amountRaw) {
      toast.error(`Insufficient ${paySym} balance`, {
        description: "Use the faucet droplet in the header to mint test tokens.",
      });
      return;
    }
    const provider = getActiveProvider();
    if (!provider) {
      toast.error("Wallet connection lost", {
        description: "Exit to the landing page and reconnect your wallet.",
      });
      return;
    }
    setPlacing(true);
    setStatusLine("preparing transaction…");
    try {
      const res = await chainPlaceOrder(provider, side === "buy", amountRaw, q?.minOutRaw ?? 0n, setStatusLine);
      toast.success(`Order locked in slot ${res.slot.toLocaleString("en-US")}`, {
        description: `${fmtToken(amountRaw, payToken.decimals)} ${paySym} → ${getSym} · fills at P* when the slot clears`,
        action: {
          label: "View on Explorer",
          onClick: () => window.open(explorer(res.signature, "tx"), "_blank", "noopener"),
        },
      });
      setAmount("");
      useChainStore.getState().requestRefresh();
    } catch (e) {
      toast.error("Order failed", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setPlacing(false);
      setStatusLine("");
    }
  };

  const submit = () => {
    if (amountRaw <= 0n) {
      toast.error("Enter an amount first");
      return;
    }
    if (isReal) {
      void submitReal();
      return;
    }
    const res = actions.placeOrder(side, amountRaw, slippage);
    if (!res.ok) {
      toast.error(res.error ?? "Order rejected");
      return;
    }
    toast.success(
      `Locked into Batch #${snap.slot.toLocaleString("en-US")}`,
      { description: `${fmtToken(amountRaw, payToken.decimals)} ${payToken.symbol} → ${getToken.symbol} · fills at P* when the slot closes` },
    );
    setAmount("");
  };

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-4">
      {/* header: title + live slot timer */}
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">Slot Swap</h2>
          <div className="mt-1 flex items-center gap-1.5">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
            </span>
            <span className="font-mono text-[11px] tabular-nums text-zinc-400">
              Batch #{batchNo.toLocaleString("en-US")}
            </span>
            <span className="text-[11px] text-zinc-500">accumulating</span>
          </div>
        </div>
        <SlotProgress size={76} stroke={6} />
      </div>

      {/* direction toggle */}
      <div className="relative mt-4 grid grid-cols-2 rounded-lg bg-zinc-800/60 p-1">
        <button
          onClick={() => side !== "buy" && flip()}
          className={`z-10 rounded-md py-1.5 text-xs font-semibold transition-colors ${
            side === "buy" ? "bg-emerald-500/20 text-emerald-300" : "text-zinc-400 hover:text-zinc-200"
          }`}
        >
          Buy {symB}
        </button>
        <button
          onClick={() => side !== "sell" && flip()}
          className={`z-10 rounded-md py-1.5 text-xs font-semibold transition-colors ${
            side === "sell" ? "bg-rose-500/20 text-rose-300" : "text-zinc-400 hover:text-zinc-200"
          }`}
        >
          Sell {symB}
        </button>
      </div>

      {/* pay input */}
      <div className="mt-4 rounded-lg border border-zinc-800 bg-zinc-800/30 p-3">
        <div className="flex items-center justify-between text-[11px] text-zinc-500">
          <span>You pay</span>
          <span className="flex items-center gap-1">
            <Wallet className="h-3 w-3" />
            {fmtToken(balance, payToken.decimals)} {paySym}
          </span>
        </div>
        <div className="mt-1 flex items-center gap-2">
          <Input
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
            placeholder="0.00"
            inputMode="decimal"
            aria-label={`Amount of ${paySym} to pay`}
            className="h-11 flex-1 border-0 bg-transparent px-0 font-mono text-2xl tabular-nums text-zinc-100 shadow-none focus-visible:ring-0"
          />
          <span className="flex items-center gap-1.5 rounded-md bg-zinc-800 px-2.5 py-1.5 text-sm font-semibold text-zinc-200">
            <ChevronDown className="h-3.5 w-3.5 text-zinc-500" />
            {paySym}
          </span>
        </div>
        <div className="mt-1.5 flex gap-1">
          {[25, 50, 100].map((p) => (
            <button
              key={p}
              onClick={() => setPctBalance(p)}
              className="rounded bg-zinc-800/80 px-2 py-0.5 text-[10px] font-medium text-zinc-400 transition-colors hover:bg-zinc-700 hover:text-zinc-200"
            >
              {p === 100 ? "MAX" : `${p}%`}
            </button>
          ))}
        </div>
      </div>

      {/* flip icon */}
      <div className="relative z-10 -my-2 flex justify-center">
        <button
          onClick={flip}
          aria-label="Flip direction"
          className="rounded-lg border border-zinc-700 bg-zinc-900 p-1.5 text-zinc-400 transition-colors hover:text-emerald-300"
        >
          <ArrowUpDown className="h-4 w-4" />
        </button>
      </div>

      {/* receive estimate */}
      <div className="rounded-lg border border-zinc-800 bg-zinc-800/30 p-3">
        <div className="text-[11px] text-zinc-500">You receive (at P*, after 0.2% fill fee)</div>
        <div className="mt-1 flex items-baseline justify-between">
          <span className="font-mono text-2xl font-bold tabular-nums text-emerald-300">
            {q ? fmtToken(q.outRaw, getToken.decimals, 4) : "0.00"}
          </span>
          <span className="text-sm font-semibold text-zinc-300">{getSym}</span>
        </div>
        <div className="mt-1 flex items-center justify-between font-mono text-[10px] tabular-nums text-zinc-500">
          <span>
            1 {symB} = {fmtPrice(q?.price ?? (isReal && chainPool ? priceToNumber(clearingPrice(chainPool.reserveA, chainPool.reserveB, 0n, 0n)) : snap.lastPrice), 3)} {symA} · live P*
          </span>
          <span>
            min {q ? fmtToken(q.minOutRaw, getToken.decimals, 3) : "0.00"}
          </span>
        </div>
      </div>

      {/* Value Protected vs continuous AMM */}
      {valueProtected !== null && (
        <div
          className="mt-2 flex items-center justify-between rounded-lg border border-emerald-400/25 bg-emerald-400/[0.06] px-3 py-2"
          title="Output of a constant-product AMM for the same input vs the batch's uniform P* fill (pre-fee) — the difference is price impact (and any sandwich tax) avoided via internal netting."
        >
          <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-emerald-300/90">
            Value protected · vs continuous AMM
          </span>
          <span className="font-mono text-xs font-bold tabular-nums text-emerald-300">
            {valueProtected > 0.005 ? `+${fmtUsd(valueProtected)}` : "$0.00 · zero sandwich surface"}
          </span>
        </div>
      )}

      {/* slippage */}
      <div className="mt-3 flex items-center justify-between">
        <span className="text-[11px] text-zinc-500">Slippage tolerance (min_amount_out)</span>
        <div className="flex gap-1">
          {SLIPPAGE_OPTIONS.map((bps) => (
            <button
              key={bps}
              onClick={() => setSlippage(bps)}
              className={`rounded px-2 py-0.5 text-[10px] font-mono font-medium transition-colors ${
                slippage === bps
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "bg-zinc-800 text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {bps / 100}%
            </button>
          ))}
        </div>
      </div>

      {/* submit */}
      <Button
        onClick={submit}
        disabled={placing}
        className="mt-3 h-11 w-full bg-emerald-500 text-sm font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-80"
      >
        {placing ? (
          <span className="font-mono text-xs tabular-nums text-zinc-950">
            {statusLine || "waiting for signature…"}
            <span className="ml-0.5 animate-pulse">▍</span>
          </span>
        ) : (
          `Lock into Batch #${batchNo.toLocaleString("en-US")}`
        )}
      </Button>
      <p className="mt-2 text-center text-[10px] leading-relaxed text-zinc-600">
        Every order in the batch fills at the same uniform price P* — order position inside
        the slot is irrelevant. If P* misses your slippage limit, the order is refunded.
      </p>

      {/* footer row: auto-claim + orders + speed (simulation) / devnet hint */}
      {!isReal ? (
        <div className="mt-3 flex items-center justify-between border-t border-zinc-800 pt-3">
          <label className="flex cursor-pointer items-center gap-2 text-[11px] text-zinc-400">
            <Switch checked={autoClaim} onCheckedChange={actions.setAutoClaim} aria-label="Auto-claim on clear" />
            Auto-claim on clear
          </label>
          <div className="flex items-center gap-1.5">
            <Button
              variant="outline"
              size="sm"
              onClick={() => actions.setDrawerOpen(true)}
              className="h-7 gap-1.5 border-zinc-700 bg-transparent px-2.5 text-[11px] text-zinc-300 hover:bg-zinc-800"
            >
              <ListOrdered className="h-3 w-3" />
              Orders
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={actions.reset}
              aria-label="Reset simulation"
              className="h-7 border-zinc-700 bg-transparent px-2 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-300"
            >
              <RotateCcw className="h-3 w-3" />
            </Button>
          </div>
        </div>
      ) : (
        <p className="mt-3 border-t border-zinc-800 pt-3 text-center text-[10px] leading-relaxed text-zinc-600">
          orders settle on devnet — track &amp; claim them in the Devnet panel below
        </p>
      )}
      {!isReal && speedMs !== 400 && (
        <p className="mt-2 text-center text-[10px] font-mono text-amber-400/80">
          slow-motion demo: {speedMs}ms per slot
        </p>
      )}
    </div>
  );
}
