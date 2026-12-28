/**
 * Hero — the opening statement.
 *
 * Giant type declares the thesis; the SlotStrip proves it live, running
 * the real engine (the same market you trade when you enter). CTAs route
 * through the view store: gate for new visitors, direct wipe for those
 * with a session wallet.
 */
"use client";

import { motion } from "framer-motion";
import { ArrowRight, ShieldCheck } from "lucide-react";
import { SlotStrip } from "@/components/landing/SlotStrip";
import { useViewStore } from "@/store/view";

const EASE = [0.16, 1, 0.3, 1] as const;

export function Hero() {
  const enter = useViewStore((s) => s.enter);

  return (
    <section className="relative overflow-hidden">
      {/* backdrop: blueprint grid + emerald glow */}
      <div className="bg-grid-faint absolute inset-0" aria-hidden />
      <div
        className="absolute inset-x-0 top-0 h-[480px] bg-[radial-gradient(60%_60%_at_50%_0%,rgba(52,211,153,0.09),transparent_70%)]"
        aria-hidden
      />

      <div className="relative mx-auto max-w-6xl px-5 pb-20 pt-16 sm:pt-24">
        {/* live badge */}
        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, ease: EASE }}
          className="mb-8 inline-flex items-center gap-2.5 rounded-full border border-zinc-800 bg-zinc-900/60 py-1.5 pl-3 pr-4 backdrop-blur"
        >
          <span className="live-dot h-1.5 w-1.5 rounded-full bg-emerald-400" />
          <span className="font-mono text-[10px] uppercase tracking-[0.25em] text-zinc-400">
            batch-clearing AMM · synchronized to Solana 400ms slots
          </span>
        </motion.div>

        {/* headline */}
        <h1 className="max-w-4xl text-[clamp(2.9rem,8.5vw,7rem)] font-semibold leading-[0.98] tracking-[-0.045em] text-zinc-50">
          <motion.span
            className="block"
            initial={{ opacity: 0, y: 26 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.7, delay: 0.08, ease: EASE }}
          >
            One price
          </motion.span>
          <motion.span
            className="block text-zinc-500"
            initial={{ opacity: 0, y: 26 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.7, delay: 0.18, ease: EASE }}
          >
            per <span className="text-emerald-400">slot.</span>
          </motion.span>
        </h1>

        {/* subline */}
        <motion.p
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, delay: 0.3, ease: EASE }}
          className="mt-7 max-w-xl text-base leading-relaxed text-zinc-400 sm:text-lg"
        >
          Slot replaces continuous order flow with batch clearing. Orders in a
          slot cross peer-to-peer at one uniform price — so sandwich attacks,
          frontrunning and latency games are not fought off. They are
          <span className="text-zinc-200"> mathematically impossible</span>.
        </motion.p>

        {/* CTAs */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, delay: 0.42, ease: EASE }}
          className="mt-9 flex flex-wrap items-center gap-3.5"
        >
          <button
            onClick={enter}
            className="glow-emerald group inline-flex items-center gap-2.5 rounded-xl bg-emerald-400 px-6 py-3.5 text-sm font-semibold text-zinc-950 transition-all active:scale-[0.98]"
          >
            Enter the exchange
            <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-1" />
          </button>
          <a
            href="#mechanics"
            className="inline-flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900/50 px-6 py-3.5 text-sm font-medium text-zinc-300 backdrop-blur transition-colors hover:border-zinc-700 hover:text-zinc-100"
          >
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            How MEV dies
          </a>
        </motion.div>

        {/* live market strip */}
        <motion.div
          initial={{ opacity: 0, y: 28 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8, delay: 0.55, ease: EASE }}
          className="mt-14"
        >
          <SlotStrip />
          <p className="mt-3 font-mono text-[10px] text-zinc-600">
            ↑ this strip is the live simulation — the same market you trade
            after entering. no mocks, no loops.
          </p>
        </motion.div>
      </div>
    </section>
  );
}
