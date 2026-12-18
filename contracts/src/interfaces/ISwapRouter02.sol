// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice The part of Uniswap SwapRouter02 that KizuiRouter calls.
/// @dev SwapRouter02's exactInputSingle struct has no deadline field; the
///      caller must enforce its own deadline.
interface ISwapRouter02 {
    struct ExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        uint24 fee;
        address recipient;
        uint256 amountIn;
        uint256 amountOutMinimum;
        uint160 sqrtPriceLimitX96;
    }

    function exactInputSingle(ExactInputSingleParams calldata params) external payable returns (uint256 amountOut);
}
