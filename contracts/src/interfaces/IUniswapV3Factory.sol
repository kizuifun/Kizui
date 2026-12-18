// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice The part of UniswapV3Factory that KizuiRouter calls.
interface IUniswapV3Factory {
    /// @return pool The pool for the pair and fee tier, or address(0) if none exists.
    ///         Token order does not matter.
    function getPool(address tokenA, address tokenB, uint24 fee) external view returns (address pool);
}
