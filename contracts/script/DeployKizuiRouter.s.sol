// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {KizuiRouter} from "../src/KizuiRouter.sol";

/// @notice Deploys KizuiRouter with addresses taken from the environment:
///         KIZUI_WETH, KIZUI_USDG, KIZUI_SWAP_ROUTER02, KIZUI_V3_FACTORY.
///         The values belong in packages/sdk/src/chain.ts; export them from there.
///
///         Simulate (no transaction is sent):
///           forge script script/DeployKizuiRouter.s.sol --rpc-url robinhood
///         Broadcasting needs --broadcast and a signer; this script never adds one.
contract DeployKizuiRouter is Script {
    function run() external returns (KizuiRouter router) {
        address weth = vm.envAddress("KIZUI_WETH");
        address usdg = vm.envAddress("KIZUI_USDG");
        address swapRouter = vm.envAddress("KIZUI_SWAP_ROUTER02");
        address v3Factory = vm.envAddress("KIZUI_V3_FACTORY");

        vm.startBroadcast();
        router = new KizuiRouter(weth, usdg, swapRouter, v3Factory);
        vm.stopBroadcast();

        bytes memory args = abi.encode(weth, usdg, swapRouter, v3Factory);

        console2.log("KizuiRouter:", address(router));
        console2.log("chain id:   ", block.chainid);
        console2.log("constructor(weth, usdg, swapRouter, v3Factory):");
        console2.log("  weth:      ", weth);
        console2.log("  usdg:      ", usdg);
        console2.log("  swapRouter:", swapRouter);
        console2.log("  v3Factory: ", v3Factory);
        console2.log("abi-encoded constructor args:");
        console2.log(vm.toString(args));
        console2.log("verify:");
        console2.log(
            string.concat(
                "forge verify-contract --chain ",
                vm.toString(block.chainid),
                " --verifier blockscout --verifier-url https://robinhoodchain.blockscout.com/api/",
                " --constructor-args ",
                vm.toString(args),
                " ",
                vm.toString(address(router)),
                " src/KizuiRouter.sol:KizuiRouter"
            )
        );
    }
}
