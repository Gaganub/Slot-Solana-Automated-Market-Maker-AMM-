#!/bin/bash
# Slot AMM — initialize the demo pool on devnet (mints + pool + liquidity).
#
#   bash scripts/init-devnet-pool.sh
#
# Requires: keypairs/payer-devnet.json funded with devnet SOL
#           (https://faucet.solana.com — needs a human for the captcha).
# Env: RPC_URL, PAYER_KEYPAIR, MINT_A/MINT_B (optional, reuse mints)
set -euo pipefail
cd "$(dirname "$0")/.."
node scripts/init-devnet-pool.mjs
