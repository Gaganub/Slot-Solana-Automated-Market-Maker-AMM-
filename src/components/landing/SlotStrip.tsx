/**
 * SlotStrip — the hero's live visual. The product in one glance:
 *
 *   [sealed][sealed][sealed][  accumulating slot  ]
 *
 * Sealed cells show the last clearing prices with a direction bar.
 * The active cell fills with order ticks (buys → emerald from the
 * right, sells → rose from the left) while the batch accumulates.
 * A rAF-driven progress bar and countdown run underneath, reading
 * the engine directly (bypassing React) for 60fps smoothness.
 */
"use client";

import { useEffect, useRef } from "react";
import { motion } from "framer-motion";
import { useSlotStore, getEngine } from "@/lib/slot/store";
import { fmtPrice } from "@/lib/slot/format";
import type { LiveOrder } from "@/lib/slot/types";

/** Deterministic 0..1 scatter from an order id (no hydration drift). */
function hash01(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 1000;
}

const MAX_TICKS = 16;

function OrderTicks({ orders }: { orders: LiveOrder[] }) {
  const shown = orders.slice(-MAX_TICKS);
  return (
    <div className="relative h-full w-full">
      {shown.map((o) => {
        const x = 8 + hash01(o.id) * 84; // %
        const y = 10 + hash01(o.id + ":y") * 70; // %
        return (
          <motion.span
            key={o.id}
            initial={{ scale: 0, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ duration: 0.22, ease: "easeOut" }}
            className={`absolute h-1.5 w-1.5 rounded-full ${
              o.side === "buy"
                ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]"
                : "bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.9)]"
            } ${o.isUser ? "ring-2 ring-white/70" : ""}`}
            style={{ left: `${x}%`, top: `${y}%` }}
          />
        );
      })}
      {orders.length > MAX_TICKS && (
        <span className="absolute bottom-0 right-0 font-mono text-[9px] text-zinc-500">
          +{orders.length - MAX_TICKS}
        </span>
      )}
    </div>
  );
}

export function SlotStrip() {
  const snap = useSlotStore((s) => s.snap);
  const barRef = useRef<HTMLDivElement>(null);
  const labelRef = useRef<HTMLSpanElement>(null);

  // 60fps progress + countdown, engine-direct, bypassing React state.
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const p = Math.min(1, getEngine().progress);
      if (barRef.current) barRef.current.style.width = `${(p * 100).toFixed(1)}%`;
      if (labelRef.current) {
        const remaining = Math.max(0, getEngine().slotLenMs * (1 - p));
        labelRef.current.textContent = `T−${Math.round(remaining)}ms`;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const history = snap.history.slice(-7);
  const orders = snap.batch.orders;

  // Pressure split for the active cell: buy flow (A-value) vs sell flow
  // converted to A-value at the pool price.
  const sellValueA = Number(snap.batch.bIn) * snap.poolPrice;
  const buyValueA = Number(snap.batch.aIn);
  const total = buyValueA + sellValueA;
  const buyShare = total > 0 ? (buyValueA / total) * 100 : 50;

  return (
    <div className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/40 backdrop-blur">
      {/* header */}
      <div className="flex items-center justify-between border-b border-zinc-800/80 px-4 py-2.5">
        <div className="flex items-center gap-2.5">
          <span className="live-dot h-1.5 w-1.5 rounded-full bg-emerald-400" />
          <span className="font-mono text-[10px] uppercase tracking-[0.25em] text-zinc-400">
            live · SOL / USDC
          </span>
        </div>
        <div className="flex items-center gap-3">
          <span className="hidden font-mono text-[10px] text-zinc-600 sm:inline">
            batch #{snap.slot.toLocaleString("en-US")} · {orders.length} orders
          </span>
          <span
            ref={labelRef}
            className="font-mono text-xs font-semibold tabular-nums text-emerald-400"
          >
            T−0ms
          </span>
        </div>
      </div>

      {/* strip */}
      <div className="mask-fade-x flex h-36 items-stretch gap-1.5 overflow-hidden px-3 py-3">
        {history.map((h) => {
          const up = h.poolPriceAfter >= h.poolPriceBefore;
          const flat = h.poolPriceAfter === h.poolPriceBefore;
          const netShare = Math.min(
            1,
            Number(h.netA < 0n ? -h.netA : h.netA) /
              (Number(h.matchedA) + Number(h.netA < 0n ? -h.netA : h.netA) + 1),
          );
          return (
            <div
              key={h.slot}
              className="relative flex w-12 shrink-0 flex-col justify-between rounded-lg border border-zinc-800/80 bg-zinc-950/60 p-1.5"
              title={`Batch #${h.slot} — cleared at P* ${fmtPrice(h.price)}`}
            >
              <span className="font-mono text-[9px] tabular-nums leading-none text-zinc-400">
                {fmtPrice(h.price, 1)}
              </span>
              <div className="flex h-full items-end pt-1">
                <div
                  className={`w-full rounded-sm ${
                    flat ? "bg-zinc-700" : up ? "bg-emerald-400/50" : "bg-rose-400/50"
                  }`}
                  style={{ height: `${Math.max(8, netShare * 100)}%` }}
                />
              </div>
            </div>
          );
        })}

        {/* active slot */}
        <motion.div
          key={snap.slot}
          initial={{ boxShadow: "0 0 0px rgba(52,211,153,0.0)" }}
          animate={{ boxShadow: "0 0 24px rgba(52,211,153,0.25)" }}
          transition={{ duration: 0.9, ease: "easeOut" }}
          className="relative min-w-24 flex-1 rounded-lg border border-emerald-400/40 bg-emerald-400/[0.04]"
        >
          <div className="absolute left-2 top-1.5 font-mono text-[9px] uppercase tracking-wider text-emerald-400/90">
            accumulating
          </div>
          <div className="absolute inset-0 pt-5">
            <OrderTicks orders={orders} />
          </div>
          {/* pressure split */}
          <div className="absolute inset-x-2 bottom-1.5 flex h-1 gap-px overflow-hidden rounded-full">
            <div className="bg-rose-400/70" style={{ width: `${100 - buyShare}%` }} />
            <div className="bg-emerald-400/70" style={{ width: `${buyShare}%` }} />
          </div>
        </motion.div>
      </div>

      {/* 400ms progress */}
      <div className="h-0.5 w-full bg-zinc-800">
        <div
          ref={barRef}
          className="h-full bg-gradient-to-r from-emerald-500 to-emerald-300"
          style={{ width: "0%" }}
        />
      </div>
    </div>
  );
}
