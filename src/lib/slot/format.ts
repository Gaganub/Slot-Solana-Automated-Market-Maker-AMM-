/** Number/token formatting helpers for the Slot AMM dashboard. */

export function fmtToken(raw: bigint, decimals: number, maxFrac = 4): string {
  const neg = raw < 0n;
  const abs = neg ? -raw : raw;
  const whole = abs / 10n ** BigInt(decimals);
  const frac = (abs % 10n ** BigInt(decimals)).toString().padStart(decimals, "0").slice(0, maxFrac);
  const wholeStr = whole.toLocaleString("en-US");
  const fracTrimmed = frac.replace(/0+$/, "");
  return `${neg ? "-" : ""}${wholeStr}${fracTrimmed ? `.${fracTrimmed}` : ""}`;
}

export function fmtNum(n: number, maxFrac = 2, minFrac = 0): string {
  return n.toLocaleString("en-US", { maximumFractionDigits: maxFrac, minimumFractionDigits: minFrac });
}

export function fmtPrice(n: number, maxFrac = 2): string {
  // Intl throws RangeError when minimumFractionDigits > maximumFractionDigits.
  const min = Math.min(2, maxFrac);
  return n.toLocaleString("en-US", { maximumFractionDigits: maxFrac, minimumFractionDigits: min });
}

/** Compact USD-style: $1.24M / $8,412 / $913 */
export function fmtUsd(n: number): string {
  if (Math.abs(n) >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (Math.abs(n) >= 10_000) return `$${Math.round(n).toLocaleString("en-US")}`;
  return `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

export function fmtUsdExact(raw: bigint, decimals: number): string {
  const v = Number(raw) / 10 ** decimals;
  return `$${v.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

export function pct(n: number, digits = 1): string {
  return `${(n * 100).toFixed(digits)}%`;
}
