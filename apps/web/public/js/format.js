import { formatFixed, parseFixed } from "@kizui/sdk/format.js";

/** @import { FeeTier } from "@kizui/sdk/types.js" */

/*
 * The edge where the API's exact decimal strings become text, once. Nothing
 * here computes a price. null stays null, for the component to explain.
 *
 * Digits that do not fit are cut, never rounded up; a negative amount is cut
 * away from zero, so that a loss never looks smaller than it is.
 */

const DECIMALS = 18;

/**
 * An API decimal as an exact bigint, 1e18. For sorting and comparing.
 * @param {string | null} text
 * @returns {bigint | null}
 */
export function exact(text) {
  if (text === null) return null;
  const negative = text.startsWith("-");
  const value = parseFixed(negative ? text.slice(1) : text, DECIMALS);
  return value === null ? null : negative ? -value : value;
}

/**
 * An amount of dollars that is a bigint already.
 * @param {bigint} value
 * @param {number} decimals
 * @param {number} [places]
 * @param {boolean} [signed]
 * @returns {string}
 */
export function money(value, decimals, places = 2, signed = false) {
  const unit = 10n ** BigInt(decimals - places);
  const cut = value < 0n && value % unit !== 0n ? value - unit : value;
  return formatFixed(cut, decimals, { prefix: "$", maxFraction: places, padFraction: true, signed });
}

/**
 * @param {string | null} text
 * @param {number} [places]
 * @param {boolean} [signed]
 * @returns {string | null}
 */
export function usd(text, places = 2, signed = false) {
  const value = exact(text);
  return value === null ? null : money(value, DECIMALS, places, signed);
}

/**
 * A futures price with 8 decimals, to five figures and never fewer than two places.
 * @param {bigint} value
 */
export const price = (value) => money(value, 8, value >= 100n * 10n ** 8n ? 2 : value >= 10n * 10n ** 8n ? 3 : 4);

/**
 * Gas is a fraction of a cent here, so it keeps every digit the API sends.
 * @param {string | null} text
 */
export const gasUsd = (text) => usd(text, 6);

/**
 * A token amount.
 * @param {string | null} text
 * @param {number} [places]
 * @returns {string | null}
 */
export function amount(text, places = 4) {
  const value = exact(text);
  return value === null ? null : formatFixed(value, DECIMALS, { maxFraction: places, padFraction: true });
}

/**
 * @param {string | null} text
 * @param {boolean} [signed]
 */
export const bps = (text, signed = true) =>
  text === null ? null : formatFixed(BigInt(text), 0, { signed, suffix: " bps" });

/**
 * A fee tier in hundredths of a basis point, as a percentage: 500 is 0.05%.
 * @param {FeeTier} fee
 */
export const feeTier = (fee) => formatFixed(BigInt(fee), 4, { suffix: "%" });

/** @param {string | number | null} n */
export const count = (n) => (n === null ? null : formatFixed(BigInt(n), 0));

/** @param {string} address */
export const shortAddress = (address) => `${address.slice(0, 6)}…${address.slice(-4)}`;

const CLOCK = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/**
 * Wall Street runs on New York time, and so does every time on the site.
 * @param {string} iso
 */
export const newYork = (iso) => CLOCK.format(new Date(iso));

/**
 * How many decimals a token has, from one amount written both ways: "0.64" and "640000" is 6.
 * @param {string} text
 * @param {string} raw
 * @returns {number}
 */
export function decimalsOf(text, raw) {
  for (let decimals = 0; decimals <= 18; decimals++) {
    if (exact(text) === BigInt(raw) * 10n ** BigInt(18 - decimals)) return decimals;
  }
  throw new Error("The two amounts are not the same.");
}
