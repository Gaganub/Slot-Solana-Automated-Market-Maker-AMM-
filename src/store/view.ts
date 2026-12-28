/**
 * View store — orchestrates the two top-level experiences:
 *
 *   #/      → landing (product overview)
 *   #/app   → the live exchange
 *
 * Navigation always flows through the SlotWipe transition: the overlay
 * covers the screen ("cover"), the view switches underneath, then the
 * overlay retracts ("reveal"). Hash + sessionStorage keep the browser
 * back button and refreshes working like real pages.
 */
"use client";

import { create } from "zustand";

export type View = "landing" | "app";

export interface WalletIdentity {
  name: string;
  address: string;
  guest: boolean;
}

interface WipeState {
  phase: "cover" | "reveal";
  target: View;
}

const WALLET_KEY = "slot.wallet";

function readHash(): View {
  if (typeof window === "undefined") return "landing";
  return window.location.hash.startsWith("#/app") ? "app" : "landing";
}

function writeHash(v: View, replace: boolean) {
  if (typeof window === "undefined") return;
  const hash = v === "app" ? "#/app" : "#/";
  if (window.location.hash !== hash) {
    if (replace) window.history.replaceState({ view: v }, "", hash);
    else window.history.pushState({ view: v }, "", hash);
  }
}

function readWallet(): WalletIdentity | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(WALLET_KEY);
    return raw ? (JSON.parse(raw) as WalletIdentity) : null;
  } catch {
    return null;
  }
}

interface ViewState {
  view: View;
  gateOpen: boolean;
  wallet: WalletIdentity | null;
  wipe: WipeState | null;

  /** Mount-time hydration: restore session wallet + hash route. */
  hydrate: () => void;
  openGate: () => void;
  closeGate: () => void;
  /** Gate finished its connect sequence → wipe into the exchange. */
  connect: (w: WalletIdentity) => void;
  /** CTA entry point: straight in if a session wallet exists. */
  enter: () => void;
  navigate: (to: View) => void;
  /** Called by SlotWipe when the cover animation completes. */
  onCovered: () => void;
  /** Called by SlotWipe when the reveal animation completes. */
  onRevealed: () => void;
}

export const useViewStore = create<ViewState>((set, get) => ({
  view: "landing",
  gateOpen: false,
  wallet: null,
  wipe: null,

  hydrate: () => {
    const wallet = readWallet();
    const hash = readHash();
    let view: View = "landing";
    if (hash === "app" && wallet) view = "app";
    writeHash(view, true);
    if (typeof window !== "undefined") {
      window.onpopstate = () => {
        const s = get();
        const target = readHash();
        if (target === s.view) return;
        if (target === "app" && !s.wallet) {
          writeHash("landing", true);
          s.openGate();
          return;
        }
        // Back-button navigation switches instantly (no wipe re-entry).
        set({ view: target, gateOpen: false, wipe: null });
      };
    }
    set({ view, wallet });
  },

  openGate: () => set({ gateOpen: true }),
  closeGate: () => set({ gateOpen: false }),

  connect: (w) => {
    try {
      window.sessionStorage.setItem(WALLET_KEY, JSON.stringify(w));
    } catch {
      /* private mode — session wallet simply won't persist */
    }
    set({ wallet: w, gateOpen: false });
    get().navigate("app");
  },

  enter: () => {
    const { wallet, navigate, openGate } = get();
    if (wallet) navigate("app");
    else openGate();
  },

  navigate: (to) => {
    const { view, wipe } = get();
    if (wipe || to === view) return;
    set({ wipe: { phase: "cover", target: to } });
  },

  onCovered: () => {
    const wipe = get().wipe;
    if (!wipe) return;
    writeHash(wipe.target, false);
    set({ view: wipe.target, wipe: { ...wipe, phase: "reveal" } });
  },

  onRevealed: () => set({ wipe: null }),
}));

/** Shorten a base58-ish address for display: 7xKq…9fD */
export function shortAddress(addr: string): string {
  if (addr.length <= 9) return addr;
  return `${addr.slice(0, 4)}…${addr.slice(-3)}`;
}
