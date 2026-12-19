import { formatFixed } from "@kizui/sdk";

/**
 * A fixed-point value as a plain decimal string; null stays null.
 * @param {bigint | null} value
 * @param {number} decimals
 * @returns {string | null}
 */
export function decimal(value, decimals) {
  return value === null ? null : formatFixed(value, decimals, { grouping: false });
}
