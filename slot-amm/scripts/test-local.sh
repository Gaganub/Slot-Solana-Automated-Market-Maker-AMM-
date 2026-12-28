#!/bin/bash
# Slot AMM — run the full integration + judge-checklist suite against a
# local solana-test-validator. Works with or without the Anchor CLI:
#   bash scripts/test-local.sh
#
# Env overrides:
#   SOLANA_BIN   dir containing solana-test-validator / solana (default: auto-detect)
set -euo pipefail
cd "$(dirname "$0")/.."

# ── locate toolchain ────────────────────────────────────────────────────────
SOLANA_BIN="${SOLANA_BIN:-}"
if [[ -z "$SOLANA_BIN" ]]; then
  for d in "$HOME/.local/share/solana/install/active_release/bin" \
           "/home/z/my-project/.toolchain/solana-release/bin" \
           "$HOME/.cargo/bin"; do
    [[ -x "$d/solana-test-validator" ]] && SOLANA_BIN="$d" && break
  done
fi
[[ -n "$SOLANA_BIN" ]] || { echo "solana-test-validator not found — install the Agave CLI"; exit 1; }
export PATH="$SOLANA_BIN:$PATH"
echo ">> using solana binaries from $SOLANA_BIN"

PROGRAM_SO="target/deploy/slot.so"
PROGRAM_ID=$("$SOLANA_BIN/solana-keygen" pubkey "$PWD/target/deploy/slot-keypair.json")
[[ -f "$PROGRAM_SO" ]] || { echo "missing $PROGRAM_SO — run 'anchor build' (or cargo-build-sbf) first"; exit 1; }

# ── start a validator with the program + slower slots ──────────────────────
# --ticks-per-slot 320 → ~2s slots: widens the same-slot window so the
# 5-concurrent-tx and bot-first/retail-last tests are deterministic.
LEDGER=$(mktemp -d /tmp/slot-amm-ledger.XXXX)
echo ">> starting solana-test-validator (ledger=$LEDGER)"
"$SOLANA_BIN/solana-test-validator" \
  --ledger "$LEDGER" \
  --bpf-program "$PROGRAM_ID" "$PROGRAM_SO" \
  --ticks-per-slot 320 \
  --reset \
  > /tmp/slot-amm-validator.log 2>&1 &
VALIDATOR_PID=$!
trap 'kill $VALIDATOR_PID 2>/dev/null || true' EXIT

echo ">> waiting for validator…"
for i in $(seq 1 240); do
  if "$SOLANA_BIN/solana" -u localhost get-slot > /dev/null 2>&1; then break; fi
  sleep 0.5
done

export ANCHOR_PROVIDER_URL="http://127.0.0.1:8899"
export ANCHOR_WALLET="$(mktemp /tmp/slot-amm-payer.XXXX.json)"
echo ">> keygen new…"
"$SOLANA_BIN/solana-keygen" new --no-bip39-passphrase -s --force -o "$ANCHOR_WALLET" || { echo "KEYGEN FAILED rc=$?"; exit 1; }
echo ">> keygen ok, airdropping…"
"$SOLANA_BIN/solana" airdrop 100 "$ANCHOR_WALLET" --url localhost > /dev/null 2>&1 || \
"$SOLANA_BIN/solana" airdrop 10 "$ANCHOR_WALLET" --url localhost > /dev/null 2>&1 || true
echo ">> airdrop done, balance: $("$SOLANA_BIN/solana" balance --url localhost --keypair "$ANCHOR_WALLET" 2>&1 | head -1)"

echo ">> running test suite (bun test)"
# --timeout: chain-heavy tests (slot transitions) need far more than bun's 5s default
bun test --timeout=120000 tests/
EXIT=$?

kill $VALIDATOR_PID 2>/dev/null || true
exit $EXIT
