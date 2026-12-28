/**
 * SlotProgress — the live slot timer.
 *
 * Simulation: a circular 400ms ring read straight from the engine via rAF
 * (bypassing React state) so the animation is smooth at 60fps.
 * Real wallets: the ring keeps running as ambience, and a subtle mono
 * "devnet slot N" badge (fed by ChainPanel's 1s chain poll via chainStore)
 * sits right under it.
 */
"use client";

import { useEffect, useRef, useState } from "react";
import { useViewStore } from "@/store/view";
import { useChainStore } from "@/lib/slot/chainStore";
import { getEngine } from "@/lib/slot/store";

export function SlotProgress({ size = 88, stroke = 7 }: { size?: number; stroke?: number }) {
  const ringRef = useRef<SVGCircleElement>(null);
  const labelRef = useRef<HTMLSpanElement>(null);
  const [flash, setFlash] = useState(false);
  const wallet = useViewStore((s) => s.wallet);
  const chainSlot = useChainStore((s) => s.slot);
  const isReal = !!wallet && !wallet.guest;

  useEffect(() => {
    const engine = getEngine();
    const r = (size - stroke) / 2;
    const circ = 2 * Math.PI * r;
    let raf = 0;
    let wasNearZero = true;

    const tick = () => {
      const p = Math.min(1, engine.progress);
      const ring = ringRef.current;
      if (ring) {
        ring.style.strokeDasharray = `${circ}`;
        ring.style.strokeDashoffset = `${circ * (1 - p)}`;
      }
      const label = labelRef.current;
      if (label) {
        const remaining = Math.max(0, engine.slotLenMs * (1 - p));
        label.textContent = `${Math.round(remaining)}ms`;
      }
      // Trigger a brief flash on each slot rollover (p wraps to ~0).
      const nearZero = p < 0.12;
      if (nearZero && !wasNearZero) setFlash(true);
      if (!nearZero && wasNearZero) setFlash(false);
      wasNearZero = nearZero;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [size, stroke]);

  const r = (size - stroke) / 2;

  const ring = (
    <div
      className={`relative shrink-0 rounded-full transition-shadow duration-300 ${
        flash ? "shadow-[0_0_24px_-4px_rgba(52,211,153,0.7)]" : "shadow-none"
      }`}
      style={{ width: size, height: size }}
      role="timer"
      aria-label="Current slot batch countdown"
    >
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="rgba(255,255,255,0.08)"
          strokeWidth={stroke}
        />
        <circle
          ref={ringRef}
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="#34d399"
          strokeWidth={stroke}
          strokeLinecap="round"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span ref={labelRef} className="font-mono text-sm font-semibold tabular-nums text-zinc-100">
          0ms
        </span>
        <span className="text-[9px] uppercase tracking-wider text-zinc-500">slot</span>
      </div>
    </div>
  );

  if (!isReal) return ring;

  return (
    <div className="flex shrink-0 flex-col items-center gap-1">
      {ring}
      <span
        className="whitespace-nowrap rounded-full border border-emerald-400/25 bg-emerald-400/10 px-1.5 py-px font-mono text-[9px] leading-4 tabular-nums text-emerald-300/90"
        title="Live Solana devnet slot (processed commitment)"
      >
        devnet slot {chainSlot !== null ? chainSlot.toLocaleString("en-US") : "…"}
      </span>
    </div>
  );
}
