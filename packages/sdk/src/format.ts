/**
 * The one formatter. Turns a fixed-point bigint into a display string at the
 * edge, once. Truncates toward zero; never rounds a figure up.
 *
 *   formatFixed(1234567n, 6)                      -> "1.234567"
 *   formatFixed(1234567n, 6, { maxFraction: 2 })  -> "1.23"
 *   formatFixed(-25n, 0, { suffix: " bps" })      -> "-25 bps"
 *   formatFixed(null, 6)                          -> "unavailable"
 */
export interface FormatOptions {
  /** Most fraction digits to keep. Default: all of `decimals`. */
  readonly maxFraction?: number;
  /** Keep trailing zeros up to maxFraction. Default false. */
  readonly padFraction?: boolean;
  /** Show "+" on positive values. Default false. */
  readonly signed?: boolean;
  /** Thousands separators. Default true; turn off for machine-readable output. */
  readonly grouping?: boolean;
  readonly prefix?: string;
  readonly suffix?: string;
  /** Text for a missing value. Default "unavailable". Never "0". */
  readonly missing?: string;
}

export function formatFixed(value: bigint | null | undefined, decimals: number, options: FormatOptions = {}): string {
  if (value === null || value === undefined) return options.missing ?? "unavailable";
  if (!Number.isInteger(decimals) || decimals < 0) throw new Error(`formatFixed: bad decimals ${decimals}`);

  const negative = value < 0n;
  const abs = negative ? -value : value;
  const scale = 10n ** BigInt(decimals);
  const digits = (abs / scale).toString();
  const whole = options.grouping === false ? digits : digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

  const maxFraction = Math.min(options.maxFraction ?? decimals, decimals);
  let fraction = decimals === 0 ? "" : (abs % scale).toString().padStart(decimals, "0").slice(0, maxFraction);
  if (!options.padFraction) fraction = fraction.replace(/0+$/, "");

  const sign = negative ? "-" : options.signed && abs !== 0n ? "+" : "";
  const body = fraction ? `${whole}.${fraction}` : whole;
  return `${sign}${options.prefix ?? ""}${body}${options.suffix ?? ""}`;
}

/**
 * The reverse of formatFixed for plain decimals: "361.44" at 18 decimals is
 * 361440000000000000000n. Exact, so null when the text is not a plain
 * non-negative decimal or has more fraction digits than fit.
 */
export function parseFixed(text: string, decimals: number): bigint | null {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!m) return null;
  const fraction = (m[2] ?? "").replace(/0+$/, "");
  if (fraction.length > decimals) return null;
  return BigInt(m[1]! + fraction.padEnd(decimals, "0"));
}
