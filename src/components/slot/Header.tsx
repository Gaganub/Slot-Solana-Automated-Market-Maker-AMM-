/**
 * Header — brand, live batch badge, speed control, session wallet and
 * the exit back to the landing overview.
 *
 * Real (non-guest) wallets get: a DEVNET chip, the live devnet slot in the
 * center badge, their native SOL balance and a devnet faucet droplet.
 * Guests keep the full simulation chrome (speed, reset, demo faucet).
 */
"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Activity, Droplets, Gauge, LogOut, RefreshCcw, Wallet2, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useSlotProgram } from "@/hooks/useSlotProgram";
import { useViewStore, shortAddress } from "@/store/view";
import { useChainStore } from "@/lib/slot/chainStore";
import { explorer, faucet as chainFaucet } from "@/lib/slot/chain";
import { fmtToken } from "@/lib/slot/format";
import { TOKEN_A, TOKEN_B } from "@/lib/slot/types";

const SPEEDS = [
  { label: "0.1×", ms: 4000 },
  { label: "0.5×", ms: 800 },
  { label: "1×", ms: 400 },
];

export function Header() {
  const { snap, speedMs, actions } = useSlotProgram();
  const wallet = useViewStore((s) => s.wallet);
  const navigate = useViewStore((s) => s.navigate);
  const isReal = !!wallet && !wallet.guest;
  const chainSlot = useChainStore((s) => s.slot);
  const balances = useChainStore((s) => s.balances);
  const [minting, setMinting] = useState(false);

  /** Devnet faucet — mints real SlotUSD/SlotSOL to the connected wallet. */
  const runFaucet = async () => {
    if (!wallet) return;
    setMinting(true);
    try {
      const { signature } = await chainFaucet(wallet.address);
      toast.success("Faucet: +10,000 SlotUSD + 50 SlotSOL", {
        description: "Minted to your wallet by the crank's faucet service.",
        action: {
          label: "View on Explorer",
          onClick: () => window.open(explorer(signature, "tx"), "_blank", "noopener"),
        },
      });
      useChainStore.getState().requestRefresh();
    } catch (e) {
      toast.error("Faucet unavailable", {
        description: e instanceof Error ? e.message : "try again shortly",
      });
    } finally {
      setMinting(false);
    }
  };

  return (
    <header className="sticky top-0 z-40 border-b border-zinc-800/80 bg-zinc-950/85 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-3 px-4">
        {/* brand + exit */}
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            onClick={() => navigate("landing")}
            aria-label="Back to overview"
            title="Back to overview"
            className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 transition-colors hover:bg-emerald-500/25"
          >
            <Zap className="h-4 w-4 text-emerald-400" />
          </button>
          <div className="min-w-0 leading-tight">
            <div className="truncate text-sm font-bold tracking-tight text-zinc-50">
              Slot AMM
            </div>
            <div className="hidden text-[10px] text-zinc-500 sm:block">
              batch-clearing AMM · MEV killer
            </div>
          </div>
          {isReal && (
            <span
              className="hidden rounded-md border border-emerald-400/30 bg-emerald-400/10 px-1.5 py-0.5 font-mono text-[9px] font-bold tracking-wider text-emerald-300 sm:inline"
              title="Trading the live Solana devnet deployment"
            >
              DEVNET
            </span>
          )}
        </div>

        {/* live batch / devnet slot badge */}
        {isReal ? (
          <div className="hidden items-center gap-2 rounded-full border border-zinc-800 bg-zinc-900 px-3 py-1.5 md:flex">
            <Activity className="h-3.5 w-3.5 text-emerald-400" />
            <span className="font-mono text-xs tabular-nums text-zinc-300">
              devnet slot {chainSlot !== null ? chainSlot.toLocaleString("en-US") : "…"}
            </span>
            <span className="text-xs text-zinc-500">live</span>
          </div>
        ) : (
          <div className="hidden items-center gap-2 rounded-full border border-zinc-800 bg-zinc-900 px-3 py-1.5 md:flex">
            <Activity className="h-3.5 w-3.5 text-emerald-400" />
            <span className="font-mono text-xs tabular-nums text-zinc-300">
              Batch #{snap.slot.toLocaleString("en-US")}
            </span>
            <span className="text-xs text-zinc-500">accumulating</span>
          </div>
        )}

        {/* right cluster */}
        <div className="flex items-center gap-2">
          {!isReal && (
            <>
              <div className="hidden items-center gap-0.5 rounded-lg border border-zinc-800 bg-zinc-900 p-0.5 sm:flex" role="group" aria-label="Simulation speed">
                <Gauge className="ml-1 mr-0.5 h-3 w-3 text-zinc-500" />
                {SPEEDS.map((s) => (
                  <button
                    key={s.ms}
                    onClick={() => actions.setSpeed(s.ms)}
                    className={`rounded-md px-2 py-1 font-mono text-[10px] font-semibold transition-colors ${
                      speedMs === s.ms ? "bg-emerald-500/20 text-emerald-300" : "text-zinc-500 hover:text-zinc-300"
                    }`}
                    title={s.ms === 400 ? "Real-time: 400ms Solana slots" : `${s.ms}ms per slot (slow motion)`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>

              <Button
                variant="outline"
                size="sm"
                onClick={actions.reset}
                aria-label="Reset simulation"
                className="hidden h-8 border-zinc-800 bg-transparent text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200 sm:flex"
              >
                <RefreshCcw className="h-3 w-3" />
              </Button>

              {/* demo faucet — airdrop test tokens (simulation mode) */}
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  actions.faucet();
                  // toast handled by balance change; keep feedback minimal
                }}
                aria-label="Faucet — airdrop demo tokens"
                title="Faucet — airdrop 10,000 USDC + 50 SOL"
                className="hidden h-8 border-emerald-400/30 bg-emerald-400/10 px-2.5 text-emerald-300 hover:bg-emerald-400/20 sm:flex"
              >
                <Droplets className="h-3.5 w-3.5" />
              </Button>
            </>
          )}

          {/* devnet faucet — mints REAL SlotUSD/SlotSOL via the crank */}
          {isReal && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void runFaucet()}
              disabled={minting}
              aria-label="Devnet faucet — mint test tokens"
              title="Faucet — mint 10,000 SlotUSD + 50 SlotSOL on devnet"
              className="hidden h-8 border-emerald-400/30 bg-emerald-400/10 px-2.5 text-emerald-300 hover:bg-emerald-400/20 sm:flex"
            >
              <Droplets className={`h-3.5 w-3.5 ${minting ? "animate-pulse" : ""}`} />
            </Button>
          )}

          {/* session wallet */}
          <div className="flex items-center gap-2.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5">
            <Wallet2 className="h-3.5 w-3.5 text-zinc-500" />
            <div className="leading-tight">
              <div className="font-mono text-[10px] text-zinc-500">
                {wallet ? shortAddress(wallet.address) : "SlotDemo…3x9f"}
              </div>
              <div className="font-mono text-[11px] font-semibold tabular-nums text-zinc-200">
                {isReal ? (
                  <>
                    {balances ? fmtToken(balances.sol, 9, 4) : "…"} <span className="text-zinc-500">SOL</span>
                  </>
                ) : (
                  <>
                    {fmtToken(snap.balanceA, TOKEN_A.decimals, 0)} {TOKEN_A.symbol}
                    <span className="mx-1 text-zinc-600">·</span>
                    {fmtToken(snap.balanceB, TOKEN_B.decimals, 2)} {TOKEN_B.symbol}
                  </>
                )}
              </div>
            </div>
          </div>

          {/* exit to landing */}
          <Button
            variant="outline"
            size="sm"
            onClick={() => navigate("landing")}
            aria-label="Exit to overview"
            title="Exit to overview"
            className="h-8 border-zinc-800 bg-transparent px-2.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
          >
            <LogOut className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
    </header>
  );
}
