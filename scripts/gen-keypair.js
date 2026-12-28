#!/usr/bin/env node
/**
 * gen-keypair.js — generate a Solana keypair without the Solana CLI.
 *
 * Solana keypair JSON = [ 32-byte ed25519 seed, 32-byte public key ].
 * Node's crypto exports ed25519 JWK: d = seed, x = public key.
 * Writes 64-byte JSON array + prints the base58 address.
 *
 * Usage: node gen-keypair.js <output.json>
 */
const { generateKeyPairSync } = require("node:crypto");
const fs = require("node:fs");

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function base58(buf) {
  let x = BigInt("0x" + buf.toString("hex"));
  let out = "";
  while (x > 0n) {
    out = B58[Number(x % 58n)] + out;
    x /= 58n;
  }
  // each leading zero byte becomes '1'
  for (const b of buf) {
    if (b !== 0) break;
    out = "1" + out;
  }
  return out || "1";
}

const outPath = process.argv[2];
if (!outPath) {
  console.error("usage: node gen-keypair.js <output.json>");
  process.exit(1);
}

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const pub = Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url");
const seed = Buffer.from(privateKey.export({ format: "jwk" }).d, "base64url");
if (seed.length !== 32 || pub.length !== 32) {
  console.error("unexpected key lengths", seed.length, pub.length);
  process.exit(1);
}
const full = Buffer.concat([seed, pub]); // 64 bytes — Solana format

fs.writeFileSync(outPath, JSON.stringify(Array.from(full), null, 0) + "\n");
fs.chmodSync(outPath, 0o600);
console.log(base58(pub));
