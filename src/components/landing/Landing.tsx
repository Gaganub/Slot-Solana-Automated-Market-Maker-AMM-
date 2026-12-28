/**
 * Landing — the full product overview.
 *
 * Nav (wordmark + anchors + enter) → Hero (live strip) → Mechanics
 * (pipeline + math) → MevKiller (attacks + comparison + live stats)
 * → closing CTA → footer. Every CTA routes through the view store:
 * session wallet present = instant wipe, otherwise the connect gate.
 */
"use client";

import { motion } from "framer-motion";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import { Hero } from "@/components/landing/Hero";
import { Mechanics } from "@/components/landing/Mechanics";
import { MevKiller } from "@/components/landing/MevKiller";
import { useViewStore } from "@/store/view";

const EASE = [0.16, 1, 0.3, 1] as const;

/** Slot wordmark — a batch block splitting into a uniform fill. */
function Wordmark({ onClick }: { onClick?: () => void }) {
  return (
    <button
      onClick={onClick}
      className="group flex items-center gap-2.5"
      aria-label="Slot — back to top"
    >
      <span className="relative flex h-7 w-7 items-center justify-center overflow-hidden rounded-md border border-emerald-400/50 bg-emerald-400/10">
        <span className="absolute inset-x-0 top-0 h-[2px] bg-emerald-400 transition-transform duration-500 group-hover:translate-y-[24px]" />
        <span className="h-2 w-2 rounded-[2px] bg-emerald-400 transition-all duration-500 group-hover:scale-[1.8] group-hover:rounded-full" />
      </span>
      <span className="text-[15px] font-bold tracking-tight text-zinc-50">
        Slot
        <span className="ml-1.5 hidden font-mono text-[9px] font-normal uppercase tracking-[0.22em] text-zinc-500 sm:inline">
          amm
        </span>
      </span>
    </button>
  );
}

export function Landing() {
  const enter = useViewStore((s) => s.enter);
  const wallet = useViewStore((s) => s.wallet);

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 antialiased">
      {/* nav */}
      <header className="fixed inset-x-0 top-0 z-50 border-b border-zinc-800/60 bg-zinc-950/75 backdrop-blur-md">
        <nav className="mx-auto flex h-14 max-w-6xl items-center justify-between px-5">
          <Wordmark />
          <div className="hidden items-center gap-7 font-mono text-[11px] uppercase tracking-[0.18em] text-zinc-500 md:flex">
            <a href="#mechanics" className="transition-colors hover:text-zinc-200">
              Mechanics
            </a>
            <a href="#mev" className="transition-colors hover:text-zinc-200">
              Adversary
            </a>
          </div>
          <button
            onClick={enter}
            className="group inline-flex items-center gap-2 rounded-lg bg-emerald-400 px-4 py-2 text-[13px] font-semibold text-zinc-950 transition-all hover:bg-emerald-300 active:scale-[0.97]"
          >
            {wallet ? "Back to the exchange" : "Get in"}
            <ArrowUpRight className="h-3.5 w-3.5 transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
          </button>
        </nav>
      </header>

      <main>
        <Hero />
        <Mechanics />
        <MevKiller />

        {/* closing CTA */}
        <section className="relative overflow-hidden border-t border-zinc-800/70">
          <div className="bg-grid-faint absolute inset-0" aria-hidden />
          <div
            className="absolute inset-x-0 bottom-0 h-[360px] bg-[radial-gradient(55%_70%_at_50%_100%,rgba(52,211,153,0.1),transparent_70%)]"
            aria-hidden
          />
          <div className="relative mx-auto max-w-6xl px-5 py-32 text-center">
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: "-80px" }}
              transition={{ duration: 0.65, ease: EASE }}
            >
              <div className="font-mono text-[10px] uppercase tracking-[0.3em] text-emerald-400">
                the market never pauses
              </div>
              <h2 className="mx-auto mt-4 max-w-3xl text-[clamp(2.2rem,5.5vw,4.2rem)] font-semibold leading-[1.02] tracking-[-0.035em] text-zinc-50">
                A new batch opens every
                <span className="text-emerald-400"> 400 milliseconds.</span>
              </h2>
              <p className="mx-auto mt-5 max-w-md text-[15px] leading-relaxed text-zinc-400">
                Take a slot for a spin — place an order, watch the batch seal,
                and see your fill priced identically to everyone else&rsquo;s.
              </p>
              <div className="mt-10">
                <button
                  onClick={enter}
                  className="glow-emerald group inline-flex items-center gap-2.5 rounded-xl bg-emerald-400 px-8 py-4 text-sm font-semibold text-zinc-950 transition-all active:scale-[0.98]"
                >
                  Enter the exchange
                  <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-1" />
                </button>
              </div>
            </motion.div>
          </div>
        </section>
      </main>

      {/* footer */}
      <footer className="border-t border-zinc-800/70 bg-zinc-950">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-3 px-5 py-8 font-mono text-[10px] text-zinc-600 sm:flex-row sm:items-center">
          <div className="flex items-center gap-4">
            <Wordmark />
            <span className="hidden sm:inline">·</span>
            <span>uniform-price batch clearing</span>
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
            <span>P* = (R_a + A_in) / (R_b + B_in)</span>
            <span>·</span>
            <span>Anchor program + crank in /slot-amm</span>
            <span>·</span>
            <span>demo simulation — no real funds</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
