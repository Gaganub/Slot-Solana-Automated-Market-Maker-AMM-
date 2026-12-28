/**
 * MevMetricCounter — the "MEV Killer" headline metrics.
 *
 *  1. Total Toxic MEV Prevented  — value sandwich/frontrun bots would have
 *     extracted from this flow under sequential execution (simulated).
 *  2. LP Capital Saved (LVR)     — adverse-selection exposure avoided because
 *     crossed volume never touches the pool reserves (simulated).
 *  3. Batch Efficiency           — share of flow that crossed peer-to-peer
 *     at P* with zero pool slippage.
 */
"use client";

import { useEffect, useRef, useState } from "react";
import { ShieldOff, Landmark, Percent } from "lucide-react";
import { useSlotStore } from "@/lib/slot/store";
import { fmtUsd, fmtNum } from "@/lib/slot/format";
import type { BatchResult } from "@/lib/slot/types";

/** Smooth count-up animation toward the target value. */
function useCountUp(target: number, duration = 500): number {
  const [value, setValue] = useState(target);
  const currentRef = useRef(target);
  useEffect(() => {
    const from = currentRef.current;
    const delta = target - from;
    if (Math.abs(delta) < 0.005) {
      // Visually identical — update the ref only; avoids sync setState in effect.
      currentRef.current = target;
      return;
    }
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const v = from + delta * eased;
      currentRef.current = v;
      setValue(v);
      if (t < 1) raf = requestAnimationFrame(step);
      else currentRef.current = target;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);
  return value;
}

function Sparkline({ data, color }: { data: number[]; color: string }) {
  if (data.length < 2) return <div className="h-6" />;
  const max = Math.max(...data, 1e-9);
  return (
    <div className="flex h-6 items-end gap-[2px]" aria-hidden>
      {data.map((v, i) => (
        <div
          key={i}
          className="w-[4px] rounded-sm"
          style={{
            height: `${Math.max(8, (v / max) * 100)}%`,
            backgroundColor: color,
            opacity: 0.25 + (0.75 * i) / data.length,
          }}
        />
      ))}
    </div>
  );
}

function MetricCard({
  icon,
  label,
  value,
  sub,
  spark,
  sparkColor,
  accent,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  sub: string;
  spark: number[];
  sparkColor: string;
  accent: string;
}) {
  return (
    <div className="relative overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
      <div className={`absolute inset-x-0 top-0 h-px ${accent}`} />
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
            {icon}
            <span className="truncate">{label}</span>
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-zinc-50">{value}</div>
          <div className="mt-0.5 text-[11px] text-zinc-500">{sub}</div>
        </div>
        <div className="shrink-0 pt-1">
          <Sparkline data={spark} color={sparkColor} />
        </div>
      </div>
    </div>
  );
}

export function MevMetricCounter() {
  const stats = useSlotStore((s) => s.snap.stats);
  const history = useSlotStore((s) => s.snap.history);

  const mev = useCountUp(stats.mevPrevented);
  const lvr = useCountUp(stats.lvrSaved);

  const recent = history.slice(-24, -1);
  const efficiency =
    stats.volumeA > 0n ? Number(stats.matchedA) / Number(stats.volumeA) : 0;
  const effSeries = recent.map((h: BatchResult) => {
    const total = Number(h.matchedA) + Math.abs(Number(h.netA));
    return total > 0 ? Number(h.matchedA) / total : 0;
  });
  const last = history[history.length - 1];

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <MetricCard
        icon={<ShieldOff className="h-3.5 w-3.5 text-emerald-400" />}
        label="Toxic MEV Prevented"
        value={fmtUsd(mev)}
        sub={`${fmtNum(stats.ordersCleared)} orders · simulated vs sequential AMM`}
        spark={recent.map((h) => h.mevPrevented)}
        sparkColor="#34d399"
        accent="bg-gradient-to-r from-emerald-500/60 to-transparent"
      />
      <MetricCard
        icon={<Landmark className="h-3.5 w-3.5 text-amber-400" />}
        label="LP Capital Saved (LVR)"
        value={fmtUsd(lvr)}
        sub={`net-flow-only execution · simulated`}
        spark={recent.map((h) => h.lvrSaved)}
        sparkColor="#fbbf24"
        accent="bg-gradient-to-r from-amber-500/60 to-transparent"
      />
      <MetricCard
        icon={<Percent className="h-3.5 w-3.5 text-teal-400" />}
        label="Batch Efficiency"
        value={`${fmtNum(efficiency * 100, 1, 1)}%`}
        sub={
          last
            ? `last batch: ${fmtNum(Number(last.matchedA) / 1e6, 0)} USDC crossed P2P`
            : "crossed peer-to-peer at P*"
        }
        spark={effSeries.map((v) => v)}
        sparkColor="#2dd4bf"
        accent="bg-gradient-to-r from-teal-500/60 to-transparent"
      />
    </div>
  );
}
