import { formatFixed } from "@kizui/sdk";

/** A fixed-point value as a plain decimal string; null stays null. */
export function decimal(value: bigint | null, decimals: number): string | null {
  return value === null ? null : formatFixed(value, decimals, { grouping: false });
}
