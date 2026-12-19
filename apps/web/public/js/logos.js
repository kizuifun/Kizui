/*
 * The stocks with a logo in public/stocks, one file per ticker. The stocks
 * themselves are discovered on chain: one that is not here shows its first
 * letter until its file is added.
 */
/** @type {Set<string>} */
export const LOGOS = new Set(
  (
    "AAPL AMC AMD AMZN ANT ASML AVGO BA BABA BE BMNR CMG COIN COST CRCL DASH DELL DJT DPZ F FIG GLD GLXY " +
    "GME GOOGL HIMS IBM INTC JNJ KO LLY LMT LULU MCD META MNST MRNA MSFT MSTR MU NET NFLX NU NVDA PEP " +
    "PFE PLTR PYPL QQQ QUBT RBLX RDDT RIVN SBUX SGOV SHOP SKHY SLV SNAP SNDK SOXX SPCX SPY TSLA TSM TTEQ " +
    "TTWO UBER USAR USO VTI"
  ).split(" "),
);
