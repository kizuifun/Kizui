import type { Verdict } from "@kizui/sdk";

/** Each verdict has its own word and its own sign, so that none depends on its colour. */
export const VERDICTS: Readonly<Record<Verdict, { readonly word: string; readonly sign: string; readonly className: string }>> = {
  PROFITABLE: { word: "Profitable", sign: "+", className: "profitable" },
  MARGINAL: { word: "Marginal", sign: "±", className: "marginal" },
  NOT_PROFITABLE: { word: "Not profitable", sign: "−", className: "not-profitable" },
  UNPRICED: { word: "Unpriced", sign: "?", className: "unpriced" },
};
