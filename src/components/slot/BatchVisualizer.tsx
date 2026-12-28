/**
 * BatchVisualizer — the "MEV Killer" real-time visualizer.
 *
 * Left side: incoming buys (Token A paid). Right side: incoming sells
 * (Token B paid). Center: the Internal Netting Zone where overlapping volume
 * crosses 1:1 at P* with zero slippage. Bottom strip: only the NET imbalance
 * is routed into the AMM reserves.
 */
"use client";

import { motion, AnimatePresence } from "framer-motion";
import { ArrowDownLeft, ArrowUpRight, Scale, Zap, Vault } from "lucide-react";
import { useSlotStore } from "@/lib/slot/store";
import { clearingPrice, matchedVolumeA, priceToNumber } from "@/lib/slot/math";
import { fmtToken, fmtPrice, fmtNum } from "@/lib/slot/format";
import { TOKEN_A, TOKEN_B } from "@/lib/slot/types";

function OrderRow({
  side,
  amountIn,
  out,
  handle,
}: {
  side: "buy" | "sell";
  amountIn: bigint;
  out: string;
  handle: string;
}) {
  const buy = side === "buy";
  return (
    <motion.div
      layout
      initial={{ opacity: 0, x: buy ? -14 : 14, scale: 0.96 }}
      animate={{ opacity: 1, x: 0, scale: 1 }}
      exit={{ opacity: 0, scale: 0.95 }}
      transition={{ duration: 0.22 }}
      className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${
        buy
          ? "border-emerald-500/20 bg-emerald-500/5"
          : "border-rose-500/20 bg-rose-500/5"
      }`}
    >
      <span className="flex items-center gap-1.5 font-medium">
        {buy ? (
          <ArrowUpRight className="h-3 w-3 text-emerald-400" />
        ) : (
          <ArrowDownLeft className="h-3 w-3 text-rose-400" />
        )}
        <span className="font-mono tabular-nums text-zinc-300">
          {fmtToken(amountIn, buy ? TOKEN_A.decimals : TOKEN_B.decimals, buy ? 0 : 2)}
        </span>
        <span className="text-zinc-500">{buy ? TOKEN_A.symbol : TOKEN_B.symbol}</span>
      </span>
      <span className="flex items-center gap-2">
        <span className="hidden font-mono text-[10px] tabular-nums text-zinc-500 sm:inline">≈ {out}</span>
        <span className={`rounded px-1 py-0.5 font-mono text-[10px] ${handle === "You" ? "bg-emerald-400/20 font-semibold text-emerald-300" : "text-zinc-500"}`}>
          {handle}
        </span>
      </span>
    </motion.div>
  );
}

export function BatchVisualizer() {
  const snap = useSlotStore((s) => s.snap);
  const { batch, slot, pool, lastPrice } = snap;

  // Live indicative clearing price for the batch in progress.
  const p = clearingPrice(pool.reserveA, pool.reserveB, batch.aIn, batch.bIn);
  const pLive = priceToNumber(p);
  const matched = matchedVolumeA(batch.aIn, batch.bIn, p);

  const buys = batch.orders.filter((o) => o.side === "buy").slice(-7);
  const sells = batch.orders.filter((o) => o.side === "sell").slice(-7);
  const buyCount = batch.orders.filter((o) => o.side === "buy").length;
  const sellCount = batch.orders.filter((o) => o.side === "sell").length;

  const outFor = (side: "buy" | "sell", amountIn: bigint) => {
    const isBuy = side === "buy";
    const gross = isBuy ? (amountIn * p.den) / p.num : (amountIn * p.num) / p.den;
    return `${fmtToken(gross, isBuy ? TOKEN_B.decimals : TOKEN_A.decimals, isBuy ? 3 : 0)} ${isBuy ? TOKEN_B.symbol : TOKEN_A.symbol}`;
  };

  // Net flow preview: which side wins?
  const aDemand = batch.aIn * pool.reserveB;
  const bDemand = batch.bIn * pool.reserveA;
  const netSide = aDemand > bDemand ? 1 : bDemand > aDemand ? 2 : 0;
  const netLabel =
    netSide === 1
      ? `${fmtToken(batch.aIn - (batch.bIn * p.num) / p.den, 6, 0)} ${TOKEN_A.symbol} → pool`
      : netSide === 2
        ? `${fmtToken(batch.bIn - (batch.aIn * p.den) / p.num, 9, 2)} ${TOKEN_B.symbol} → pool`
        : "fully balanced — pool untouched";

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/60">
      {/* header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 px-4 py-3">
        <div className="flex items-center gap-2">
          <Zap className="h-4 w-4 text-emerald-400" />
          <h2 className="text-sm font-semibold text-zinc-100">MEV Killer · Live Batch</h2>
          <span className="rounded-md bg-zinc-800 px-2 py-0.5 font-mono text-[10px] tabular-nums text-zinc-400">
            #{slot.toLocaleString("en-US")}
          </span>
        </div>
        <div className="flex items-center gap-3 text-xs">
          <span className="text-zinc-500">
            pool <span className="font-mono tabular-nums text-zinc-300">{fmtPrice(snap.poolPrice)}</span>
          </span>
          <span className="text-zinc-500">
            last P* <span className="font-mono tabular-nums text-emerald-300">{fmtPrice(lastPrice)}</span>
          </span>
          <span className="text-zinc-500">
            ext <span className="font-mono tabular-nums text-zinc-300">{fmtPrice(snap.externalPrice)}</span>
          </span>
        </div>
      </div>

      {/* big P* + matched counter */}
      <div className="grid grid-cols-2 gap-3 px-4 pt-3 sm:grid-cols-4">
        <div className="col-span-2 rounded-lg border border-emerald-500/15 bg-emerald-500/5 p-3 sm:col-span-2">
          <div className="text-[10px] uppercase tracking-wider text-zinc-500">Indicative clearing price P*</div>
          <div className="mt-0.5 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-bold tabular-nums text-emerald-300">{fmtPrice(pLive, 3)}</span>
            <span className="text-xs text-zinc-500">{TOKEN_A.symbol} per {TOKEN_B.symbol}</span>
          </div>
          <div className="mt-0.5 font-mono text-[10px] tabular-nums text-zinc-600">
            (R_a + A_in)/(R_b + B_in) = {p.num.toString()}/{p.den.toString()}
          </div>
        </div>
        <div className="rounded-lg border border-teal-500/15 bg-teal-500/5 p-3">
          <div className="text-[10px] uppercase tracking-wider text-zinc-500">Netting zone volume</div>
          <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-teal-300">
            {fmtNum(Number(matched) / 1e6, 0)} <span className="text-xs font-normal text-zinc-500">USDC</span>
          </div>
          <div className="mt-0.5 text-[10px] text-zinc-600">crosses 1:1, zero slippage</div>
        </div>
        <div className="rounded-lg border border-zinc-800 bg-zinc-900 p-3">
          <div className="text-[10px] uppercase tracking-wider text-zinc-500">Orders in batch</div>
          <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-zinc-200">{batch.orders.length}</div>
          <div className="mt-0.5 text-[10px] text-zinc-600">{buyCount} buys · {sellCount} sells</div>
        </div>
      </div>

      {/* two sides + netting zone */}
      <div className="grid grid-cols-1 gap-3 px-4 py-3 md:grid-cols-[1fr_120px_1fr]">
        {/* buys */}
        <div>
          <div className="mb-1.5 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
            <span>Buys (pay {TOKEN_A.symbol})</span>
            <span className="font-mono tabular-nums text-zinc-500">
              {fmtToken(batch.aIn, 6, 0)} {TOKEN_A.symbol}
            </span>
          </div>
          <div className="flex max-h-64 min-h-40 flex-col gap-1.5 overflow-y-auto pr-1">
            <AnimatePresence initial={false}>
              {buys.map((o) => (
                <OrderRow key={o.id} side={o.side} amountIn={o.amountIn} out={outFor(o.side, o.amountIn)} handle={o.handle} />
              ))}
            </AnimatePresence>
            {buys.length === 0 && (
              <div className="flex h-20 items-center justify-center rounded-lg border border-dashed border-zinc-800 text-xs text-zinc-600">
                waiting for buys…
              </div>
            )}
          </div>
        </div>

        {/* netting zone */}
        <div className="relative flex flex-col items-center justify-center rounded-xl border border-teal-500/20 bg-teal-500/5 px-2 py-3">
          <Scale className="h-4 w-4 text-teal-300" />
          <div className="mt-1 text-center text-[9px] font-semibold uppercase leading-tight tracking-wider text-teal-300">
            Internal
            <br />
            Netting
            <br />
            Zone
          </div>
          <div className="my-2 flex flex-col gap-1" aria-hidden>
            {[0, 1, 2].map((i) => (
              <motion.span
                key={i}
                className="h-1 w-10 rounded-full bg-teal-400/60"
                animate={{ opacity: [0.15, 0.9, 0.15], scaleX: [0.6, 1, 0.6] }}
                transition={{ duration: 1.2, repeat: Infinity, delay: i * 0.3 }}
              />
            ))}
          </div>
          <div className="text-center font-mono text-[10px] tabular-nums text-teal-200/80">1:1 @ P*</div>
        </div>

        {/* sells */}
        <div>
          <div className="mb-1.5 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-rose-400">
            <span>Sells (pay {TOKEN_B.symbol})</span>
            <span className="font-mono tabular-nums text-zinc-500">
              {fmtToken(batch.bIn, 9, 2)} {TOKEN_B.symbol}
            </span>
          </div>
          <div className="flex max-h-64 min-h-40 flex-col gap-1.5 overflow-y-auto pr-1">
            <AnimatePresence initial={false}>
              {sells.map((o) => (
                <OrderRow key={o.id} side={o.side} amountIn={o.amountIn} out={outFor(o.side, o.amountIn)} handle={o.handle} />
              ))}
            </AnimatePresence>
            {sells.length === 0 && (
              <div className="flex h-20 items-center justify-center rounded-lg border border-dashed border-zinc-800 text-xs text-zinc-600">
                waiting for sells…
              </div>
            )}
          </div>
        </div>
      </div>

      {/* net flow to pool */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800 px-4 py-2.5 text-xs">
        <span className="flex items-center gap-1.5 text-zinc-500">
          <Vault className="h-3.5 w-3.5 text-amber-400" />
          Net imbalance routed to AMM reserves:
        </span>
        <span className={`font-mono text-[11px] tabular-nums ${netSide === 0 ? "text-teal-300" : "text-amber-300"}`}>
          {netLabel}
        </span>
        <span className="font-mono text-[10px] tabular-nums text-zinc-600">
          R_a {fmtToken(pool.reserveA, 6, 0)} · R_b {fmtToken(pool.reserveB, 9, 1)} · fee {Number(pool.feeNum) / 100}%
        </span>
      </div>
    </div>
  );
}
