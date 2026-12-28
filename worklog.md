# Worklog

---
Task ID: 1
Agent: main (Super Z)
Task: Build the Slot AMM project per user specification — Anchor/Rust program (batch-clearing AMM, uniform price P* = (R_a+A_in)/(R_b+B_in)), off-chain crank worker, integration tests, and a runnable Next.js MEV dashboard frontend.

Work Log:
- Loaded fullstack-dev skill, ran init script, inspected project (Next.js 16, Tailwind 4, shadcn/ui, recharts, zustand, framer-motion available).
- Created complete Solana program source under /home/z/my-project/slot-amm/:
  - Anchor.toml, workspace Cargo.toml, programs/slot/Cargo.toml
  - src/lib.rs (6 instructions), state.rs (Pool/SlotBatch/UserOrder), errors.rs, math.rs (u128 closed-form clearing + unit tests), instructions/{initialize,deposit,withdraw,order,clear,claim}.rs
  - clear.rs implements the spec exactly: closed-form P*, demand comparison in u128, net-only reserve updates (verified the netting is curve-exact algebraically)
  - Fixed solvency issue: fee is NOT applied on the pool leg in netting (would break vault accounting); fee fields reserved for claim-time application
- crank/index.ts: onSlotChange-driven permissionless clearing bot with batch PDA derivation, pre-flight isCleared check, priority tip, fallback poller
- tests/slot.ts: end-to-end Anchor tests (init, LP deposit, place both sides, clear after slot advance, uniform-price claim assertion, active-batch rejection, slippage-refund path)
- Frontend (simulation mode, exact BigInt port of on-chain math):
  - src/lib/slot/math.ts, types.ts, engine.ts (slot lifecycle, bot flow with arb bias + toxic waves, MEV-prevented & LVR-saved models), store.ts (zustand), format.ts
  - src/hooks/useSlotProgram.ts — single integration seam (sim ↔ on-chain)
  - src/components/slot/: SlotProgress (400ms ring via rAF), SwapCard, BatchVisualizer (buys/sells + internal netting zone), MevMetricCounter (count-up + sparklines), PriceChart, FlowChart, Header, OrderDrawer (claim/refund lifecycle)
  - page.tsx assembling dashboard + mechanism ribbon + sticky footer; dark zinc/emerald/rose/amber theme
- Fixed critical unit bug found in browser verification: raw clearing-price ratio needed ×10^3 scale (USDC 6dp / SOL 9dp) — added priceToNumber() helper, applied in engine/visualizer/quote hook
- Fixed lint issues (sync setState in effect, unused directive, misplaced import)
- Browser-verified golden paths with agent-browser: order placement (buy+sell), toast, accumulate→clear→claim flow, balance updates (25,000 USDC/150 SOL → 24,382/154.07 ✓), slippage-refund path fired live, auto-claim toggle, 0.1×/0.5×/1× speed control, mobile 390px layout, sticky footer, reserve stability over 5 min (16,478 SOL remaining, price anchored ~152)

Stage Summary:
- Deliverables: /home/z/my-project/slot-amm/ (Anchor program + crank + tests + README) and runnable Next.js dashboard at / (route src/app/page.tsx)
- Dashboard runs the exact clearing math locally (simulation mode); useSlotProgram.ts is the single seam to wire a deployed program
- All verification passed: lint clean, no dev.log errors, browser-verified interactivity

---
Task ID: 2
Agent: main (Super Z)
Task: Elevate the verified Slot AMM dashboard into a two-act winning product: a cinematic landing page (what it does) + wallet-gate login + the live exchange, with smooth signature transitions, exceptional minimal modern UI.

Work Log:
- Built src/store/view.ts: hash-routed two-view orchestrator (#/ landing ↔ #/app exchange) with sessionStorage wallet, popstate back-button support, and a cover→switch→reveal wipe state machine (onCovered/onRevealed).
- globals.css: added signature layer — blueprint grid, fixed film-grain overlay, live-dot pulse, emerald glow action style, edge-fade mask, emerald selection color.
- src/components/slot/SlotWipe.tsx: signature page transition — emerald seal-line sweep → dark panel covers → "slot sealed · #batch · P*" mono stamp → panel retracts revealing destination; drives view store callbacks.
- src/components/gate/ConnectGate.tsx: login modal (Phantom/Solflare/Backpack gradient cards + guest), terminal-style connect sequence (keypair → PDAs → airdrop → subscribe → handshake), fake base58 address, ESC/backdrop cancel; remount-keyed inner component to satisfy react-hooks/set-state-in-effect.
- Landing (src/components/landing/): Hero (clamp 8.5vw headline "One price per slot.", live badge, CTAs), SlotStrip (REAL engine data: sealed slots w/ direction bars, active slot w/ deterministic order-tick scatter + pressure split, rAF countdown/progress bypassing React), Mechanics (scroll-drawn 4-phase timeline, P* fraction formula with colored terms + legend, 3 regime cards with flow diagrams), MevKiller (4 attack rows with scroll-struck names + "impossible" chips, continuous-vs-slot comparison table, live cumulative stats from engine), Landing shell (fixed nav with animated wordmark, anchor links, Get-in button, closing CTA, footer).
- Extracted AppShell from page.tsx (dashboard + toasts wiring); Header gained exit button + session wallet identity (shortAddress).
- page.tsx rewritten as orchestrator: engine loop mounted at root (market runs on landing too), AnimatePresence view switching, ConnectGate + SlotWipe + noise overlay.
- Fixed fmtPrice RangeError caught live in browser verification (min>max fraction digits) — clamped min to maxFrac.
- Verification (agent-browser): landing render + all sections, Get in → gate → Phantom → connect sequence → wipe → #/app, buy 500 USDC → locked → batch cleared at P* 152.469 → 3.2794 SOL auto-claimed (balance math exact), exit wipe → #/, browser back → #/app state restored, mobile 390px landing+strip, console clean, lint clean.

Stage Summary:
- Deliverable: two-act product at / — landing (#/, cinematic pitch with live proof) and exchange (#/app, full trading) joined by the SlotWipe signature transition; session wallet persists across refresh/back-button.
- All golden paths browser-verified; lint + dev.log clean after fmtPrice fix.

---
Task ID: 3
Agent: main (Super Z)
Task: Implement the Colosseum judge checklist — real Solana toolchain build, judge-proof test suite (concurrency / anti-sandwich / CU benchmark), hardened crank, devnet deploy path, faucet + Value Protected UI.

Work Log:
- Installed the full Solana toolchain in-sandbox: agave CLI v4.3.0 (solana, cargo-build-sbf, solana-test-validator) + rust 1.85 + platform-tools pinning (v1.52 works; v1.57 causes "Access violation/Overlapping copy" on anchor 0.30 bytecode).
- Generated program keypair 9g5bEoAjg8Eqs34J9yqrJossk8GDLEMxNfzVQ625jLAD, baked into declare_id! + Anchor.toml; built slot.so (418KB, SBFv2).
- Fixed 8 real program bugs surfaced by first-ever compilation + runtime: anchor 0.31 token_account:: syntax → 0.30 token::; lp_mint made a PDA (seeds + bump); missing #[account(mut)] on withdraw/deposit pool; has_one → explicit vault constraint checks; vaults declared as program PDAs (init requires PDA seeds to sign); check-order bug where place_order rejected the FIRST order of every slot (fresh batch slot_number=0 vs clock — init moved before the freshness check); TokenAccount.owner is the token authority (pool), not the program — owner-program check reads AccountInfo.owner.
- Hand-crafted the full IDL (target/idl/slot.json) with correct discriminators (sha256 namespace preimages), account/event types, writable/signer flags and program addresses; client + crank consume it directly.
- Rewrote tests/judge.test.ts (self-contained) + repaired tests/slot-core.test.ts account lists; runner-agnostic setup (first-test bootstrap + shared promise) works under mocha AND bun test; raw skipPreflight/maxRetries-0 sends with future-slot targeting (waitUntilSlot(slot−1)) for deterministic same-slot landing; meta.err verification (skipPreflight failures still confirm).
- Judge proofs ALL PASS on solana-test-validator: (1) 5 concurrent txs (3 buys/2 sells) land in ONE slot — orderCount=5, aggregates exact, uniform price ≈151.62756267639 (rel. dev < 1e-7); (2) anti-sandwich — bot first (190.025999266007) vs retail last (190.026006199104) identical to 8 decimals, extraction ZERO, plus exact closed-form assert pNum==R_a+A_in && pDen==R_b+B_in; (3) CU benchmark — clear_slot_batch = 8,196 CU, place_order 25,318/19,314 CU (all < 4% of the 200k budget), logged in a table.
- Hardened crank/index.ts: pending-slot queue (no dropped transitions), retry + exponential backoff with fresh blockhash per attempt, preflight skip of empty/cleared batches, priority fee, VersionedTransaction, balance warning, 30s heartbeat with rolling clear latency, graceful SIGINT.
- Added scripts/test-local.sh (boots validator with 2s slots for deterministic same-slot tests, deploys, runs bun test) and scripts/deploy-devnet.sh (balance check, rent estimate, deploy, explorer links, next steps).
- Frontend: engine/store/hook faucet() (+10,000 USDC +50 SOL) with a droplet button in the header; per-order "Value Protected · vs continuous AMM" box in SwapCard comparing the batch's pre-fee P* fill against cpOut on the same input (shows +$130 on a 25,000 USDC order; "$0.00 · zero sandwich surface" for small orders).
- Devnet deploy blocked in-sandbox: api.devnet.solana.com airdrop is IP-rate-limited and faucet APIs are captcha-gated — deploy is one command (scripts/deploy-devnet.sh) for any funded keypair; program binary + IDL + crank config are ready.
- Fixed a dev-server OOM: Tailwind 4's scanner was walking the 3GB .toolchain/ and slot-amm/target/ — excluded via .gitignore; Turbopack memory limit set; AppShell code-split via next/dynamic (fixed default-export issue); landing now compiles in seconds.
- Verification: full judge suite green (4/4), lint 0 errors, landing → gate → Phantom → exchange → faucet → MAX-order Value Protected box all browser-verified.

Stage Summary:
- Deliverables: working SBF binary + judge-proof test suite (4/4 green with real CU numbers), hardened crank, deploy scripts, faucet + Value Protected UI, README checklist mapping.
- Known limitation: devnet airdrop blocked from this sandbox IP — deployment must be run from a funded environment via scripts/deploy-devnet.sh.

---
Task ID: 4
Agent: main (Super Z)
Task: Verify smart-contract correctness end-to-end after sandbox reset (toolchain, artifacts and IDL were wiped), regenerate everything, re-run the full judge suite, and prepare devnet deployment (blocked only on faucet SOL).

Work Log:
- Sandbox had been reset: .toolchain/, target/, node_modules all gone; only sources survived. Old program ID 9g5...jLAD keypair unrecoverable → generated new program keypair p19Q8aBBCZYdB25DXZ8PxoKWmsMPXtvMd9FYMZyrJ6E via node crypto (scripts/gen-keypair.js); keypairs persisted in slot-amm/keypairs/ (slot-deploy.json + payer-devnet.json) outside target/.
- Baked new program ID into declare_id!, Anchor.toml, tests fallbacks, README.
- Reinstalled toolchain: agave 4.3.0 tarball (84.8MB) + rustup 1.85.0 in .toolchain/; platform-tools pinned v1.52 (v1.57 breaks anchor 0.30 bytecode).
- Rebuilt slot.so (418,560 bytes, SBFv2); keypair pubkey matches declare_id!.
- Fixed math.rs unit-test compile error (&p borrow) → 3/3 unit tests green.
- Regenerated target/idl/slot.json via scripts/gen-idl.js (sha256 namespace discriminators). Anchor 0.30.1 quirks discovered empirically: needs top-level idl.address, idl.types entries for BOTH accounts and events, type name "pubkey" (not "publicKey"), and instruction-account flags read as writable/signer (emitted both conventions).
- Fixed scripts/test-local.sh: mktemp-created payer file made solana-keygen refuse to overwrite (added --force); extended validator wait loop to 120s (genesis can take ~40s); bun timeout via --timeout=120000 flag (bunfig.toml [test].timeout silently ignored by bun 1.3.14).
- Judge tests 4/4 PASS repeatedly (5 concurrent same-slot orders, anti-sandwich bot-first/retail-last identical P*, CU benchmark: clear_slot_batch 8,196 CU, place_order 19k-33k CU).
- Repaired slot-core.test.ts (7/7 PASS): complete account lists (pool/tokenProgram/systemProgram/rent explicit — anchor 0.30.1 has no auto-fill), slot-deterministic order landing (fire during slot L-1 → executes in L, maxRetries 0, skipPreflight true — preflight would check seeds against the CURRENT clock and fail), concurrent pair firing for same-batch orders, raw token-account/mint helpers (spl-token sendAndConfirm blockhash cache poller starves under 2s slots), u128 fields decode as bigint primitives, price assertions use PRE-clear reserves, balance-delta assertions subtract pre-claim balances.
- Full suite: 11/11 PASS, exit 0 (note: /tmp fills with validator ledgers between runs — rm -rf /tmp/slot-amm-ledger.*).
- Devnet deployment: RPC reachable; program account absent (value null); airdrop 429/IP-rate-limited (official faucet now requires Cloudflare captcha + GitHub login; proxies blocked). payer-devnet.json address 3rtGdg464MtaEucpLqFN3eRpaxDWjhSqbqWQPXysafmV needs ~5 SOL from a human browser session. deploy-devnet.sh updated to use persistent keypairs; new scripts/init-devnet-pool.{mjs,sh} create demo mints + pool + 151.5 liquidity + print crank command.

Stage Summary:
- Contracts: written, compiled (slot.so), IDL regenerated, 11/11 tests green on a real validator — correctness re-proven from a cold sandbox.
- Deployment: ONE human step remains — fund keypairs/payer-devnet.json (3rtGdg...afmV) with ~5 devnet SOL at https://faucet.solana.com; then `bash scripts/deploy-devnet.sh` + `bash scripts/init-devnet-pool.sh` + crank finish the job from here.

---
Task ID: 5
Agent: main (Super Z)
Task: Deploy the Slot AMM to Solana Devnet with user-funded SOL, run the crank, and prove the full lifecycle end-to-end on-chain.

Work Log:
- User funded keypairs/payer-devnet.json (3rtGdg…afmV) with 5 devnet SOL. Sandbox was reset again → reinstalled toolchain (agave 4.3.0 tarball + rustup 1.85) and slot-amm deps.
- Rebuilt slot.so: discovered cargo-build-sbf has --tools-version → pinned platform-tools v1.52 cleanly. Hit the SBF 4KB stack-frame limit on InitializePool::try_accounts (4784 > 4096) → fixed at source level: boxed Pool accounts in initialize/deposit/withdraw + dropped the Rent sysvar from InitializePool (v1.52 rustc lacks -sbf-stack-size). Static checker still warns (4664) but runtime is proven fine (agave v4 dynamic frames) — 11/11 tests re-passed.
- Deploy fixes for agave v4.3: removed --payer/--max-len-retries (use --fee-payer).
- DEPLOYED: program p19Q8aBBCZYdB25DXZ8PxoKWmsMPXtvMd9FYMZyrJ6E (deploy sig XfyvhuaeE26bzsWEHLzmZBzq4U9PxRZ3GnkTRtMZw9EraSaAnBfsxjmK321FevLugFDnvzaMFzSzgc8sReNJgeC).
- init-devnet-pool.mjs fixes: spl-token 0.4.x renames (ACCOUNT_SIZE, Connection.getMinimumBalanceForRentExemption), anchor 0.30 .transaction() is async (send() awaits + accepts Transaction or array), always mintTo (idempotent re-runs).
- DEVNET POOL LIVE: pool Yg1Y3Vp8fSN2KEA647q8DxDrpvkYahQD3SU4KthrZbq · mint A(SlotUSD 6dp) 6H8GCLah4fiTdbDv2Lz88DLkJxyX73dVKXU5aTPRdco4 · mint B(SlotSOL 9dp) 8xjFEQi3Lj3wtEyrXAY3VTJFn6ikjGFFxdHE3fnoV8z8 · vaults AdGmAd2X…/8YmEmLcc… · 2,000,000 A + 13,200 B seeded (P*≈151.5), fee 20/10000.
- Rewrote crank/index.ts v2 for public-RPC reality: event-driven (pool-account websocket push marks the slot holding orders; onSlotChange only drains an in-memory queue), 15s safety poller, 45s downtime healer via getMultipleAccounts batch-PDA probe (getSignaturesForAddress is 429-throttled on public devnet), staleness watchdog + resubscribe, unhandledRejection/uncaughtException keep-alive, retry+backoff with fresh blockhash. Added Bun.serve faucet on :8787 (POST /faucet {wallet} → +10,000 A + 50 B, ATA auto-create, 8s cooldown).
- Sandbox kills detached processes after ~1-3 min → scripts/crank-supervisor.sh auto-restarts the crank (works indefinitely on a real machine; in-sandbox relaunch per session).
- E2E insights: place_order must land in the exact slot its batch PDA is derived from; RPC processed view lags the tip by 1-3 slots → single-shot targeting always fails (Anchor 2006 ConstraintSeeds). Solution: fire a SPREAD of candidates (p+1..p+4) — exactly one lands. scripts/devnet-e2e.mjs implements it + CLAIM_SLOT claim-only mode.
- FULL DEVNET LIFECYCLE PROVEN (13.7s): place 500 A (3KhqtjNp…) → crank auto-clear batch #507829842 → claim EXACTLY 3.294233 B at P*=151.78 (3YPmpka…). Two earlier orders also settled (4o6syEKM…, 2p6XQRS4…). Reserve conservation exact on-chain. Manual clear tool: scripts/clear-slot.mjs.

Stage Summary:
- Slot AMM is LIVE ON DEVNET: program + funded pool + working permissionless crank + faucet. Judge test suite 11/11 local, E2E exact-price proof on devnet. Balance remaining ~2.8 SOL (crank ops + faucet mints don't consume SOL beyond fees).
- Next: frontend devnet wiring (real wallet injection, on-chain orders, live slot progress, chain batch panel).

---
Task ID: 6
Agent: main (Super Z) + full-stack-developer (UI wiring, timed out post-implementation but files complete)
Task: Wire the frontend to the live devnet deployment — real wallets, on-chain orders, live slot progress, chain panel, faucet.

Work Log:
- Added @solana/web3.js@1.98.2 + @coral-xyz/anchor@0.30.1 + @solana/spl-token@0.4.15 to the main app; IDL copied to src/lib/slot/idl.json.
- Wrote src/lib/slot/chain.ts myself (correctness-critical): wallet injection (Phantom/Solflare/Backpack, no wallet-adapter), PDA derivation, pool/batch/order reads (getMultipleAccounts), wallet-signed placeOrder with slot targeting + auto-retry, claimOrder, faucet client, MINTS constants.
- full-stack-developer subagent implemented the UI before timing out (files complete, lint clean): src/lib/slot/chainStore.ts (single-poller shared state: slot 1s / pool 3s / batches 3s / orders+balances 5s), src/components/slot/ChainPanel.tsx (reserves, P*, recent batches w/ explorer links, my orders w/ claim buttons, balances, faucet), src/app/api/devnet-rpc/route.ts (JSON-RPC proxy so browser traffic dodges shared-IP 429s), ConnectGate real-wallet path (detects extensions, real connect + faucet + terminal sequence; falls back to sim when not installed), SwapCard devnet branch (wallet-signed place_order with onStatus progress + toast explorer link), SlotProgress real-slot badge, Header DEVNET chip + balances.
- My post-fix: SwapCard batch label used the frozen pool cursor → switched to the live tip (chainSlot); label now ticks with real devnet slots (#507,839,191 → #507,839,200 in 2s).
- Browser verification (agent-browser): landing renders clean; gate shows Phantom/Solflare/Backpack "not installed" detection chips + guest/SIMULATION card; unavailable-wallet click falls back to sim gracefully; guest exchange unchanged (sim batch numbers, no ChainPanel); devnet mode renders ChainPanel with REAL chain data (batch #507,829,842 from the E2E run, program/pool explorer links, faucet button); zero page errors (only web3.js 429 retry chatter).
- Faucet proven end-to-end: POST :8787/faucet returned ok + signature 4bNJa6gBH8nKY2TPqQHurHVbRciheMFYxTHgjcKEgFYaRaAiTPVG9wtkxVXUJSgzcYKRiH3Yus31sf3r8C55mYSg (10,000 SlotUSD + 50 SlotSOL minted on devnet). Note: sandbox shares one egress IP — devnet 429s need patience here; the Next RPC proxy + crank retry/backoff absorb them in real use.
- Crank relaunched under supervisor (scripts/crank-supervisor.sh) — in-sandbox it gets reaped every few minutes (environment artifact); on a user machine it runs indefinitely.

Stage Summary:
- COMPLETE JUDGE CHECKLIST: (1) Anchor program live on devnet p19Q8aBBCZYdB25DXZ8PxoKWmsMPXtvMd9FYMZyrJ6E with pool Yg1Y3Vp8fSN2KEA647q8DxDrpvkYahQD3SU4KthrZbq; (2) permissionless crank w/ faucet on :8787; (3) frontend real-wallet devnet mode + guest sim mode; (4) 11/11 test suite incl. concurrency/anti-sandwich/CU proofs; (5) E2E exact-price settlement proven on-chain three times. Remaining (user side): 3-min demo video; run crank + frontend on their machine for judging.
---
Task ID: 7
Agent: main (Super Z)
Task: Fix browser console "429 Too Many Requests · Retrying after 500ms/1s/2s/4s" errors (Next.js 16.1.3 Turbopack).

Work Log:
- Root cause chain diagnosed: (1) ChainPanel's devnet polling loop issued ~11-20 RPC req/s — fetchRecentBatches fired 10 individual fetchNullable per 3s tick and fetchMyOrders re-probed a 2,500-slot window (25 getMultipleAccounts calls) every 5s; (2) api.devnet.solana.com rate-limits per IP — both the shared preview egress AND the sandbox server IP got throttled; (3) each 429 triggered @solana/web3.js's internal retry loop (verified at lib/index.esm.js:5043) which console.errors "Server responded with 429 … Retrying after Xms" up to 5 times with 500→1000→2000→4000ms backoff — the exact console spam the user saw, surfaced as hard Console Errors by the Next dev overlay, while retrying multiplied load 5×.
- Rewrote /api/devnet-rpc into a rate-controlled proxy: read-only method allowlist with per-method micro-TTL cache (getSlot 400ms … getGenesisHash 1h), in-flight coalescing (N identical concurrent calls = 1 upstream call), global semaphore (5 concurrent upstream, 2.5s queue timeout → 429 + Retry-After so callers back off), 8s upstream timeout, bounded cache (300 entries), mutating methods (sendTransaction/requestAirdrop) strict passthrough, never cached.
- Rewrote browser RPC layer in src/lib/slot/chain.ts: rpcFetch now routes EVERY call through the same-origin proxy first (server egress is the single controlled path to devnet), one silent 350ms retry, direct browser→devnet only as last resort; Connection now uses disableRetryOnRateLimit:true which kills web3.js's console.error retry loop at the source; fetchRecentBatches = ONE getMultipleAccounts call + program.coder.accounts.decode("SlotBatch") instead of 10 fetches; getTokenBalances = ONE multi-call ([wallet, ataA, ataB]) + AccountLayout.decode instead of 3 calls; fetchMyOrders redesigned as an INCREMENTAL scanner (module-level knownOrderSlots + scannedThrough, ORDER_SCAN_WINDOW=300 full rescan on load/refreshSeq/long-gap, ORDER_DELTA_CAP=48 per tick, 2 multi-calls per tick max) with trackPlacedSlot() hooked into placeOrder so new orders appear on the next tick; ChainPanel passes {full:true} when refreshSeq changes (claim/faucet/place all bump it).
- Steady-state frontend load: ~1.9 RPC req/s observed (was ~20/s), and proxy coalescing further dedups upstream.
- Verified end-to-end with agent-browser: injected non-guest session wallet → ChainPanel mounted in devnet mode → 50s polling window showed ZERO 429s and zero console errors (before: constant 429 spam); panel renders live decoded chain state (Reserve A 2,002,000 SlotUSD / Reserve B 13,186 SlotSOL / implied price 151.8 / slot 507,847,466 / real payer balances 120k SlotUSD + 1,113 SlotSOL + 2.8456 SOL) proving the new batched-decode path works against the deployed program; curl test proved coalescing (call1 x-slot-rpc-cache: miss, calls 2-3: hit within TTL); tsc/lint clean for changed files (remaining errors pre-existing baseline).

Stage Summary:
- Deliverable: quiet, resilient RPC pipeline — proxy coalescing + concurrency cap, proxy-first browser routing, no-retry web3.js, batched/incremental reads (~10× load reduction, 0 429s, 0 console errors in verification).
- Files changed: src/app/api/devnet-rpc/route.ts (rewritten), src/lib/slot/chain.ts (RPC routing + batched reads + incremental order scan), src/components/slot/ChainPanel.tsx (refreshSeq full-rescan wiring + doc comments).
