import { robinhoodChain } from "@kizui/sdk";

export const NAV = [
  ["/desk", "Desk"],
  ["/dislocations", "Dislocations"],
  ["/history", "History"],
  ["/mcp", "MCP"],
  ["/docs", "Docs"],
  ["/security", "Security"],
  ["/about", "About"],
] as const;

export const REPO_URL = "https://github.com/kizuifun/Kizui";

export const X_URL = "https://x.com/Kizui_fun";

/**
 * Turns on sign-in with Google or by email, and wallets that need a QR code. It is the public App
 * ID of the Privy app, not its secret. While it is null neither is offered.
 */
export const PRIVY_APP_ID: string | null = "cmxu4350b00890hkzx42jr6nf";

export const GOOGLE_ICON = "/wallets/google.png";

export const explorerAddress = (address: string) => `${robinhoodChain.explorerUrl}/address/${address}`;

export const explorerTx = (hash: string) => `${robinhoodChain.explorerUrl}/tx/${hash}`;

/** Every contract the site depends on. The stocks themselves are discovered, not listed. */
export const CONTRACTS = [
  { name: "KizuiRouter", address: robinhoodChain.kizuiRouter, role: "The router. Checks each swap and passes it on." },
  { name: "SwapRouter02", address: robinhoodChain.swapRouter02, role: "Uniswap V3. Executes each swap." },
  { name: "QuoterV2", address: robinhoodChain.quoterV2, role: "Uniswap V3. Every quote here comes from it." },
  { name: "UniswapV3Factory", address: robinhoodChain.v3Factory, role: "Uniswap V3. Says which pools are real." },
  { name: "USDG", address: robinhoodChain.usdg, role: "The dollar token stocks are bought with." },
  { name: "WETH", address: robinhoodChain.weth, role: "Prices gas, and the second leg of WETH pools." },
] as const;

/** Live data is asked for again this often while the page is visible. */
export const REFRESH_MS = 30_000;
