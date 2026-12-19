import type { Address } from "viem";

/**
 * Robinhood Chain infrastructure constants.
 *
 * This is the only file in the repo that holds hardcoded addresses.
 * Stock token addresses, pools and fee tiers are discovered on chain,
 * never listed here.
 *
 * Each address but kizuiRouter was checked on https://robinhoodchain.blockscout.com
 * on 2026-12-18: all are verified contracts whose names match their keys.
 * kizuiRouter was checked on 2026-12-19 against the forge build of
 * contracts/src/KizuiRouter.sol: the code on chain is the same.
 */
export interface RobinhoodChain {
  readonly chainId: 4663;
  readonly rpcUrl: string;
  readonly explorerUrl: string;
  /** KizuiRouter, deployed in block 141728340. */
  readonly kizuiRouter: Address;
  /** Global Dollar (USDG), ERC-1967 proxy. */
  readonly usdg: Address;
  /** WETH (aeWETH), transparent upgradeable proxy. */
  readonly weth: Address;
  /** Uniswap V3 SwapRouter02. */
  readonly swapRouter02: Address;
  /** Uniswap V3 QuoterV2. */
  readonly quoterV2: Address;
  /** UniswapV3Factory. */
  readonly v3Factory: Address;
}

export const robinhoodChain: RobinhoodChain = Object.freeze({
  chainId: 4663,
  rpcUrl: "https://rpc.mainnet.chain.robinhood.com",
  explorerUrl: "https://robinhoodchain.blockscout.com",
  kizuiRouter: "0xC8c4E049408F8d5dba48d48D6A8752C4eD6dc0B8",
  usdg: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
  weth: "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73",
  swapRouter02: "0xCaf681a66D020601342297493863E78C959E5cb2",
  quoterV2: "0x33e885eD0Ec9bF04EcfB19341582aADCb4c8A9E7",
  v3Factory: "0x1f7d7550B1b028f7571E69A784071F0205FD2EfA",
});
