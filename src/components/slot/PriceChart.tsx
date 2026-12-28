/**
 * PriceChart — clearing price P* per slot vs the external reference price.
 * Batch clearing tracks the external price while eliminating intra-slot
 * latency games: there is exactly ONE price per slot.
 */
"use client";

import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useSlotStore } from "@/lib/slot/store";
import { fmtPrice } from "@/lib/slot/format";

export function PriceChart() {
  const history = useSlotStore((s) => s.snap.history);
  const data = history.slice(-60).map((h) => ({
    slot: h.slot % 1000,
    p: h.price,
    ext: h.externalPrice,
  }));

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
          Uniform clearing price P*
        </h3>
        <div className="flex items-center gap-3 text-[10px] text-zinc-500">
          <span className="flex items-center gap-1">
            <span className="h-1.5 w-3 rounded-full bg-emerald-400" /> P* per batch
          </span>
          <span className="flex items-center gap-1">
            <span className="h-1.5 w-3 rounded-full bg-zinc-600" /> external ref
          </span>
        </div>
      </div>
      <div className="h-44">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
            <defs>
              <linearGradient id="pGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#34d399" stopOpacity={0.25} />
                <stop offset="100%" stopColor="#34d399" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke="#27272a" strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="slot" tick={{ fill: "#52525b", fontSize: 9 }} tickLine={false} axisLine={false} minTickGap={40} />
            <YAxis
              domain={["auto", "auto"]}
              tick={{ fill: "#52525b", fontSize: 9 }}
              tickLine={false}
              axisLine={false}
              width={54}
              tickFormatter={(v: number) => v.toFixed(1)}
            />
            <Tooltip
              contentStyle={{ background: "#18181b", border: "1px solid #3f3f46", borderRadius: 8, fontSize: 11 }}
              labelStyle={{ color: "#a1a1aa" }}
              formatter={(value: number | string, name: string) => [
                fmtPrice(Number(value), 3),
                name === "p" ? "P*" : "external",
              ]}
              labelFormatter={(l) => `slot …${l}`}
            />
            <Area type="monotone" dataKey="p" stroke="#34d399" strokeWidth={1.8} fill="url(#pGrad)" isAnimationActive={false} dot={false} />
            <Line type="monotone" dataKey="ext" stroke="#71717a" strokeWidth={1} strokeDasharray="4 3" fill="none" isAnimationActive={false} dot={false} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
