/**
 * /api/devnet-rpc — rate-controlled JSON-RPC proxy to the Solana devnet.
 *
 * Why a proxy (and not direct browser → devnet):
 *   1. api.devnet.solana.com rate-limits PER IP. Preview/sandbox browsers
 *      share a heavily-used egress IP and get sustained 429s; the server's
 *      egress is a single, controlled path.
 *   2. Centralizing every call here lets us COALESCE duplicate reads,
 *      cap upstream concurrency, and keep total devnet load far below the
 *      public endpoint's throttle threshold.
 *
 * Behavior:
 *   · Read-only methods (allowlist) get a micro read-through cache and
 *     in-flight coalescing — N identical concurrent requests = 1 upstream
 *     call, and repeats within the TTL are served from memory.
 *   · Mutating methods (sendTransaction, requestAirdrop, …) pass straight
 *     through, never cached.
 *   · A global semaphore caps concurrent upstream calls. Overflow waits
 *     briefly, then answers 429 + Retry-After so callers back off instead
 *     of piling onto a throttled endpoint.
 */
import { NextResponse } from "next/server";

const UPSTREAM = "https://api.devnet.solana.com";

const UPSTREAM_TIMEOUT_MS = 8_000; // devnet can hang on load — fail fast
const MAX_CONCURRENT = 5;          // concurrent upstream calls allowed
const QUEUE_TIMEOUT_MS = 2_500;    // how long a request may wait for a slot
const CACHE_MAX_ENTRIES = 300;

/** Read-only methods eligible for coalescing + micro-cache, with TTLs. */
const READ_TTL_MS: Record<string, number> = {
  getGenesisHash: 3_600_000,
  getVersion: 3_600_000,
  getMinimumBalanceForRentExemption: 3_600_000,
  getEpochInfo: 2_000,
  getBlockTime: 1_000,
  getTokenSupply: 1_000,
  getSlot: 400,
  getBalance: 400,
  getAccountInfo: 400,
  getMultipleAccounts: 400,
  getLatestBlockhash: 400,
  getFeeForMessage: 300,
  getSignatureStatuses: 400,
  getRecentPrioritizationFees: 2_000,
};

interface CacheEntry {
  status: number;
  body: string;
  expires: number;
}

// Module-level state persists across requests within the dev server.
const cache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<CacheEntry>>();
let active = 0;
const waiters: Waiter[] = [];

interface Waiter {
  resolve: () => void;
  reject: () => void;
  timer: ReturnType<typeof setTimeout>;
}

function acquire(): Promise<void> {
  if (active < MAX_CONCURRENT) {
    active++;
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    const w: Waiter = {
      resolve: () => {
        clearTimeout(w.timer);
        resolve();
      },
      reject: () => {
        clearTimeout(w.timer);
        reject();
      },
      // Waited too long for a slot → refuse (429) so callers back off
      // instead of hanging behind a saturated upstream.
      timer: setTimeout(() => {
        const i = waiters.indexOf(w);
        if (i >= 0) waiters.splice(i, 1);
        reject();
      }, QUEUE_TIMEOUT_MS),
    };
    waiters.push(w);
  });
}

function release(): void {
  const next = waiters.shift();
  if (next) next.resolve(); // hand the slot over (active count unchanged)
  else active--;
}

function pruneCache(now: number): void {
  if (cache.size <= CACHE_MAX_ENTRIES) return;
  for (const [key, entry] of cache) {
    if (cache.size <= CACHE_MAX_ENTRIES / 2) break;
    if (entry.expires <= now) cache.delete(key);
  }
  // Still over? Drop the oldest half (Map preserves insertion order).
  while (cache.size > CACHE_MAX_ENTRIES / 2) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

const OVERFLOW_BODY = JSON.stringify({
  jsonrpc: "2.0",
  error: { code: -32005, message: "RPC proxy busy — too many concurrent upstream calls" },
  id: null,
});

function respond(entry: CacheEntry, cacheHeader: string): NextResponse {
  const res = new NextResponse(entry.body, {
    status: entry.status,
    headers: {
      "Content-Type": "application/json",
      "x-slot-rpc-proxy": "devnet",
      "x-slot-rpc-cache": cacheHeader,
      ...(entry.status === 429 ? { "Retry-After": "1" } : {}),
    },
  });
  return res;
}

async function callUpstream(body: string): Promise<CacheEntry> {
  await acquire();
  try {
    const res = await fetch(UPSTREAM, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    const text = await res.text();
    const now = Date.now();
    if (res.ok) {
      const method = safeMethod(body);
      const ttl = READ_TTL_MS[method] ?? 0;
      if (ttl > 0) {
        cache.set(body, { status: res.status, body: text, expires: now + ttl });
        pruneCache(now);
      }
    }
    return { status: res.status, body: text, expires: 0 };
  } catch {
    return {
      status: 502,
      body: JSON.stringify({ error: "devnet upstream unreachable" }),
      expires: 0,
    };
  } finally {
    release();
  }
}

function safeMethod(body: string): string {
  try {
    const parsed = JSON.parse(body);
    return typeof parsed?.method === "string" ? parsed.method : "";
  } catch {
    return "";
  }
}

export async function POST(req: Request) {
  const body = await req.text();
  const method = safeMethod(body);
  const ttl = READ_TTL_MS[method];

  // Mutating or unknown method — strict passthrough (never cached).
  if (ttl === undefined) {
    try {
      await acquire();
    } catch {
      return respond({ status: 429, body: OVERFLOW_BODY, expires: 0 }, "overflow");
    }
    try {
      const res = await fetch(UPSTREAM, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        cache: "no-store",
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
      const text = await res.text();
      return respond({ status: res.status, body: text, expires: 0 }, "passthrough");
    } catch {
      return respond(
        { status: 502, body: JSON.stringify({ error: "devnet upstream unreachable" }), expires: 0 },
        "passthrough",
      );
    } finally {
      release();
    }
  }

  // Read method — cache / coalesce.
  const now = Date.now();
  const hit = cache.get(body);
  if (hit && hit.expires > now) return respond(hit, "hit");

  const running = inflight.get(body);
  if (running) return respond(await running, "coalesced");

  const job = callUpstream(body).finally(() => inflight.delete(body));
  inflight.set(body, job);
  const entry = await job;
  return respond(entry, "miss");
}
