// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice ERC-8056 scaled UI amount, as exposed by tokenized stocks.
/// @dev Balances stay in raw shares. uiMultiplier is display-only, 18 decimals.
interface IERC8056 {
    function uiMultiplier() external view returns (uint256);
}
