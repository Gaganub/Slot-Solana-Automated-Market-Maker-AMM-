/**
 * SlotWipe — the signature page transition.
 *
 * A 2px emerald "seal line" snaps across the viewport (a slot sealing),
 * a dark panel covers the screen, a mono stamp shows the live batch
 * number and last clearing price for a heartbeat, then the panel
 * retracts upward to reveal the destination view.
 *
 * Phases are driven by the view store: cover → (view switches underneath)
 * → reveal → null. Framer onComplete callbacks advance the state machine.
 */
"use client";

import { AnimatePresence, motion } from "framer-motion";
import { useViewStore } from "@/store/view";
import { useSlotStore } from "@/lib/slot/store";
import { fmtPrice } from "@/lib/slot/format";

const COVER_EASE = [0.76, 0, 0.24, 1] as const;

export function SlotWipe() {
  const wipe = useViewStore((s) => s.wipe);
  const onCovered = useViewStore((s) => s.onCovered);
  const onRevealed = useViewStore((s) => s.onRevealed);
  const lastPrice = useSlotStore((s) => s.snap.lastPrice);
  const slot = useSlotStore((s) => s.snap.slot);

  return (
    <AnimatePresence>
      {wipe && (
        <div className="pointer-events-none fixed inset-0 z-[90]" aria-hidden>
          {/* seal line — snaps across first */}
          <motion.div
            key="line"
            className="absolute left-0 right-0 top-1/2 h-[2px] -translate-y-1/2 bg-emerald-400 shadow-[0_0_24px_2px_rgba(52,211,153,0.8)]"
            initial={{ scaleX: 0, opacity: 1 }}
            animate={{ scaleX: 1, opacity: wipe.phase === "reveal" ? 0 : 1 }}
            transition={
              wipe.phase === "cover"
                ? { duration: 0.26, ease: "easeOut" }
                : { duration: 0.3, ease: "easeIn" }
            }
            style={{ transformOrigin: "center" }}
          />

          {/* dark panel — covers, then retracts upward */}
          <motion.div
            key="panel"
            className="absolute inset-0 bg-zinc-950"
            initial={{ scaleY: 0 }}
            animate={
              wipe.phase === "cover"
                ? { scaleY: 1, transition: { duration: 0.34, delay: 0.18, ease: COVER_EASE } }
                : { scaleY: 0, transition: { duration: 0.42, delay: 0.16, ease: COVER_EASE } }
            }
            style={{ transformOrigin: wipe.phase === "cover" ? "center" : "top" }}
            onAnimationComplete={
              wipe.phase === "cover" ? () => onCovered() : () => onRevealed()
            }
          >
            {/* stamp — visible only while covered */}
            <motion.div
              className="absolute inset-0 flex flex-col items-center justify-center gap-3"
              initial={{ opacity: 0 }}
              animate={{ opacity: wipe.phase === "reveal" ? 0 : 1 }}
              transition={{ duration: 0.18, delay: wipe.phase === "cover" ? 0.3 : 0 }}
            >
              <div className="font-mono text-[10px] uppercase tracking-[0.35em] text-emerald-400">
                slot sealed
              </div>
              <div className="font-mono text-3xl font-semibold tabular-nums text-zinc-50">
                #{slot.toLocaleString("en-US")}
              </div>
              <div className="font-mono text-xs tabular-nums text-zinc-500">
                P* = {fmtPrice(lastPrice)} USDC / SOL
              </div>
              <div className="mt-2 h-px w-24 bg-gradient-to-r from-transparent via-emerald-400/60 to-transparent" />
            </motion.div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
