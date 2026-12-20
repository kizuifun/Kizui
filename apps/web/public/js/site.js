import { robinhoodChain } from "@kizui/sdk/chain.js";

/**
 * Turns on sign-in with Google or by email. It is the public App
 * ID of the Privy app, not its secret. While it is null it is not offered.
 * @type {string | null}
 */
export const PRIVY_APP_ID = "cmxu4350b00890hkzx42jr6nf";

export const GOOGLE_ICON = "/wallets/google.png";

/** The KIZUI token's own contract address, shown on every page so it can't be mistaken for another token. */
export const TOKEN_ADDRESS = "0x1db23bbdd024e66079ec44f23e5c43010968417f";

/** @param {string} address */
export const explorerAddress = (address) => `${robinhoodChain.explorerUrl}/address/${address}`;

/** @param {string} hash */
export const explorerTx = (hash) => `${robinhoodChain.explorerUrl}/tx/${hash}`;

/** Every contract the site depends on. The stocks themselves are discovered, not listed. */
export const CONTRACTS = [
  { name: "KizuiRouter", address: robinhoodChain.kizuiRouter, role: "The router. Checks each swap and passes it on." },
  { name: "SwapRouter02", address: robinhoodChain.swapRouter02, role: "Uniswap V3. Executes each swap." },
  { name: "QuoterV2", address: robinhoodChain.quoterV2, role: "Uniswap V3. Every quote here comes from it." },
  { name: "UniswapV3Factory", address: robinhoodChain.v3Factory, role: "Uniswap V3. Says which pools are real." },
  { name: "USDG", address: robinhoodChain.usdg, role: "The dollar token stocks are bought with." },
  { name: "WETH", address: robinhoodChain.weth, role: "Prices gas, and the second leg of WETH pools." },
];

/** Live data is asked for again this often while the page is visible. */
export const REFRESH_MS = 30_000;
