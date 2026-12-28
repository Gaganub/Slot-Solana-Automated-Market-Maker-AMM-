/**
 * MevKiller — the adversarial section.
 *
 * Four attack classes, each struck through on scroll with the reason it
 * cannot exist against a batch. A minimal continuous-AMM comparison and a
 * live stats strip fed by the engine's cumulative counters.
 */
"use client";

import { motion } from "framer-motion";
import { useSlotStore } from "@/lib/slot/store";
import { fmtUsd, fmtNum } from "@/lib/slot/format";

const EASE = [0.16, 1, 0.3, 1] as const;

const ATTACKS = [
  {
    name: "Sandwich attack",
    how: "Bot wraps your order between its own buy and sell, taxing the price impact you create.",
    why: "Your order has no position to wrap — it settles at P* with every other order, impact shared by all.",
  },
  {
    name: "Latency sniping",
    how: "Faster wires hear a price move first and jump the queue to harvest the difference.",
    why: "The batch is sealed at slot close. There is no queue to jump and no price to race toward.",
  },
  {
    name: "Frontrunning",
    how: "Your pending transaction is spotted in the mempool and copied with a higher fee.",
    why: "Batches are aggregated before they clear. A copy of your order changes P* by nothing you can exploit.",
  },
  {
    name: "Backrunning & LVR",
    how: "LPs lose to arbitrageurs rebalancing the pool after every price move (Loss-Versus-Rebalancing).",
    why: "Net-only settlement rebalances once per batch, along the curve — the leak shrinks with the flow.",
  },
];

const COMPARE: Array<[string, string, string]> = [
  ["Execution", "one order at a time", "one batch per slot"],
  ["Price you get", "depends on who came before", "P* — identical for everyone"],
  ["Overlapping flow", "both sides pay the pool twice", "crosses peer-to-peer, zero slippage"],
  ["Sandwich surface", "every trade, always", "none — structurally"],
  ["Latency edge", "the whole game", "irrelevant by construction"],
  ["Ordering", "decides who wins", "provably irrelevant"],
];

export function MevKiller() {
  const stats = useSlotStore((s) => s.snap.stats);

  const matchedPct =
    Number(stats.volumeA) > 0 ? Number(stats.matchedA) / Number(stats.volumeA) : 0;

  const LIVE = [
    { label: "batches cleared", value: fmtNum(stats.batchesCleared, 0) },
    { label: "flow crossed P2P", value: `${(matchedPct * 100).toFixed(1)}%` },
    { label: "MEV prevented", value: fmtUsd(stats.mevPrevented) },
    { label: "LVR saved (est.)", value: fmtUsd(stats.lvrSaved) },
  ];

  return (
    <section id="mev" className="relative scroll-mt-20 border-t border-zinc-800/70">
      {/* faint red tension backdrop */}
      <div
        className="absolute inset-0 bg-[radial-gradient(50%_40%_at_50%_20%,rgba(251,113,133,0.045),transparent_70%)]"
        aria-hidden
      />
      <div className="relative mx-auto max-w-6xl px-5 py-24">
        <motion.div
          initial={{ opacity: 0, y: 18 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-80px" }}
          transition={{ duration: 0.6, ease: EASE }}
        >
          <div className="font-mono text-[10px] uppercase tracking-[0.3em] text-rose-400">
            adversarial analysis
          </div>
          <h2 className="mt-3 text-4xl font-semibold tracking-tight text-zinc-50 sm:text-5xl">
            MEV, deleted
            <span className="text-zinc-500"> by construction.</span>
          </h2>
          <p className="mt-5 max-w-xl text-[15px] leading-relaxed text-zinc-400">
            MEV is an artifact of ordering. Remove ordering and there is
            nothing left to extract. Every attack below requires a position
            in a sequence — a batch has none.
          </p>
        </motion.div>

        {/* attacks */}
        <div className="mt-14 divide-y divide-zinc-800/80 border-y border-zinc-800/80">
          {ATTACKS.map((a, i) => (
            <motion.div
              key={a.name}
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: "-40px" }}
              transition={{ duration: 0.5, delay: i * 0.06, ease: EASE }}
              className="group grid gap-2 py-6 md:grid-cols-[minmax(0,300px)_minmax(0,1fr)_minmax(0,260px)] md:gap-8"
            >
              <div>
                {/* struck-through name — the line sweeps on scroll */}
                <span className="relative inline-block text-lg font-semibold tracking-tight text-zinc-300">
                  {a.name}
                  <motion.span
                    className="absolute left-0 top-1/2 h-[1.5px] w-full origin-left bg-rose-400/80"
                    initial={{ scaleX: 0 }}
                    whileInView={{ scaleX: 1 }}
                    viewport={{ once: true, margin: "-40px" }}
                    transition={{ duration: 0.45, delay: 0.25 + i * 0.06, ease: EASE }}
                  />
                </span>
                <p className="mt-1.5 text-xs leading-relaxed text-zinc-600">{a.how}</p>
              </div>
              <p className="self-center text-[13px] leading-relaxed text-zinc-400">{a.why}</p>
              <div className="flex items-center gap-2.5 md:justify-end">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-3 py-1 font-mono text-[10px] uppercase tracking-[0.18em] text-emerald-300">
                  <span className="h-1 w-1 rounded-full bg-emerald-400" />
                  impossible
                </span>
              </div>
            </motion.div>
          ))}
        </div>

        {/* comparison */}
        <div className="mt-20 grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: "-80px" }}
            transition={{ duration: 0.6, ease: EASE }}
          >
            <h3 className="text-2xl font-semibold tracking-tight text-zinc-50">
              Order #4,217 doesn&rsquo;t matter.
            </h3>
            <h3 className="text-2xl font-semibold tracking-tight text-zinc-500">
              Neither does yours.
            </h3>
            <p className="mt-4 max-w-sm text-[13px] leading-relaxed text-zinc-500">
              Submit in the first millisecond or the last — the batch treats
              you identically. Two permutations of the same order set produce
              byte-identical settlement. That is the definition of fair.
            </p>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 18 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: "-80px" }}
            transition={{ duration: 0.6, delay: 0.1, ease: EASE }}
            className="overflow-hidden rounded-2xl border border-zinc-800"
          >
            <div className="grid grid-cols-[minmax(0,0.9fr)_minmax(0,1fr)_minmax(0,1.2fr)] border-b border-zinc-800 bg-zinc-900/60 px-4 py-2.5 font-mono text-[9px] uppercase tracking-[0.18em] text-zinc-500">
              <span />
              <span>continuous AMM</span>
              <span className="text-emerald-400">slot</span>
            </div>
            {COMPARE.map(([k, a, b], i) => (
              <div
                key={k}
                className={`grid grid-cols-[minmax(0,0.9fr)_minmax(0,1fr)_minmax(0,1.2fr)] gap-2 px-4 py-3 text-[12px] ${
                  i % 2 === 0 ? "bg-zinc-950/40" : ""
                }`}
              >
                <span className="text-zinc-500">{k}</span>
                <span className="text-zinc-600 line-through decoration-zinc-700">{a}</span>
                <span className="font-medium text-zinc-200">{b}</span>
              </div>
            ))}
          </motion.div>
        </div>

        {/* live stats */}
        <motion.div
          initial={{ opacity: 0, y: 18 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-60px" }}
          transition={{ duration: 0.6, ease: EASE }}
          className="mt-20"
        >
          <div className="mb-4 flex items-center gap-2.5">
            <span className="live-dot h-1.5 w-1.5 rounded-full bg-emerald-400" />
            <span className="font-mono text-[10px] uppercase tracking-[0.25em] text-zinc-500">
              cumulative · live simulation
            </span>
          </div>
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-800 lg:grid-cols-4">
            {LIVE.map((s) => (
              <div key={s.label} className="bg-zinc-950/80 px-6 py-7">
                <div className="font-mono text-2xl font-semibold tabular-nums tracking-tight text-zinc-50 sm:text-3xl">
                  {s.value}
                </div>
                <div className="mt-1.5 font-mono text-[10px] uppercase tracking-[0.2em] text-zinc-500">
                  {s.label}
                </div>
              </div>
            ))}
          </div>
        </motion.div>
      </div>
    </section>
  );
}
