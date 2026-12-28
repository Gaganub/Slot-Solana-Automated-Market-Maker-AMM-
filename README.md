<div align="center">

<img src="public/logo.svg" alt="Slot AMM logo" width="88" />

# Slot AMM

### One price per slot. Zero MEV by design.

A batch-clearing AMM on Solana that settles **every order signed during a 400ms slot at a single uniform price** — so transaction ordering stops being profitable and sandwich attacks become mathematically impossible.

[![Program: Live on Devnet](https://img.shields.io/badge/Program-Live%20on%20Devnet-14F195?style=flat-square&logo=solana)](https://explorer.solana.com/address/p19Q8aBBCZYdB25DXZ8PxoKWmsMPXtvMd9FYMZyrJ6E?cluster=devnet)
[![Anchor](https://img.shields.io/badge/Anchor-0.30.1-8A2BE2?style=flat-square)](slot-amm/programs/slot/Cargo.toml)
[![Tests](https://img.shields.io/badge/Tests-11%2F11%20passing-22c55e?style=flat-square)](slot-amm/tests)
[![clear_slot_batch CU](https://img.shields.io/badge/clear__slot__batch-~8.2k%20CU-a855f7?style=flat-square)](#on-chain-proof)
[![Next.js](https://img.shields.io/badge/Next.js-16-black?style=flat-square)](package.json)
[![License](https://img.shields.io/badge/License-MIT-0ea5e9?style=flat-square)](LICENSE)

**[Run it locally](#quickstart)** · **[On-chain proof](#on-chain-proof)** · **[Smart contract](#the-smart-contract)** · **[Quickstart](#quickstart)** · **[Run the tests](#run-the-test-suite)**

<img src="docs/hero.png" alt="Slot AMM — one price per slot" />

</div>

---

## The problem: on today's AMMs, *ordering* is money

Every swap on a conventional AMM (Uniswap-style) executes **sequentially against the reserves the instant it arrives**. That makes the *position* of a transaction in the block valuable — and an entire industry exists to exploit it:

- **Sandwich attacks** — a bot sees your pending swap, jumps ahead of it, and exits behind it, pocketing the price impact you paid for.
- **Latency sniping** — colocated bots win the race to trade first on every new piece of information.
- **Ordered-flow extraction** — validators and relays auction the right to sort your trade.

The victim always pays. On Solana, where blocks (slots) are produced every ~400ms, this race never stops.

## The fix: one uniform price per slot

Slot AMM synchronizes trading with Solana's clock. Orders are not executed one by one — they are **locked into the batch of the current slot**, and when the slot closes, the whole batch clears at a single closed-form price:

```
P* = (R_a + A_in) / (R_b + B_in)
```

where `R_a`, `R_b` are the pool reserves and `A_in`, `B_in` are the aggregated orders in that slot. Because **everyone in the slot receives the identical price**, there is nothing to gain by being first, last, or in between:

- Reordering within a slot changes nothing — your fill price is the batch price.
- Sandwiching the same slot is worthless: the "victim" and the "attacker" settle at the same `P*`.
- Overlapping buy and sell volume **crosses peer-to-peer** inside the batch with zero pool slippage.
- Only the **net imbalance** is routed through the constant-product reserves, so LPs bear less flow than gross volume suggests.
- Clearing is a single O(1) computation on-chain — no loops, no auctions, ~8.2k compute units.

> The batch PDA is derived from the **slot number itself** (`seeds = ["batch", pool, slot]`), so the batch a trade joins is a property of *when* it executed — not of who sent it first.

## How a trade flows

```mermaid
sequenceDiagram
    autonumber
    participant T as Trader
    participant P as Slot Program
    participant C as Crank Bot

    Note over T,P: Slot N opens — ~400ms order window
    T->>P: place_order(amount_in, min_amount_out)
    Note right of P: funds lock in the program vault,<br/>batch totals accumulate
    T->>P: place_order(...) — more orders, in any order
    Note over C: slot N ends
    C->>P: clear_slot_batch()
    Note right of P: P* = (R_a + A_in) / (R_b + B_in)<br/>closed form, no loops
    T->>P: claim_tokens()
    Note right of P: payout at P* — or a full refund<br/>if min_amount_out was missed
```

Architecture at a glance:

```mermaid
flowchart LR
    UI[Exchange UI<br/>Next.js] -->|sign| W[Phantom / Solflare / Backpack]
    W -->|transaction| R[RPC proxy :3000/api/devnet-rpc]
    R --> P[Slot Program<br/>p19Q8…rJ6E]
    C[Crank bot :8787<br/>+ devnet faucet] -->|clear_slot_batch| P
    P --> V[(SPL token vaults)]
```

### Sequential AMM vs Slot AMM

| | Sequential AMM (Uniswap-style) | Slot AMM |
|---|---|---|
| Execution | each swap moves the price instantly | all orders in a slot settle at one price |
| Ordering | first = best price — frontrunning pays | irrelevant — everyone gets `P*` |
| Sandwich attack | profitable | mathematically worthless within a slot |
| Overlapping flow | pays pool slippage | crosses peer-to-peer, zero slippage |
| What hits reserves | gross flow | net imbalance only |
| Clearing cost | one swap per transaction | one closed-form computation per batch |

## Screenshots

Real trades, live on devnet — captured from the end-to-end wallet flow (connect → faucet → buy → sell → claim):

<table>
<tr>
<td><img src="docs/screenshots/01-connect.png" alt="Connect wallet" /></td>
<td><img src="docs/screenshots/02-app.png" alt="Exchange app + faucet" /></td>
</tr>
<tr>
<td><sub><b>1 · Connect</b> — the wallet handshake derives PDAs, auto-faucets devnet test tokens and reads live pool state.</sub></td>
<td><sub><b>2 · App &amp; Faucet</b> — the exchange UI; the header droplet mints 10,000 SlotUSD + 50 SlotSOL from the crank faucet.</sub></td>
</tr>
<tr>
<td><img src="docs/screenshots/03-buy.png" alt="Buy order locked into batch" /></td>
<td><img src="docs/screenshots/04-sell.png" alt="Sell order in the same batch" /></td>
</tr>
<tr>
<td><sub><b>3 · Buy</b> — the order is locked into the current slot's batch; the toast links straight to the transaction on Solana Explorer.</sub></td>
<td><sub><b>4 · Sell</b> — the opposite side lands in the same batch; overlapping flow nets out in the internal netting zone before touching the pool.</sub></td>
</tr>
</table>

<img src="docs/screenshots/05-claim.png" alt="Claim settled at the uniform clearing price" />

<div align="center"><sub><b>5 · Claim</b> — payout at the uniform clearing price; live P* and batch-composition charts update as batches settle. Every signature in the panel opens on Solana Explorer.</sub></div>

More of the live UI:

<table>
<tr>
<td><img src="docs/screenshots/mev.png" alt="MEV killer section" width="280" /></td>
<td><img src="docs/screenshots/mechanics.png" alt="Mechanics timeline" width="280" /></td>
<td><img src="docs/screenshots/strip.png" alt="Live slot strip" width="280" /></td>
</tr>
<tr>
<td align="center"><sub>MEV Killer — ordering advantage = zero</sub></td>
<td align="center"><sub>Mechanics — the 4-phase clearing timeline</sub></td>
<td align="center"><sub>Live slot strip — real-time progress</sub></td>
</tr>
<tr>
<td><img src="docs/screenshots/drawer.png" alt="Order drawer" width="280" /></td>
<td><img src="docs/screenshots/desktop.png" alt="Desktop exchange view" width="280" /></td>
<td><img src="docs/screenshots/mobile.png" alt="Mobile layout" width="280" /></td>
</tr>
<tr>
<td align="center"><sub>Order drawer — history &amp; claim</sub></td>
<td align="center"><sub>Desktop exchange view</sub></td>
<td align="center"><sub>Mobile layout (390px)</sub></td>
</tr>
</table>

## On-chain proof

Verified by the local test suite (real SBF build on a local validator) and by live devnet E2E:

| Property | Verified result |
|---|---|
| Same-slot uniform price | 5 concurrent orders (3 buys + 2 sells) land in **one slot** → all five fill at the identical `P* ≈ 151.62756267639` |
| Anti-sandwich | bot tx lands **first**, retail **last** → both fill at the on-chain `P*` (identical to 8 decimals) — ordering advantage extracted: **ZERO** |
| Closed-form math | `clearingPriceNumerator == R_a + A_in` and `clearingPriceDenominator == R_b + B_in` asserted **exactly** — no loops, O(1) |
| Compute units | `clear_slot_batch` ≈ **8,196 CU** · `place_order` ≈ 19k–33k CU — all < 4% of the 200k CU per-instruction budget |
| Live devnet E2E | order → crank auto-clear → claim at the on-chain `P*` (≈ 152 on the seeded pool) — **reserve conservation exact to the lamport** |
| Overflow safety | all clearing math in **u128 fixed-point** with `require!` solvency checks; 17 custom error codes (`SlotError`, 6000–6016) |
| Test suite | **11 / 11 passing** (judge checklist 4/4 + core lifecycle 7/7: concurrency, anti-sandwich, seeds race, CU budget, refunds) |

Live KPIs from the exchange dashboard (computed by the in-app simulator vs. a sequential counterfactual — these counters update as you trade, so values vary per session): **Toxic MEV Prevented**, **LP Capital Saved (LVR)**, and **Batch Efficiency** (share of flow that crossed peer-to-peer instead of hitting the pool). A sample session showed **~$3,737 toxic MEV prevented** across **727 orders**, **~$1,343 LP capital saved** via netting, and **18.1% batch efficiency**.

## The smart contract

The on-chain program is a **Rust / Anchor** project deployed and executable on Solana devnet:

```
Program ID : p19Q8aBBCZYdB25DXZ8PxoKWmsMPXtvMd9FYMZyrJ6E   (deployed & executable on devnet)
Pool       : Yg1Y3Vp8fSN2KEA647q8DxDrpvkYahQD3SU4KthrZbq
Fee        : 0.20% (20 / 10,000), applied at claim to the net-imbalance leg only
```

| Instruction | What it does |
|---|---|
| `initialize_pool` | create the pair, token vaults, LP mint and the first batch |
| `deposit_liquidity` | LPs fund reserves pro-rata and receive LP tokens |
| `withdraw_liquidity` | burn LP tokens, withdraw pro-rata reserves |
| `place_order` | lock `amount_in` into the **current slot's batch** (PDA seeded by `Clock::get()?.slot`) |
| `clear_slot_batch` | close the finished slot: compute `P*` in closed form, net flow P2P, route only the imbalance through reserves |
| `claim_tokens` | settle at `P*` — or refund in the input token if `min_amount_out` was violated |

Source layout:

```
slot-amm/programs/slot/src/
├── lib.rs                program entrypoint + 6 instructions
├── state.rs              Pool / SlotBatch / UserOrder account schemas
├── math.rs               closed-form clearing math (u128 fixed-point) + unit tests
├── errors.rs             custom error codes 6000–6016
└── instructions/
    ├── initialize.rs     pool + vaults + LP mint
    ├── deposit.rs        pro-rata LP deposits
    ├── withdraw.rs       burn LP → withdraw
    ├── order.rs          lock funds into the live slot batch
    ├── clear.rs          uniform-price settlement
    └── claim.rs          payout at P* / refund
```

Browse the full annotated source in [`slot-amm/programs/slot/src/`](slot-amm/programs/slot/src/lib.rs), or **inside the app** via the code icon in the header — it renders the same files with the deployed IDL (`src/lib/slot/idl.json`). Verify the deployment on [Solana Explorer](https://explorer.solana.com/address/p19Q8aBBCZYdB25DXZ8PxoKWmsMPXtvMd9FYMZyrJ6E?cluster=devnet).

> **Note on secrets:** `slot-amm/keypairs/` (the devnet deploy / payer keys) is **git-ignored** and is empty in this checkout. The program binary and IDL are in the repo; to recreate a funded pool, run `scripts/deploy-devnet.sh` + `scripts/init-devnet-pool.sh` from a funded environment.

## Quickstart

Everything runs on **Solana devnet** — no real money, no mainnet risk. The program is already deployed, so there is nothing to build to try the demo. Full step-by-step guide (with troubleshooting) lives in **[QUICKSTART.md](QUICKSTART.md)**.

**Prerequisites:** [Bun](https://bun.sh) and the [Phantom](https://phantom.app) / [Solflare](https://solflare.com) / [Backpack](https://www.backpack.exchange) browser wallet.

```bash
# 1 · install dependencies (frontend + crank)
bun install
cd slot-amm && bun install && cd ..

# 2 · start the exchange (terminal 1) → http://localhost:3000
bun run dev

# 3 · start the crank + faucet (terminal 2)
cd slot-amm/crank && bun install && \
  RPC_URL=https://api.devnet.solana.com \
  PROGRAM_ID=p19Q8aBBCZYdB25DXZ8PxoKWmsMPXtvMd9FYMZyrJ6E \
  POOL_ADDRESS=Yg1Y3Vp8fSN2KEA647q8DxDrpvkYahQD3SU4KthrZbq \
  CRANK_KEYPAIR=$PWD/../keypairs/payer-devnet.json \
  bun run index.ts
```

*(A supervised loop, `bash scripts/crank-supervisor.sh`, wraps the same command — it hard-codes the devnet pool + keypair paths, so use it only after you have created those keypairs locally.)*

Then:

1. Switch Phantom/Solflare to **Devnet** (Settings → Developer Settings) and grab free devnet SOL from [faucet.solana.com](https://faucet.solana.com) for gas.
2. Open **http://localhost:3000 → GET IN → connect wallet**. The handshake auto-mints **10,000 SlotUSD + 50 SlotSOL**.
3. Enter an amount → **Lock into Batch** → watch your order join the live slot batch.
4. When the slot rolls over (~400ms), the crank clears it on-chain and your order fills at the uniform `P*` — **claim** (or leave auto-claim on) and the tokens land in your wallet.

No wallet handy? **Continue as guest** runs the full on-chain math as a simulation — same prices, same batches, no signatures.

**The killer demo:** open two browser windows with two different wallets. Place a large "bot" order *first* and a small "retail" order *last* in the same slot. Both fill at the **identical price** — on a sequential AMM the bot would have moved the price against the retail order. That is MEV elimination, live.

## Run the test suite

Boots a private Solana validator and runs all 11 tests against the real program binary. One-time setup: install the [Agave CLI](https://github.com/anza-xyz/agave) and Rust, then:

```bash
cd slot-amm

# build the BPF program (~5–10 min, once). Either works:
anchor build
# or: cargo build-sbf --arch v2 --tools-version v1.52 --manifest-path programs/slot/Cargo.toml

# boot a local validator + run the 11-test suite
bash scripts/test-local.sh
```

Expected: **11 pass, 0 fail** (~3–4 min). The suite includes the deterministic anti-sandwich proof: an atomic same-transaction snipe of an active batch is rejected with `BatchStillActive` (error `6000`).

## Project structure

```
.
├── src/                          Next.js 16 exchange
│   ├── app/                      landing + exchange pages, api/devnet-rpc proxy
│   ├── components/landing/       Hero, Landing, Mechanics, MevKiller, SlotStrip
│   ├── components/slot/          SwapCard, BatchVisualizer, ChainPanel, FlowChart, …
│   ├── components/gate/          ConnectGate (wallet connect / guest simulation)
│   ├── hooks/useSlotProgram.ts   program-client seam (sim ↔ real RPC)
│   ├── lib/slot/                 engine.ts (sim), chain.ts (client), math.ts, idl.json
│   └── store/                    view store (page transitions)
├── slot-amm/                     ★ Solana program, crank, tests
│   ├── programs/slot/src/        Rust / Anchor AMM (the AMM)
│   ├── tests/                    judge.test.ts + slot-core.test.ts (11 tests)
│   ├── crank/                    slot-watching clear bot + faucet (:8787)
│   ├── scripts/                  build · test · deploy · E2E helpers
│   ├── Anchor.toml, Cargo.toml
│   └── keypairs/                 git-ignored — devnet test keys (regenerate locally)
├── public/                       logo.svg + in-app contract source browser
├── docs/                         README screenshots & hero
├── prisma/                       scaffolded schema (not used by the AMM)
├── examples/                     websocket reference (server.ts + frontend.tsx)
├── mini-services/                service scaffolding
├── scripts/                      root build / toolchain helpers
├── Caddyfile                     reverse proxy (:81 → :3000)
├── next.config.ts                standalone build
└── package.json
```

## Tech stack

| Layer | Technology |
|---|---|
| On-chain program | Rust · Anchor 0.30.1 · SPL Token |
| Exchange UI | Next.js 16 · React 19 · TypeScript · Tailwind CSS |
| Chain integration | @solana/web3.js · Anchor TypeScript · Phantom / Solflare / Backpack |
| Crank & faucet | Bun · TypeScript · WebSocket slot subscriptions |
| Testing | Anchor suite on a local validator · devnet E2E scripts |

## Links

- **Program:** [`p19Q8…rJ6E`](https://explorer.solana.com/address/p19Q8aBBCZYdB25DXZ8PxoKWmsMPXtvMd9FYMZyrJ6E?cluster=devnet) · **Pool:** [`Yg1Y…Zbq`](https://explorer.solana.com/address/Yg1Y3Vp8fSN2KEA647q8DxDrpvkYahQD3SU4KthrZbq?cluster=devnet)
- **Tokens:** [SlotUSD](https://explorer.solana.com/address/6H8GCLah4fiTdbDv2Lz88DLkJxyX73dVKXU5aTPRdco4?cluster=devnet) · [SlotSOL](https://explorer.solana.com/address/8xjFEQi3Lj3wtEyrXAY3VTJFn6ikjGFFxdHE3fnoV8z8?cluster=devnet) (devnet test tokens, minted by the faucet)
- **Run it locally:** [QUICKSTART.md](QUICKSTART.md) · **Program docs:** [slot-amm/README.md](slot-amm/README.md)
- **Program source:** [`slot-amm/programs/slot/src/lib.rs`](slot-amm/programs/slot/src/lib.rs)

---

<div align="center">
<sub>Built for the Colosseum Hackathon · Solana · DeFi/MEV</sub><br/>
<sub>MIT License — devnet test keys in <code>slot-amm/keypairs/</code> hold no real funds and are git-ignored.</sub>
</div>
