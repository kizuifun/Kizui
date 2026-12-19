/*
 * Minimal ABIs: only the entries the SDK or the app calls.
 * kizuiRouterAbi is generated from the forge build of contracts/src/KizuiRouter.sol.
 */

export const erc20Abi = [
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "account", type: "address" }], outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint8" }] },
  { type: "function", name: "symbol", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "string" }] },
  { type: "function", name: "name", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "string" }] },
  { type: "function", name: "allowance", stateMutability: "view", inputs: [{ name: "owner", type: "address" }, { name: "spender", type: "address" }], outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ name: "spender", type: "address" }, { name: "amount", type: "uint256" }], outputs: [{ name: "", type: "bool" }] },
  { type: "event", name: "Transfer", anonymous: false, inputs: [{ name: "from", type: "address", indexed: true }, { name: "to", type: "address", indexed: true }, { name: "value", type: "uint256", indexed: false }] },
] as const;

/** ERC-8056 scaled UI amount. uiMultiplier is 18-decimal fixed point. */
export const erc8056Abi = [
  { type: "function", name: "uiMultiplier", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint256" }] },
] as const;

export const uniswapV3FactoryAbi = [
  { type: "function", name: "getPool", stateMutability: "view", inputs: [{ name: "tokenA", type: "address" }, { name: "tokenB", type: "address" }, { name: "fee", type: "uint24" }], outputs: [{ name: "pool", type: "address" }] },
  { type: "event", name: "PoolCreated", anonymous: false, inputs: [{ name: "token0", type: "address", indexed: true }, { name: "token1", type: "address", indexed: true }, { name: "fee", type: "uint24", indexed: true }, { name: "tickSpacing", type: "int24", indexed: false }, { name: "pool", type: "address", indexed: false }] },
] as const;

export const uniswapV3PoolAbi = [
  { type: "function", name: "slot0", stateMutability: "view", inputs: [], outputs: [{ name: "sqrtPriceX96", type: "uint160" }, { name: "tick", type: "int24" }, { name: "observationIndex", type: "uint16" }, { name: "observationCardinality", type: "uint16" }, { name: "observationCardinalityNext", type: "uint16" }, { name: "feeProtocol", type: "uint8" }, { name: "unlocked", type: "bool" }] },
  { type: "function", name: "liquidity", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint128" }] },
  { type: "function", name: "fee", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint24" }] },
  { type: "function", name: "token0", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "address" }] },
  { type: "function", name: "token1", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "address" }] },
] as const;

/** QuoterV2. Not a view: it simulates the swap. Call it with eth_call only. */
export const quoterV2Abi = [
  { type: "function", name: "quoteExactInputSingle", stateMutability: "nonpayable", inputs: [{ name: "params", type: "tuple", components: [{ name: "tokenIn", type: "address" }, { name: "tokenOut", type: "address" }, { name: "amountIn", type: "uint256" }, { name: "fee", type: "uint24" }, { name: "sqrtPriceLimitX96", type: "uint160" }] }], outputs: [{ name: "amountOut", type: "uint256" }, { name: "sqrtPriceX96After", type: "uint160" }, { name: "initializedTicksCrossed", type: "uint32" }, { name: "gasEstimate", type: "uint256" }] },
] as const;

export const kizuiRouterAbi = [
  {
    type: "constructor",
    inputs: [
      {
        name: "weth",
        type: "address"
      },
      {
        name: "usdg",
        type: "address"
      },
      {
        name: "swapRouter",
        type: "address"
      },
      {
        name: "v3Factory",
        type: "address"
      }
    ],
    stateMutability: "nonpayable"
  },
  {
    type: "function",
    name: "MAX_LEGS",
    inputs: [],
    outputs: [
      {
        name: "",
        type: "uint256"
      }
    ],
    stateMutability: "view"
  },
  {
    type: "function",
    name: "SWAP_ROUTER",
    inputs: [],
    outputs: [
      {
        name: "",
        type: "address"
      }
    ],
    stateMutability: "view"
  },
  {
    type: "function",
    name: "USDG",
    inputs: [],
    outputs: [
      {
        name: "",
        type: "address"
      }
    ],
    stateMutability: "view"
  },
  {
    type: "function",
    name: "V3_FACTORY",
    inputs: [],
    outputs: [
      {
        name: "",
        type: "address"
      }
    ],
    stateMutability: "view"
  },
  {
    type: "function",
    name: "WETH",
    inputs: [],
    outputs: [
      {
        name: "",
        type: "address"
      }
    ],
    stateMutability: "view"
  },
  {
    type: "function",
    name: "buyStock",
    inputs: [
      {
        name: "stock",
        type: "address"
      },
      {
        name: "fee",
        type: "uint24"
      },
      {
        name: "amountInUsdg",
        type: "uint256"
      },
      {
        name: "minSharesOut",
        type: "uint256"
      },
      {
        name: "deadline",
        type: "uint256"
      }
    ],
    outputs: [
      {
        name: "sharesOut",
        type: "uint256"
      }
    ],
    stateMutability: "nonpayable"
  },
  {
    type: "function",
    name: "cancelSniperOrder",
    inputs: [
      {
        name: "orderId",
        type: "uint256"
      }
    ],
    outputs: [],
    stateMutability: "nonpayable"
  },
  {
    type: "function",
    name: "createBuyDipOrder",
    inputs: [
      {
        name: "stock",
        type: "address"
      },
      {
        name: "fee",
        type: "uint24"
      },
      {
        name: "usdgAmount",
        type: "uint256"
      },
      {
        name: "minSharesOut",
        type: "uint256"
      },
      {
        name: "expiry",
        type: "uint256"
      }
    ],
    outputs: [
      {
        name: "orderId",
        type: "uint256"
      }
    ],
    stateMutability: "nonpayable"
  },
  {
    type: "function",
    name: "createSellRepegOrder",
    inputs: [
      {
        name: "stock",
        type: "address"
      },
      {
        name: "fee",
        type: "uint24"
      },
      {
        name: "sharesAmount",
        type: "uint256"
      },
      {
        name: "minUsdgOut",
        type: "uint256"
      },
      {
        name: "expiry",
        type: "uint256"
      }
    ],
    outputs: [
      {
        name: "orderId",
        type: "uint256"
      }
    ],
    stateMutability: "nonpayable"
  },
  {
    type: "function",
    name: "fillSniperOrder",
    inputs: [
      {
        name: "orderId",
        type: "uint256"
      }
    ],
    outputs: [
      {
        name: "amountOut",
        type: "uint256"
      }
    ],
    stateMutability: "nonpayable"
  },
  {
    type: "function",
    name: "getOrder",
    inputs: [
      {
        name: "orderId",
        type: "uint256"
      }
    ],
    outputs: [
      {
        name: "",
        type: "tuple",
        components: [
          {
            name: "owner",
            type: "address"
          },
          {
            name: "stock",
            type: "address"
          },
          {
            name: "fee",
            type: "uint24"
          },
          {
            name: "side",
            type: "uint8"
          },
          {
            name: "status",
            type: "uint8"
          },
          {
            name: "amountIn",
            type: "uint256"
          },
          {
            name: "minAmountOut",
            type: "uint256"
          },
          {
            name: "expiry",
            type: "uint256"
          }
        ]
      }
    ],
    stateMutability: "view"
  },
  {
    type: "function",
    name: "nextOrderId",
    inputs: [],
    outputs: [
      {
        name: "",
        type: "uint256"
      }
    ],
    stateMutability: "view"
  },
  {
    type: "function",
    name: "sellStock",
    inputs: [
      {
        name: "stock",
        type: "address"
      },
      {
        name: "fee",
        type: "uint24"
      },
      {
        name: "sharesIn",
        type: "uint256"
      },
      {
        name: "minUsdgOut",
        type: "uint256"
      },
      {
        name: "deadline",
        type: "uint256"
      }
    ],
    outputs: [
      {
        name: "usdgOut",
        type: "uint256"
      }
    ],
    stateMutability: "nonpayable"
  },
  {
    type: "function",
    name: "sweepDiscounts",
    inputs: [
      {
        name: "legs",
        type: "tuple[]",
        components: [
          {
            name: "stock",
            type: "address"
          },
          {
            name: "fee",
            type: "uint24"
          },
          {
            name: "amountIn",
            type: "uint256"
          },
          {
            name: "minAmountOut",
            type: "uint256"
          }
        ]
      },
      {
        name: "deadline",
        type: "uint256"
      }
    ],
    outputs: [
      {
        name: "amountsOut",
        type: "uint256[]"
      }
    ],
    stateMutability: "nonpayable"
  },
  {
    type: "event",
    name: "OrderCancelled",
    inputs: [
      {
        name: "orderId",
        type: "uint256",
        indexed: true
      },
      {
        name: "owner",
        type: "address",
        indexed: true
      },
      {
        name: "amountRefunded",
        type: "uint256",
        indexed: false
      }
    ],
    anonymous: false
  },
  {
    type: "event",
    name: "OrderCreated",
    inputs: [
      {
        name: "orderId",
        type: "uint256",
        indexed: true
      },
      {
        name: "owner",
        type: "address",
        indexed: true
      },
      {
        name: "stock",
        type: "address",
        indexed: true
      },
      {
        name: "side",
        type: "uint8",
        indexed: false
      },
      {
        name: "fee",
        type: "uint24",
        indexed: false
      },
      {
        name: "amountIn",
        type: "uint256",
        indexed: false
      },
      {
        name: "minAmountOut",
        type: "uint256",
        indexed: false
      },
      {
        name: "expiry",
        type: "uint256",
        indexed: false
      }
    ],
    anonymous: false
  },
  {
    type: "event",
    name: "OrderFilled",
    inputs: [
      {
        name: "orderId",
        type: "uint256",
        indexed: true
      },
      {
        name: "owner",
        type: "address",
        indexed: true
      },
      {
        name: "filler",
        type: "address",
        indexed: true
      },
      {
        name: "amountIn",
        type: "uint256",
        indexed: false
      },
      {
        name: "amountOut",
        type: "uint256",
        indexed: false
      }
    ],
    anonymous: false
  },
  {
    type: "error",
    name: "DeadlinePassed",
    inputs: []
  },
  {
    type: "error",
    name: "EmptyLegs",
    inputs: []
  },
  {
    type: "error",
    name: "IncompleteSwap",
    inputs: [
      {
        name: "spent",
        type: "uint256"
      },
      {
        name: "amountIn",
        type: "uint256"
      }
    ]
  },
  {
    type: "error",
    name: "InsufficientOutput",
    inputs: [
      {
        name: "amountOut",
        type: "uint256"
      },
      {
        name: "minAmountOut",
        type: "uint256"
      }
    ]
  },
  {
    type: "error",
    name: "NotOrderOwner",
    inputs: []
  },
  {
    type: "error",
    name: "OrderExpired",
    inputs: []
  },
  {
    type: "error",
    name: "OrderNotOpen",
    inputs: []
  },
  {
    type: "error",
    name: "PoolNotFound",
    inputs: []
  },
  {
    type: "error",
    name: "ReentrancyGuardReentrantCall",
    inputs: []
  },
  {
    type: "error",
    name: "SafeERC20FailedOperation",
    inputs: [
      {
        name: "token",
        type: "address"
      }
    ]
  },
  {
    type: "error",
    name: "TooManyLegs",
    inputs: []
  },
  {
    type: "error",
    name: "TransferAmountMismatch",
    inputs: [
      {
        name: "expected",
        type: "uint256"
      },
      {
        name: "received",
        type: "uint256"
      }
    ]
  },
  {
    type: "error",
    name: "ZeroAddress",
    inputs: []
  },
  {
    type: "error",
    name: "ZeroAmount",
    inputs: []
  }
] as const;
