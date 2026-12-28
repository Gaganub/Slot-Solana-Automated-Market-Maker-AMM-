# Quickstart — Run Slot AMM locally

Slot AMM settles every order signed during a Solana slot at a **single uniform price**, eliminating
sandwich attacks by design. This guide gets the exchange UI + crank running against the
**already-deployed devnet program**.

- **Program:** `p19Q8aBBCZYdB25DXZ8PxoKWmsMPXtvMd9FYMZyrJ6E` (devnet)
- **Pool:** `Yg1Y3Vp8fSN2KEA647q8DxDrpvkYahQD3SU4KthrZbq` (devnet)
- **Fee:** 0.20% (20 / 10,000), applied at claim to the net-imbalance leg only

> No real money, no mainnet risk. Everything below runs on Solana **devnet**.

---

## 1 · Prerequisites

- **[Bun](https://bun.sh)** (package manager / runtime for the frontend + crank)
- A browser wallet: **[Phantom](https://phantom.app)**, **[Solflare](https://solflare.com)**, or **[Backpack](https://www.backpack.exchange)**
- *(Optional, for the test suite / re-deploy)* [Agave CLI](https://github.com/anza-xyz/agave) + Rust toolchain

---

## 2 · Install

```bash
# repo root
bun install

# crank worker
cd slot-amm && bun install && cd ..
```

---

## 3 · Start the exchange

```bash
# terminal 1 — Next.js app on http://localhost:3000
bun run dev
```

Open **http://localhost:3000**.

---

## 4 · Start the crank + faucet

The crank watches the pool and calls `clear_slot_batch` the instant a new slot starts, so your
orders settle ~400ms after you place them. It also serves a one-click devnet **faucet** on `:8787`
that mints 10,000 SlotUSD + 50 SlotSOL.

```bash
# terminal 2
cd slot-amm/crank && bun install && \
  RPC_URL=https://api.devnet.solana.com \
  PROGRAM_ID=p19Q8aBBCZYdB25DXZ8PxoKWmsMPXtvMd9FYMZyrJ6E \
  POOL_ADDRESS=Yg1Y3Vp8fSN2KEA647q8DxDrpvkYahQD3SU4KthrZbq \
  CRANK_KEYPAIR=$PWD/../keypairs/payer-devnet.json \
  bun run index.ts
```

> The crank is **permissionless** — anyone can run it. `CRANK_KEYPAIR` only needs a little devnet
> SOL to pay for the clear transactions (a tiny priority tip incentivizes landing in the first
> block of the new slot). If you don't have the deploy keypair, generate any fresh keypair and
> fund it (step 5).
>
> A supervised loop is also available: `bash scripts/crank-supervisor.sh` (it hard-codes the
> devnet pool + keypair paths, so only use it once those keypairs exist locally).

---

## 5 · Connect a wallet & faucet

1. In your wallet extension, switch the network to **Devnet** (Settings → Developer Settings).
2. Get devnet **SOL for gas** from <https://faucet.solana.com> (captcha + GitHub login).
3. Go back to **http://localhost:3000 → GET IN → connect wallet**.
   The handshake auto-detects your wallet, derives the pool/batch/order PDAs, and calls the
   crank faucet to mint **10,000 SlotUSD + 50 SlotSOL**.

No wallet? Click **Continue as guest** — the dashboard runs the exact on-chain clearing math as a
local simulation (same prices, same batches), just without signing transactions.

---

## 6 · Trade

1. Enter an amount → **Lock into Batch**.
2. Watch your order join the **live slot batch** (the SlotStrip shows the active slot + a
   countdown to the next clear).
3. When the slot rolls over (~400ms), the crank clears it on-chain and your order fills at the
   uniform `P*`.
4. **Claim** (or leave auto-claim on) — tokens land in your wallet. If the uniform price violated
   your `min_amount_out`, the order is refunded in the input token instead.

**The killer demo:** open two browser windows with two different wallets. Place a large "bot"
order *first* and a small "retail" order *last* in the **same slot**. Both fill at the
**identical price** — on a sequential AMM the bot would have moved the price against the retail
order. That is MEV elimination, live.

---

## 7 · Troubleshooting

| Symptom | Fix |
|---|---|
| Orders never clear | crank not running, or `POOL_ADDRESS` wrong. Check the crank terminal for heartbeats. |
| `429` / rate-limit spam in the console | devnet is IP-rate-limited. The app routes RPC through its own `/api/devnet-rpc` proxy with coalescing + caching; just retry. The crank retries with backoff automatically. |
| `AnchorError 2006 ConstraintSeeds` when placing an order | the order must land in the exact slot its batch PDA is derived from. The client auto-retries with a slot spread; ensure your wallet is on devnet and the crank is live. |
| Wallet not detected | install Phantom/Solflare/Backpack, refresh, or use **guest** mode. |
| `insufficient funds` on claim/clear | the crank keypair needs a little devnet SOL (step 5). |
| `target/deploy/slot.so` missing (when re-building) | run `anchor build` (or `cargo build-sbf`) inside `slot-amm` first — see the repo README "Run the test suite". |

---

## 8 · Run the on-chain test suite (optional)

```bash
cd slot-amm
anchor build   # or: cargo build-sbf --arch v2 --tools-version v1.52 --manifest-path programs/slot/Cargo.toml
bash scripts/test-local.sh     # boots a local validator + runs all 11 tests
```

Expected: **11 pass, 0 fail**. The suite proves the core guarantees end-to-end against the real
program binary (concurrent same-slot settlement, the anti-sandwich proof, closed-form math, and
the `clear_slot_batch` compute-unit budget).

---

## 9 · Re-deploy from scratch (optional)

Devnet keys live in `slot-amm/keypairs/` (git-ignored — generate them locally). With a funded
payer keypair:

```bash
cd slot-amm
anchor build
bash scripts/deploy-devnet.sh          # deploys target/deploy/slot.so
bash scripts/init-devnet-pool.sh       # mints demo tokens + creates pool + seeds liquidity
```

Then point the crank at the new `POOL_ADDRESS` printed by `init-devnet-pool.sh`.
