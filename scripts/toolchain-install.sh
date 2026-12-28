#!/bin/bash
# Slot AMM — background toolchain installer (agave CLI + rustup).
# Logs to /home/z/my-project/.toolchain/install.log
set -x
TC=/home/z/my-project/.toolchain
mkdir -p "$TC"
exec > "$TC/install.log" 2>&1

echo "=== [1/4] downloading solana-release v4.3.0 ==="
cd "$TC"
curl -sL --retry 3 -m 900 -o solana-release.tar.bz2 \
  "https://github.com/anza-xyz/agave/releases/download/v4.3.0/solana-release-x86_64-unknown-linux-gnu.tar.bz2" \
  || { echo "FATAL: download failed"; exit 1; }
ls -la solana-release.tar.bz2

echo "=== [2/4] extracting ==="
tar xjf solana-release.tar.bz2 || { echo "FATAL: extract failed"; exit 1; }
"$TC/solana-release/bin/solana" --version || { echo "FATAL: solana binary broken"; exit 1; }

echo "=== [3/4] installing rustup (minimal) ==="
export RUSTUP_HOME="$TC/rustup" CARGO_HOME="$TC/cargo"
curl -sSf --retry 3 -m 600 https://sh.rustup.rs -o rustup-init.sh
sh rustup-init.sh -y --profile minimal --default-toolchain 1.85.0 \
  || { echo "FATAL: rustup failed"; exit 1; }
"$TC/cargo/bin/cargo" --version

echo "=== [4/4] toolchain ready ==="
touch "$TC/READY"
echo "SUCCESS"
