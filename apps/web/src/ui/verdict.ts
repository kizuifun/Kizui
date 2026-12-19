import type { Verdict } from "@kizui/sdk";

/** Each verdict has its own word and its own sign, so that none depends on its colour. */
export const VERDICTS: Readonly<Record<Verdict, { readonly word: string; readonly sign: string; readonly className: string; readonly sentence: string }>> = {
  PROFITABLE: { word: "Profitable", sign: "+", className: "profitable", sentence: "Cheaper than Wall Street after every cost, and selling straight back still leaves a profit." },
  MARGINAL: { word: "Marginal", sign: "±", className: "marginal", sentence: "Cheaper than Wall Street after every cost, but selling straight back on chain loses money." },
  NOT_PROFITABLE: { word: "Not profitable", sign: "−", className: "not-profitable", sentence: "At this size it is no cheaper than Wall Street once the pool fee, price impact and gas are in." },
  UNPRICED: { word: "Unpriced", sign: "?", className: "unpriced", sentence: "There is no usable Wall Street price right now, so there is nothing to compare with." },
};

export type Filter = Verdict | "ALL";

export const FILTERS: ReadonlyArray<readonly [Filter, string]> = [
  ["ALL", "All"],
  ["PROFITABLE", "Profitable"],
  ["MARGINAL", "Marginal"],
  ["NOT_PROFITABLE", "Not profitable"],
  ["UNPRICED", "Unpriced"],
];

/** Why a filter shows no stock. */
export const NOTHING: Readonly<Record<Verdict, string>> = {
  PROFITABLE: "No stock is profitable right now: after the pool fee, price impact and gas, none is cheaper than Wall Street with a way back out.",
  MARGINAL: "No stock is marginal right now.",
  NOT_PROFITABLE: "Every stock with a price is cheaper than Wall Street right now.",
  UNPRICED: "Every stock has a Wall Street price right now.",
};
