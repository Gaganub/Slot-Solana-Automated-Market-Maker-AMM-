#!/bin/bash
# Slot AMM — deploy the program to Solana Devnet and print everything the
# demo needs (program id, pool setup commands, explorer links).
#
#   bash scripts/deploy-devnet.sh
#
# Env:
#   KEYPAIR      payer/deploy keypair (default ~/.config/solana/id.json)
#   CLUSTER      default devnet
set -euo pipefail
cd "$(dirname "$0")/.."

CLUSTER="${CLUSTER:-devnet}"
KEYPAIR="${KEYPAIR:-keypairs/payer-devnet.json}"
SOLANA_BIN="${SOLANA_BIN:-}"
if [[ -z "$SOLANA_BIN" ]]; then
  for d in "$HOME/.local/share/solana/install/active_release/bin" \
           "/home/z/my-project/.toolchain/solana/release/bin" \
           "/home/z/my-project/.toolchain/solana-release/bin"; do
    [[ -x "$d/solana" ]] && SOLANA_BIN="$d" && break
  done
fi
export PATH="$SOLANA_BIN:$PATH"

SO="target/deploy/slot.so"
# Persistent program keypair (survives rebuilds — keeps the program id stable)
KP="${PROGRAM_KEYPAIR:-keypairs/slot-deploy.json}"
[[ -f "$SO" ]] || { echo "missing $SO — run 'anchor build' first"; exit 1; }

echo ">> cluster: $CLUSTER"
solana config set -u "$CLUSTER" > /dev/null
solana config set --keypair "$KEYPAIR" > /dev/null

BAL=$(solana balance | grep -oE '[0-9.]+' | head -1)
echo ">> payer balance: $BAL SOL"

# Program keypair (deterministic program id across redeploys)
if [[ ! -f "$KP" ]]; then
  solana-keygen new --no-bip39-passphrase -s -o "$KP" > /dev/null
fi
PROGRAM_ID=$(solana-keygen pubkey "$KP")
echo ">> program id: $PROGRAM_ID"

# Ensure rent-exempt lamports for the program (~2x program size in SOL).
NEEDED=$(solana rent "$SO" 2>/dev/null | grep -oE '[0-9.]+' | head -1 || echo "3")
echo ">> program rent requirement: ~$NEEDED SOL"

echo ">> deploying…"
solana program deploy "$SO" \
  --keypair "$KP" \
  --fee-payer "$KEYPAIR" \
  --url "$CLUSTER" \
  --with-compute-unit-price 20000

echo ""
echo "=============================================================="
echo "  Slot AMM deployed on $CLUSTER"
echo "  Program ID: $PROGRAM_ID"
echo "  Explorer:   https://explorer.solana.com/address/$PROGRAM_ID?cluster=$CLUSTER"
echo "=============================================================="
echo ""
echo "Next steps:"
echo "  1. Update declare_id! in programs/slot/src/lib.rs with:"
echo "     $PROGRAM_ID"
echo "     (then rebuild + redeploy once — the id must match the binary)"
echo "  2. Initialize a pool + fund the crank:"
echo "     PROGRAM_ID=$PROGRAM_ID bash scripts/init-devnet-pool.sh"
echo "  3. Start the crank:"
echo "     cd crank && PROGRAM_ID=$PROGRAM_ID POOL_ADDRESS=<pool> npm run start"
