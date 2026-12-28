/**
 * ConnectGate — the entry gate to the exchange.
 *
 * Phase "pick":    wallet cards (Phantom / Solflare / Backpack) + guest.
 *                  Cards probe injected providers (window.phantom / solflare /
 *                  backpack). Available → REAL devnet connect (extension pops,
 *                  faucet mints, live pool read). Not installed → the original
 *                  simulated demo flow, so the product still demos anywhere.
 * Phase "linking": a mono terminal sequence:
 *                  · real — extension handshake → PDA derivation → devnet
 *                    faucet mint → live pool state → handshake.
 *                  · sim  — ephemeral keypair → demo airdrop → local handshake.
 *
 * Finishing the sequence calls viewStore.connect() which triggers the
 * SlotWipe into the exchange. guest:false identities are REAL wallets;
 * guest:true identities run the local simulation.
 */
"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { X, Ghost } from "lucide-react";
import { useViewStore, type WalletIdentity } from "@/store/view";
import {
  batchPda,
  connectWallet,
  detectWallets,
  faucet,
  fetchPool,
  orderPda,
} from "@/lib/slot/chain";

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function fakeAddress(): string {
  let s = "";
  for (let i = 0; i < 44; i++) s += B58[Math.floor(Math.random() * B58.length)];
  return s;
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const WALLETS = [
  { name: "Phantom", grad: "from-violet-500 to-fuchsia-500", letter: "P" },
  { name: "Solflare", grad: "from-amber-400 to-orange-500", letter: "S" },
  { name: "Backpack", grad: "from-rose-500 to-red-600", letter: "B" },
];

interface Line {
  text: string;
  ok?: string;
  bad?: boolean;
}

/** The original simulated sequence, kept byte-identical for guests. */
function simLines(name: string): Line[] {
  return [
    { text: name === "Guest" ? "Generating ephemeral keypair…" : `Requesting ${name} connection…`, ok: "ok · 8ms" },
    { text: "Deriving Slot program PDAs…", ok: "ok · 3 accounts" },
    { text: "Requesting demo airdrop — 25,000 USDC + 150 SOL…", ok: "ok · finalized" },
    { text: "Subscribing to slot updates…", ok: "ok · streaming" },
    { text: "Handshake complete.", ok: "welcome" },
  ];
}

type Picked =
  | { kind: "sim"; name: string; address: string }
  | { kind: "real"; name: string };

function withOk(lines: Line[], i: number, ok: string, bad = false): Line[] {
  const copy = lines.slice();
  copy[i] = { ...copy[i], ok, bad };
  return copy;
}

export function ConnectGate() {
  const gateOpen = useViewStore((s) => s.gateOpen);
  const closeGate = useViewStore((s) => s.closeGate);
  const connect = useViewStore((s) => s.connect);

  return (
    <AnimatePresence>
      {gateOpen && (
        <GateInner key="gate" onClose={closeGate} onConnect={connect} />
      )}
    </AnimatePresence>
  );
}

/**
 * Remounts on every open (keyed by AnimatePresence), so wallet/lines
 * state resets naturally — no reset effects needed.
 */
function GateInner({
  onClose,
  onConnect,
}: {
  onClose: () => void;
  onConnect: (w: WalletIdentity) => void;
}) {
  const [picked, setPicked] = useState<Picked | null>(null);
  const [simCount, setSimCount] = useState(0);
  const [realLines, setRealLines] = useState<Line[]>([]);
  const [realAddr, setRealAddr] = useState<string | null>(null);
  const [avail, setAvail] = useState<Record<string, boolean> | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // Probe injected wallet providers after mount (SSR-safe, async so the
  // setState stays out of the effect body).
  useEffect(() => {
    const t = setTimeout(() => {
      const m: Record<string, boolean> = {};
      for (const d of detectWallets()) m[d.name] = d.available;
      setAvail(m);
    }, 0);
    return () => clearTimeout(t);
  }, []);

  // Simulated connect sequence — same timing/lines as the original demo.
  useEffect(() => {
    if (!picked || picked.kind !== "sim") return;
    let i = 0;
    const iv = setInterval(() => {
      i += 1;
      setSimCount(i);
      if (i >= 5) {
        clearInterval(iv);
        setTimeout(() => {
          if (alive.current) onConnect({ name: picked.name, address: picked.address, guest: true });
        }, 520);
      }
    }, 340);
    return () => clearInterval(iv);
  }, [picked, onConnect]);

  // Escape cancels the gate.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  /** REAL devnet connect: pop the extension, faucet, read the live pool. */
  const runReal = async (name: string) => {
    setPicked({ kind: "real", name });
    setRealLines([{ text: `Requesting ${name} connection…` }]);
    try {
      const provider = await connectWallet(name);
      if (!alive.current) return;
      const address = provider.publicKey.toBase58();
      setRealAddr(address);
      setRealLines((ls) => withOk(ls, 0, "ok · linked"));
      await wait(300);
      if (!alive.current) return;

      setRealLines((ls) => [...ls, { text: "Deriving Slot program PDAs…" }]);
      const batch = batchPda(0);
      orderPda(batch, provider.publicKey);
      setRealLines((ls) => withOk(ls, 1, "ok · 3 accounts"));
      await wait(300);
      if (!alive.current) return;

      setRealLines((ls) => [...ls, { text: "Faucet: minting 10,000 SlotUSD + 50 SlotSOL…" }]);
      let faucetOk = true;
      try {
        await faucet(address);
      } catch {
        faucetOk = false; // faucet down is non-fatal — the header button can retry
      }
      setRealLines((ls) =>
        withOk(ls, 2, faucetOk ? "ok · finalized" : "faucet offline — use the faucet button in the header", !faucetOk),
      );
      await wait(340);
      if (!alive.current) return;

      setRealLines((ls) => [...ls, { text: "Reading devnet pool state…" }]);
      let poolBad = false;
      let poolNote = "ok";
      try {
        const p = await fetchPool();
        poolNote = `ok · slot ${p.currentSlot.toLocaleString("en-US")}`;
      } catch {
        poolBad = true;
        poolNote = "offline · the app will keep retrying";
      }
      setRealLines((ls) => withOk(ls, 3, poolNote, poolBad));
      await wait(320);
      if (!alive.current) return;

      setRealLines((ls) => [...ls, { text: "Handshake complete.", ok: "welcome" }]);
      await wait(520);
      if (!alive.current) return;
      onConnect({ name, address, guest: false });
    } catch (e) {
      // User rejected the prompt (or the provider errored) — surface the
      // reason as a terminal line and stay in the gate.
      if (!alive.current) return;
      const msg = e instanceof Error ? e.message : String(e);
      setRealLines((ls) => [...ls, { text: msg.slice(0, 90), ok: "failed", bad: true }]);
      await wait(2000);
      if (!alive.current) return;
      setPicked(null);
      setRealLines([]);
      setRealAddr(null);
    }
  };

  const pick = (name: string) => {
    if (avail?.[name]) void runReal(name);
    else setPicked({ kind: "sim", name, address: fakeAddress() });
  };

  const pickGuest = () => setPicked({ kind: "sim", name: "Guest", address: fakeAddress() });

  const realDone = realLines.some((l) => l.text === "Handshake complete.");
  const connectingLabel = !picked
    ? "enter the exchange"
    : picked.kind === "real"
      ? "connecting · devnet"
      : "connecting · simulation";

  return (
    <motion.div
      className="fixed inset-0 z-[80] flex items-center justify-center p-4"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.22 }}
      role="dialog"
      aria-modal="true"
      aria-label="Connect a wallet to enter the exchange"
    >
      {/* backdrop */}
      <div
        className="absolute inset-0 bg-zinc-950/80 backdrop-blur-md"
        onClick={picked ? undefined : onClose}
      />

      <motion.div
        className="relative w-full max-w-sm overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/90 shadow-2xl"
        initial={{ scale: 0.94, y: 12, opacity: 0 }}
        animate={{ scale: 1, y: 0, opacity: 1 }}
        exit={{ scale: 0.96, y: 8, opacity: 0 }}
        transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
      >
        {/* top hairline glow */}
        <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-emerald-400/70 to-transparent" />

        <div className="p-6">
          <div className="flex items-start justify-between">
            <div>
              <div className="font-mono text-[10px] uppercase tracking-[0.3em] text-emerald-400">
                {connectingLabel}
              </div>
              <h2 className="mt-1.5 text-lg font-semibold tracking-tight text-zinc-50">
                {picked ? "Opening a slot…" : "Connect a wallet"}
              </h2>
            </div>
            {!picked && (
              <button
                onClick={onClose}
                aria-label="Close"
                className="rounded-md p-1.5 text-zinc-500 transition-colors hover:bg-zinc-800 hover:text-zinc-200"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {!picked ? (
            <>
              <p className="mt-2 text-[13px] leading-relaxed text-zinc-400">
                Detected wallets trade the <span className="text-emerald-300">LIVE devnet pool</span> —
                real transactions, real slots. No extension? Continue as guest for
                the local simulation, same math.
              </p>
              <div className="mt-5 grid gap-2">
                {WALLETS.map((w, i) => {
                  const ok = avail?.[w.name] === true;
                  const checked = avail !== null && w.name in avail;
                  return (
                    <motion.button
                      key={w.name}
                      onClick={() => pick(w.name)}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: 0.06 * i, duration: 0.25, ease: "easeOut" }}
                      className="group flex items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3 text-left transition-all hover:border-emerald-400/40 hover:bg-zinc-800/80"
                    >
                      <span
                        className={`flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br ${w.grad} font-mono text-sm font-bold text-white`}
                      >
                        {w.letter}
                      </span>
                      <span className="flex-1 text-sm font-medium text-zinc-100">{w.name}</span>
                      <span
                        className={`flex items-center gap-1.5 font-mono text-[10px] ${
                          ok ? "text-emerald-400" : "text-zinc-600"
                        }`}
                      >
                        {ok && <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />}
                        {ok ? "detected" : checked ? "not installed" : "checking"}
                      </span>
                    </motion.button>
                  );
                })}
                <motion.button
                  onClick={pickGuest}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.18, duration: 0.25, ease: "easeOut" }}
                  className="group flex items-center gap-3 rounded-xl px-4 py-3 text-left transition-colors hover:bg-zinc-800/60"
                >
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-800 text-zinc-400">
                    <Ghost className="h-4 w-4" />
                  </span>
                  <span className="flex-1 text-sm text-zinc-400 group-hover:text-zinc-200">
                    Continue as guest
                  </span>
                  <span className="font-mono text-[9px] uppercase tracking-wider text-zinc-600">
                    simulation
                  </span>
                </motion.button>
              </div>
              <div className="mt-4 text-center font-mono text-[10px] text-zinc-600">
                ESC to cancel
              </div>
            </>
          ) : (
            <div className="mt-5 space-y-2.5 font-mono text-[11px] leading-relaxed">
              {(picked.kind === "sim"
                ? simLines(picked.name).slice(0, Math.max(simCount, 1))
                : realLines
              ).map((l, i) => (
                <motion.div
                  key={`${i}-${l.text}`}
                  initial={{ opacity: 0, x: -6 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ duration: 0.2 }}
                  className="flex items-baseline justify-between gap-4"
                >
                  <span className={l.bad ? "text-rose-400" : "text-zinc-300"}>{l.text}</span>
                  <span
                    className={`shrink-0 text-right ${
                      l.bad
                        ? "text-rose-400"
                        : l.text === "Handshake complete."
                          ? "text-emerald-400"
                          : l.ok
                            ? "text-zinc-600"
                            : "animate-pulse text-zinc-500"
                    }`}
                  >
                    {l.ok ?? "…"}
                  </span>
                </motion.div>
              ))}
              {picked.kind === "sim" && simCount >= 3 && (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  className="pt-1 text-[10px] text-zinc-600"
                >
                  wallet {picked.address.slice(0, 4)}…{picked.address.slice(-3)} ·{" "}
                  {picked.name === "Guest" ? "ephemeral" : picked.name}
                </motion.div>
              )}
              {picked.kind === "real" && realAddr && (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  className="pt-1 text-[10px] text-zinc-600"
                >
                  wallet {realAddr.slice(0, 4)}…{realAddr.slice(-3)} · {picked.name} · devnet
                </motion.div>
              )}
              {((picked.kind === "sim" && simCount >= 5) || (picked.kind === "real" && realDone)) && (
                <motion.div
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: 1 }}
                  transition={{ duration: 0.5, ease: "easeOut" }}
                  className="!mt-4 h-0.5 origin-left rounded-full bg-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.8)]"
                />
              )}
            </div>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}
