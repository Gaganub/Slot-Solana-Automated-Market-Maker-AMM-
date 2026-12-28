/**
 * FlowChart — per-batch composition: peer-to-peer crossed volume vs the net
 * imbalance that actually touched the AMM reserves (A-value, USDC terms).
 */
"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Stack,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useSlotStore } from "@/lib/slot/store";
import { fmtNum } from "@/lib/slot/format";

export function FlowChart() {
  const history = useSlotStore((s) => s.snap.history);
  const data = history.slice(-36).map((h) => ({
    slot: h.slot % 1000,
    matched: Number(h.matchedA) / 1e6,
    net: Math.abs(Number(h.netA)) / 1e6,
  }));

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
          Batch composition (USDC value)
        </h3>
        <div className="flex items-center gap-3 text-[10px] text-zinc-500">
          <span className="flex items-center gap-1">
            <span className="h-1.5 w-3 rounded-full bg-teal-400" /> P2P crossed
          </span>
          <span className="flex items-center gap-1">
            <span className="h-1.5 w-3 rounded-full bg-amber-400" /> net → pool
          </span>
        </div>
      </div>
      <div className="h-44">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: 0 }} barCategoryGap="25%">
            <CartesianGrid stroke="#27272a" strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="slot" tick={{ fill: "#52525b", fontSize: 9 }} tickLine={false} axisLine={false} minTickGap={40} />
            <YAxis
              tick={{ fill: "#52525b", fontSize: 9 }}
              tickLine={false}
              axisLine={false}
              width={46}
              tickFormatter={(v: number) => fmtNum(v, 0)}
            />
            <Tooltip
              cursor={{ fill: "rgba(255,255,255,0.03)" }}
              contentStyle={{ background: "#18181b", border: "1px solid #3f3f46", borderRadius: 8, fontSize: 11 }}
              labelStyle={{ color: "#a1a1aa" }}
              formatter={(value: number | string, name: string) => [
                `$${fmtNum(Number(value), 0)}`,
                name === "matched" ? "crossed P2P" : "net to pool",
              ]}
              labelFormatter={(l) => `slot …${l}`}
            />
            <Bar dataKey="matched" stackId="f" fill="#2dd4bf" isAnimationActive={false} />
            <Bar dataKey="net" stackId="f" fill="#fbbf24" radius={[2, 2, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
