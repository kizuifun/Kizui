import { formatFixed, parseFixed, type FeeTier } from "@kizui/sdk";

/*
 * The edge where the API's exact decimal strings become text, once. Nothing
 * here computes a price. null stays null, for the component to explain.
 *
 * Digits that do not fit are cut, never rounded up; a negative amount is cut
 * away from zero, so that a loss never looks smaller than it is.
 */

const DECIMALS = 18;

/** An API decimal as an exact bigint, 1e18. For sorting and comparing. */
export function exact(text: string | null): bigint | null {
  if (text === null) return null;
  const negative = text.startsWith("-");
  const value = parseFixed(negative ? text.slice(1) : text, DECIMALS);
  return value === null ? null : negative ? -value : value;
}

export function usd(text: string | null, places = 2, signed = false): string | null {
  const value = exact(text);
  if (value === null) return null;
  const unit = 10n ** BigInt(DECIMALS - places);
  const cut = value < 0n && value % unit !== 0n ? value - unit : value;
  return formatFixed(cut, DECIMALS, { prefix: "$", maxFraction: places, padFraction: true, signed });
}

/** Gas is a fraction of a cent here, so it keeps every digit the API sends. */
export const gasUsd = (text: string | null) => usd(text, 6);

/** A token amount. */
export function amount(text: string | null, places = 4): string | null {
  const value = exact(text);
  return value === null ? null : formatFixed(value, DECIMALS, { maxFraction: places, padFraction: true });
}

export const bps = (text: string | null, signed = true) =>
  text === null ? null : formatFixed(BigInt(text), 0, { signed, suffix: " bps" });

/** A fee tier in hundredths of a basis point, as a percentage: 500 is 0.05%. */
export const feeTier = (fee: FeeTier) => formatFixed(BigInt(fee), 4, { suffix: "%" });

export const count = (n: string | number | null) => (n === null ? null : formatFixed(BigInt(n), 0));

export const shortAddress = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;

const CLOCK = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Wall Street runs on New York time, and so does every time on the site. */
export const newYork = (iso: string) => CLOCK.format(new Date(iso));
