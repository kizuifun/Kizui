import type { MarketSession } from "@kizui/sdk";

export interface EquityQuote {
  /** USD per share, 1e18. */
  readonly priceE18: bigint;
  /** When the provider last updated the price, ISO 8601. */
  readonly timestampIso: string;
  /** The market session when the provider answered, by the provider's clock. */
  readonly session: MarketSession;
}

/**
 * Where Wall Street prices come from. Everything outside this folder depends
 * on this interface and never on a provider.
 */
export interface EquitySource {
  readonly name: string;
  /** Symbols the provider does not know are left out of the map. Throws EquityUnavailableError when it cannot answer. */
  fetchQuotes(symbols: readonly string[]): Promise<Map<string, EquityQuote>>;
}

export class EquityUnavailableError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "EquityUnavailableError";
  }
}
