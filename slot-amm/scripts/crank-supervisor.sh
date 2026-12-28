#!/bin/bash
# Slot AMM crank supervisor — keeps the clearing bot alive no matter what.
# Usage: setsid nohup bash scripts/crank-supervisor.sh > /dev/null 2>&1 &
cd /home/z/my-project/slot-amm/crank
LOG=/home/z/my-project/slot-amm/crank/crank.log

while true; do
  echo "[supervisor] $(date '+%H:%M:%S') starting crank…" >> "$LOG"
  env RPC_URL=https://api.devnet.solana.com \
      PROGRAM_ID=p19Q8aBBCZYdB25DXZ8PxoKWmsMPXtvMd9FYMZyrJ6E \
      POOL_ADDRESS=Yg1Y3Vp8fSN2KEA647q8DxDrpvkYahQD3SU4KthrZbq \
      CRANK_KEYPAIR=/home/z/my-project/slot-amm/keypairs/payer-devnet.json \
      bun run index.ts >> "$LOG" 2>&1
  RC=$?
  echo "[supervisor] $(date '+%H:%M:%S') crank exited rc=$RC — restart in 2s" >> "$LOG"
  sleep 2
done
