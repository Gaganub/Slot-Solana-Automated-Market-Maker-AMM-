/**
 * Mechanics — how a slot clears.
 *
 * Left: the four phases inside one 400ms slot, on a scroll-drawn timeline.
 * Right: the closed-form clearing price with term annotations, and the
 * three clearing regimes (balanced / net buy / net sell) as mini diagrams.
 */
"use client";

import { useRef } from "react";
import { motion, useScroll, useSpring } from "framer-motion";
import { ArrowDownToLine, Lock, Sigma, ArrowLeftRight } from "lucide-react";

const EASE = [0.16, 1, 0.3, 1] as const;

const PHASES = [
  {
    icon: ArrowDownToLine,
    t: "T+000ms",
    title: "Accumulate",
    body: "Orders stream in and lock into the slot's batch vault. Size, side and slippage guard — nothing else matters.",
  },
  {
    icon: Lock,
    t: "T+400ms",
    title: "Seal",
    body: "The slot closes. The batch is frozen — no order can join, leave, or be reordered. Sequencing rights cease to exist.",
  },
  {
    icon: Sigma,
    t: "T+402ms",
    title: "Clear",
    body: "A crank submits one transaction. The closed-form price P* falls out of the constant-product invariant — no iterations, no oracles.",
  },
  {
    icon: ArrowLeftRight,
    t: "T+404ms",
    title: "Net & settle",
    body: "Overlapping flow crosses peer-to-peer. Only the net imbalance touches the pool reserves. Everyone claims at P*.",
  },
];

const CASES = [
  {
    title: "Balanced flow",
    condition: "A_in · R_b = B_in · R_a",
    body: "Buyers and sellers fully cross. Reserves do not move one atom — 100% of volume settles P2P at the pool price.",
    buy: 50,
    sell: 50,
    pool: "0%",
  },
  {
    title: "Net buy pressure",
    condition: "A_in · R_b > B_in · R_a",
    body: "Sellers fill completely; the surplus bid reaches into the pool. Price steps up along the curve to P*.",
    buy: 72,
    sell: 28,
    pool: "+44%",
  },
  {
    title: "Net sell pressure",
    condition: "A_in · R_b < B_in · R_a",
    body: "Buyers fill completely; the surplus offer is absorbed by the pool. Price steps down along the curve to P*.",
    buy: 30,
    sell: 70,
    pool: "−40%",
  },
];

/** A tiny colored term in the formula. */
function Term({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={className}>{children}</span>;
}

export function Mechanics() {
  const lineRef = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({
    target: lineRef,
    offset: ["start 0.85", "end 0.45"],
  });
  const lineScale = useSpring(scrollYProgress, { stiffness: 90, damping: 24 });

  return (
    <section id="mechanics" className="relative scroll-mt-20 border-t border-zinc-800/70">
      <div className="mx-auto max-w-6xl px-5 py-24">
        {/* section head */}
        <motion.div
          initial={{ opacity: 0, y: 18 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-80px" }}
          transition={{ duration: 0.6, ease: EASE }}
        >
          <div className="font-mono text-[10px] uppercase tracking-[0.3em] text-emerald-400">
            mechanics
          </div>
          <h2 className="mt-3 max-w-2xl text-4xl font-semibold tracking-tight text-zinc-50 sm:text-5xl">
            Four hundred milliseconds,
            <br />
            <span className="text-zinc-500">end to end.</span>
          </h2>
        </motion.div>

        {/* pipeline timeline */}
        <div ref={lineRef} className="relative mt-14">
          <div className="absolute left-0 right-0 top-[26px] hidden h-px bg-zinc-800 lg:block" aria-hidden>
            <motion.div
              className="h-full origin-left bg-gradient-to-r from-emerald-500 to-emerald-300"
              style={{ scaleX: lineScale }}
            />
          </div>
          <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4 lg:gap-6">
            {PHASES.map((p, i) => (
              <motion.div
                key={p.title}
                initial={{ opacity: 0, y: 22 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: "-60px" }}
                transition={{ duration: 0.55, delay: i * 0.1, ease: EASE }}
                className="relative"
              >
                <div className="flex items-center gap-3">
                  <span className="z-10 flex h-[52px] w-[52px] items-center justify-center rounded-2xl border border-zinc-800 bg-zinc-950">
                    <p.icon className="h-5 w-5 text-emerald-400" strokeWidth={1.75} />
                  </span>
                  <span className="font-mono text-[10px] tabular-nums tracking-wider text-zinc-600">
                    {p.t}
                  </span>
                </div>
                <h3 className="mt-4 text-lg font-semibold tracking-tight text-zinc-100">
                  {p.title}
                </h3>
                <p className="mt-2 text-[13px] leading-relaxed text-zinc-500">{p.body}</p>
              </motion.div>
            ))}
          </div>
        </div>

        {/* the math */}
        <div className="mt-28 grid items-start gap-12 lg:grid-cols-[1fr_1.1fr]">
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: "-80px" }}
            transition={{ duration: 0.6, ease: EASE }}
          >
            <div className="font-mono text-[10px] uppercase tracking-[0.3em] text-emerald-400">
              the whole engine
            </div>
            <h2 className="mt-3 text-4xl font-semibold tracking-tight text-zinc-50 sm:text-5xl">
              One closed-form price.
            </h2>
            <p className="mt-5 max-w-md text-[15px] leading-relaxed text-zinc-400">
              Add the batch flow to the reserves, let the constant-product
              invariant do the rest. The marginal price of that combined pool
              <span className="text-zinc-200"> is</span> the uniform clearing
              price — every trader, every size, every position in the queue.
            </p>
            <p className="mt-4 max-w-md text-[13px] leading-relaxed text-zinc-500">
              No iteration loops, no price oracle, no last look, no pro-rata
              lottery. Computed once in u128 fixed-point on-chain, identical
              for everyone, verifiable by anyone.
            </p>
          </motion.div>

          {/* formula card */}
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: "-80px" }}
            transition={{ duration: 0.7, delay: 0.1, ease: EASE }}
            className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-8 backdrop-blur"
          >
            <div className="flex items-center justify-center gap-4 font-mono text-3xl sm:text-4xl">
              <span className="text-zinc-100">P*</span>
              <span className="text-zinc-600">=</span>
              <span className="inline-flex flex-col items-center gap-2">
                <span className="flex items-baseline gap-2 px-1">
                  <Term className="text-sky-300">
                    R<sub className="text-sm">a</sub>
                  </Term>
                  <span className="text-zinc-600">+</span>
                  <Term className="text-emerald-400">
                    A<sub className="text-sm">in</sub>
                  </Term>
                </span>
                <span className="h-px w-full bg-zinc-700" />
                <span className="flex items-baseline gap-2 px-1">
                  <Term className="text-sky-300">
                    R<sub className="text-sm">b</sub>
                  </Term>
                  <span className="text-zinc-600">+</span>
                  <Term className="text-rose-400">
                    B<sub className="text-sm">in</sub>
                  </Term>
                </span>
              </span>
            </div>

            <div className="mt-7 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-zinc-800 pt-5 font-mono text-[11px] leading-relaxed">
              <div className="flex items-baseline gap-2">
                <Term className="text-sky-300">R</Term>
                <span className="text-zinc-500">pool reserves, pre-batch</span>
              </div>
              <div className="flex items-baseline gap-2">
                <Term className="text-emerald-400">A_in</Term>
                <span className="text-zinc-500">USDC deposited by buyers</span>
              </div>
              <div className="flex items-baseline gap-2">
                <Term className="text-rose-400">B_in</Term>
                <span className="text-zinc-500">SOL deposited by sellers</span>
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-zinc-200">P*</span>
                <span className="text-zinc-500">USDC per SOL, same for all</span>
              </div>
            </div>
          </motion.div>
        </div>

        {/* three regimes */}
        <div className="mt-14 grid gap-4 md:grid-cols-3">
          {CASES.map((c, i) => (
            <motion.div
              key={c.title}
              initial={{ opacity: 0, y: 22 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: "-60px" }}
              transition={{ duration: 0.55, delay: i * 0.09, ease: EASE }}
              className="group rounded-2xl border border-zinc-800 bg-zinc-900/30 p-6 transition-colors hover:border-zinc-700"
            >
              <div className="flex items-baseline justify-between">
                <h3 className="text-base font-semibold tracking-tight text-zinc-100">{c.title}</h3>
                <span className="font-mono text-[10px] text-emerald-400/90">{c.pool}</span>
              </div>
              <div className="mt-1 font-mono text-[10px] text-zinc-600">{c.condition}</div>

              {/* flow diagram */}
              <div className="mt-5 flex items-end gap-1.5">
                <div className="flex h-16 flex-1 flex-col justify-end gap-1">
                  <div
                    className="w-full rounded-sm bg-rose-400/60 transition-all duration-500"
                    style={{ height: `${c.sell}%` }}
                  />
                  <div className="font-mono text-[9px] uppercase tracking-wider text-zinc-600">
                    sellers
                  </div>
                </div>
                <div className="mb-4 h-px w-5 bg-zinc-700" />
                <div className="flex h-16 flex-1 flex-col justify-end gap-1">
                  <div
                    className="w-full rounded-sm bg-emerald-400/60 transition-all duration-500"
                    style={{ height: `${c.buy}%` }}
                  />
                  <div className="font-mono text-[9px] uppercase tracking-wider text-zinc-600">
                    buyers
                  </div>
                </div>
                <div className="mb-4 h-px w-5 bg-zinc-700" />
                <div className="flex h-16 w-14 flex-col justify-end gap-1">
                  <div className="flex h-[52%] items-center justify-center rounded-md border border-zinc-700 bg-zinc-800/80 font-mono text-[9px] text-zinc-400">
                    pool
                  </div>
                  <div className="font-mono text-[9px] uppercase tracking-wider text-zinc-600">
                    net
                  </div>
                </div>
              </div>

              <p className="mt-4 text-[13px] leading-relaxed text-zinc-500">{c.body}</p>
            </motion.div>
          ))}
        </div>
      </div>
    </section>
  );
}
