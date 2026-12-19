/** @import { MarketSession } from "@kizui/sdk/types.js" */

/**
 * @typedef {object} EquityQuote
 * @property {bigint} priceE18 USD per share, 1e18.
 * @property {string} timestampIso When the provider last updated the price, ISO 8601.
 * @property {MarketSession} session The market session when the provider answered, by the provider's clock.
 */

/**
 * Where Wall Street prices come from. Everything outside this folder depends on these shapes and
 * never on a provider.
 * @typedef {object} EquitySource
 * @property {string} name
 * @property {(symbols:string[]) => Promise<Map<string, EquityQuote>>} fetchQuotes Symbols the provider does not know are left out of the map. Throws EquityUnavailableError when it cannot answer.
 */

export class EquityUnavailableError extends Error {
  /**
   * @param {string} message
   * @param {ErrorOptions} [options]
   */
  constructor(message, options) {
    super(message, options);
    this.name = "EquityUnavailableError";
  }
}

/**
 * On-chain symbols are free text, set by whoever deployed the token. This is the shape of a US ticker.
 * @param {string} symbol
 * @returns {boolean}
 */
export function isTicker(symbol) {
  return /^[A-Z]{1,5}(?:[.-][A-Z]{1,2})?$/.test(symbol);
}
