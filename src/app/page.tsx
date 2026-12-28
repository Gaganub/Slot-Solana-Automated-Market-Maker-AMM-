/**
 * Slot AMM — root orchestrator.
 *
 * Two experiences on one route (sandbox single-port constraint), switched
 * underneath the SlotWipe overlay and synced to the hash:
 *
 *   #/      → Landing    (product overview, live engine strip)
 *   #/app   → AppShell   (the batch-clearing exchange)
 *
 * The engine loop is mounted here so the market runs — and the landing
 * hero strip is live — before the visitor enters. Session wallet +
 * popstate handling live in the view store.
 */
"use client";

import { useEffect } from "react";
import { AnimatePresence, motion } from "framer-motion";
import dynamic from "next/dynamic";
import { Landing } from "@/components/landing/Landing";
import { SlotWipe } from "@/components/slot/SlotWipe";
import { ConnectGate } from "@/components/gate/ConnectGate";
import { useSlotLoop } from "@/hooks/useSlotProgram";
import { useViewStore } from "@/store/view";

// The exchange's chart-heavy dashboard is code-split so the landing page
// compiles and paints first; the exchange chunk loads on first entry.
const AppShell = dynamic(() => import("@/components/slot/AppShell").then((m) => m.AppShell), {
  ssr: false,
  loading: () => (
    <div className="flex min-h-screen items-center justify-center bg-zinc-950">
      <div className="font-mono text-[10px] uppercase tracking-[0.3em] text-zinc-600">
        loading the exchange…
      </div>
    </div>
  ),
});

export default function Page() {
  const view = useViewStore((s) => s.view);
  const hydrate = useViewStore((s) => s.hydrate);

  // Restore hash route + session wallet after mount (SSR-safe).
  useEffect(() => {
    hydrate();
  }, [hydrate]);

  // The market runs on every view.
  useSlotLoop();

  return (
    <div className="min-h-screen bg-zinc-950">
      <AnimatePresence mode="wait" initial={false}>
        {view === "landing" ? (
          <motion.div
            key="landing"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
          >
            <Landing />
          </motion.div>
        ) : (
          <motion.div
            key="app"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
          >
            <AppShell />
          </motion.div>
        )}
      </AnimatePresence>

      <ConnectGate />
      <SlotWipe />
      <div className="noise-overlay" aria-hidden />
    </div>
  );
}
