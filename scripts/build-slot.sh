#!/bin/bash
# Build the Slot AMM program (pinned platform-tools v1.52, 8192-byte stack).
set -euo pipefail
cd /home/z/my-project/slot-amm

export RUSTUP_HOME=/home/z/my-project/.toolchain/rustup
export CARGO_HOME=/home/z/my-project/.toolchain/cargo
export PATH=/home/z/my-project/.toolchain/cargo/bin:/home/z/my-project/.toolchain/solana-release/bin:$PATH

# Keep the stable program id keypair in place (matches declare_id!)
cp -f keypairs/slot-deploy.json target/deploy/slot-keypair.json

cargo-build-sbf --tools-version v1.52 "$@"

echo "--- artifact ---"
ls -la target/deploy/slot.so
solana-keygen pubkey target/deploy/slot-keypair.json
