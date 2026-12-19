/** @import { Verdict } from "@kizui/sdk/types.js" */

/**
 * Each verdict has its own word and its own sign, so that none depends on its colour.
 * @type {Readonly<Record<Verdict, { word:string, sign:string, className:string, sentence:string }>>}
 */
export const VERDICTS = {
  PROFITABLE: { word: "Profitable", sign: "+", className: "profitable", sentence: "Cheaper than Wall Street after every cost, and selling straight back still leaves a profit." },
  MARGINAL: { word: "Marginal", sign: "±", className: "marginal", sentence: "Cheaper than Wall Street after every cost, but selling straight back on chain loses money." },
  NOT_PROFITABLE: { word: "Not profitable", sign: "−", className: "not-profitable", sentence: "At this size it is no cheaper than Wall Street once the pool fee, price impact and gas are in." },
  UNPRICED: { word: "Unpriced", sign: "?", className: "unpriced", sentence: "There is no usable Wall Street price right now, so there is nothing to compare with." },
};

/** @typedef {Verdict | "ALL"} Filter */

/** @type {Array<[Filter, string]>} */
export const FILTERS = [
  ["ALL", "All"],
  ["PROFITABLE", "Profitable"],
  ["MARGINAL", "Marginal"],
  ["NOT_PROFITABLE", "Not profitable"],
  ["UNPRICED", "Unpriced"],
];

/**
 * Why a filter shows no stock.
 * @type {Readonly<Record<Verdict, string>>}
 */
export const NOTHING = {
  PROFITABLE: "No stock is profitable right now: after the pool fee, price impact and gas, none is cheaper than Wall Street with a way back out.",
  MARGINAL: "No stock is marginal right now.",
  NOT_PROFITABLE: "Every stock with a price is cheaper than Wall Street right now.",
  UNPRICED: "Every stock has a Wall Street price right now.",
};
