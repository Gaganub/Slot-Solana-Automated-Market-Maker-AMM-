/**
 * AppShell — the live exchange. Extracted from page.tsx so the root
 * component can orchestrate the landing/app views and transitions.
 * The engine loop lives at the root; toasts wire here (only while the
 * exchange is mounted).
 */
"use client";

import { useEffect } from "react";
import { Toaster, toast } from "sonner";
import { Clock3, Scale, Send, CheckCircle2 } from "lucide-react";
import { Header } from "@/components/slot/Header";
import { SwapCard } from "@/components/slot/SwapCard";
import { ChainPanel } from "@/components/slot/ChainPanel";
import { BatchVisualizer } from "@/components/slot/BatchVisualizer";
import { MevMetricCounter } from "@/components/slot/MevMetricCounter";
import { PriceChart } from "@/components/slot/PriceChart";
import { FlowChart } from "@/components/slot/FlowChart";
import { OrderDrawer } from "@/components/slot/OrderDrawer";
import { useSlotProgram } from "@/hooks/useSlotProgram";
import { useViewStore } from "@/store/view";
import { getEngine } from "@/lib/slot/store";
import type { UserOrder } from "@/lib/slot/types";

const STEPS = [
  { icon: Clock3, title: "Accumulate · 400ms", text: "Orders lock into the slot's batch vault." },
  { icon: Scale, title: "Clear at P*", text: "Closed-form price: (R_a + A_in)/(R_b + B_in)." },
  { icon: Send, title: "Net peer-to-peer", text: "Overlapping flow crosses 1:1, zero slippage." },
  { icon: CheckCircle2, title: "Settle & claim", text: "Only net imbalance touches the AMM pool." },
];

/** Wire engine events to toasts once on mount (simulation mode only). */
function useEngineToasts(enabled: boolean) {
  const { autoClaim } = useSlotProgram();
  useEffect(() => {
    if (!enabled) return;
    const engine = getEngine();
    engine.onEvent = (e) => {
      if (e.type === "cleared") {
        const o: UserOrder = e.order;
        const pay = o.side === "buy" ? "USDC" : "SOL";
        const get = o.side === "buy" ? "SOL" : "USDC";
        if (o.status === "claimed") {
          toast.success(
            `Batch #${e.slot.toLocaleString("en-US")} cleared`,
            { description: `Filled at P* ${o.execPrice.toFixed(3)} — ${o.amountOut > 0n ? `${(Number(o.amountOut) / 10 ** (o.side === "buy" ? 9 : 6)).toLocaleString("en-US", { maximumFractionDigits: 4 })} ${get} auto-claimed` : ""}` },
          );
        } else if (o.status === "filled") {
          toast.info(
            `Batch #${e.slot.toLocaleString("en-US")} cleared — ready to claim`,
            { description: `${(Number(o.amountOut) / 10 ** (o.side === "buy" ? 9 : 6)).toLocaleString("en-US", { maximumFractionDigits: 4 })} ${get} at P* ${o.execPrice.toFixed(3)}` },
          );
        } else if (o.status === "refunded") {
          toast.warning(
            `Batch #${e.slot.toLocaleString("en-US")} — slippage limit missed`,
            { description: `P* fell outside min_amount_out · ${pay} refunded` },
          );
        }
      }
    };
    return () => {
      engine.onEvent = null;
    };
  }, [autoClaim, enabled]);
}

export function AppShell() {
  const wallet = useViewStore((s) => s.wallet);
  const isReal = !!wallet && !wallet.guest;

  // Sim engine toasts are guest-only ambience — real wallets trade on devnet.
  useEngineToasts(!isReal);

  return (
    <div className="flex min-h-screen flex-col bg-zinc-950 text-zinc-100 antialiased">
      <Header />

      <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-4">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[400px_minmax(0,1fr)]">
          {/* left: swap card */}
          <div className="lg:sticky lg:top-[72px] lg:self-start">
            <SwapCard />
          </div>

          {/* right: MEV dashboard */}
          <div className="flex min-w-0 flex-col gap-4">
            <MevMetricCounter />
            <BatchVisualizer />
            {isReal && <ChainPanel />}
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              <PriceChart />
              <FlowChart />
            </div>
          </div>
        </div>

        {/* mechanism ribbon */}
        <section aria-label="How slot batching works" className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {STEPS.map((s, i) => (
            <div key={i} className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-3.5">
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-md bg-emerald-500/10">
                  <s.icon className="h-3.5 w-3.5 text-emerald-400" />
                </span>
                <span className="font-mono text-[10px] text-zinc-600">0{i + 1}</span>
              </div>
              <div className="mt-2 text-xs font-semibold text-zinc-200">{s.title}</div>
              <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">{s.text}</p>
            </div>
          ))}
        </section>
      </main>

      <footer className="mt-auto border-t border-zinc-800/80 bg-zinc-950">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-4 py-3 text-[11px] text-zinc-600">
          <span>
            Slot AMM — uniform-price batch clearing · Anchor program, crank &amp; tests in <code className="rounded bg-zinc-900 px-1 py-0.5 font-mono text-[10px] text-zinc-400">/slot-amm</code>
          </span>
          <span className="font-mono">
            {isReal
              ? "devnet mode · live Solana devnet · real txs, real slots"
              : "simulation mode · local-only market replay · not financial advice"}
          </span>
        </div>
      </footer>

      <OrderDrawer />
      <Toaster />
    </div>
  );
}
