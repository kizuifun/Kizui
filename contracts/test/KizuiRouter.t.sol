// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test, Vm, console2} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {KizuiRouter} from "../src/KizuiRouter.sol";
import {IQuoterV2} from "../src/interfaces/IQuoterV2.sol";
import {IUniswapV3Factory} from "../src/interfaces/IUniswapV3Factory.sol";
import {IUniswapV3Pool} from "../src/interfaces/IUniswapV3Pool.sol";
import {IERC8056} from "../src/interfaces/IERC8056.sol";

/// @notice Fork tests for KizuiRouter against Robinhood Chain.
///
/// Infrastructure addresses come from packages/sdk/src/chain.ts, the one file
/// in the repo that holds them. Stock tokens are discovered on the fork: the
/// setup walks UniswapV3Factory PoolCreated logs for USDG pools, newest first,
/// and keeps pools whose other token answers ERC-8056 uiMultiplier(), has
/// liquidity, and quotes both ways through QuoterV2.
///
/// Run: forge test --fork-url https://rpc.mainnet.chain.robinhood.com -vv
contract KizuiRouterForkTest is Test {
    struct StockPool {
        address stock;
        address pool;
        uint24 fee;
    }

    bytes32 internal constant POOL_CREATED = keccak256("PoolCreated(address,address,uint24,int24,address)");
    uint256 internal constant LOG_WINDOW = 10_000_000; // the RPC's eth_getLogs block-range limit
    uint256 internal constant MAX_STOCKS = 5;
    uint256 internal constant MAX_CANDIDATES = 400;
    string internal constant CHAIN_TS = "../packages/sdk/src/chain.ts";

    KizuiRouter internal router;
    address internal weth;
    address internal usdg;
    address internal swapRouter;
    address internal quoter;
    address internal factory;

    uint256 internal usdgUnit; // 1 USDG in its smallest unit, read from decimals()
    uint256 internal buyAmount; // USDG per test buy
    uint256 internal candidatesChecked;
    uint256 internal forkHead; // L2 block the log search started from

    StockPool[] internal stocks;
    mapping(address => bool) internal accepted;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");

    // ---------------------------------------------------------------------
    // Setup and discovery
    // ---------------------------------------------------------------------

    function setUp() public {
        if (block.chainid != 4663) vm.createSelectFork("robinhood");

        weth = _chainAddress("weth");
        usdg = _chainAddress("usdg");
        swapRouter = _chainAddress("swapRouter02");
        quoter = _chainAddress("quoterV2");
        factory = _chainAddress("v3Factory");

        router = new KizuiRouter(weth, usdg, swapRouter, factory);

        usdgUnit = 10 ** IERC20Metadata(usdg).decimals();
        buyAmount = 25 * usdgUnit;

        _discoverStocks();
    }

    /// @dev Reads `key: "0x..."` from chain.ts.
    function _chainAddress(string memory key) internal view returns (address) {
        string memory src = vm.readFile(CHAIN_TS);
        string[] memory parts = vm.split(src, string.concat(key, ': "'));
        require(parts.length == 2, string.concat("chain.ts: expected exactly one ", key));
        string[] memory tail = vm.split(parts[1], '"');
        return vm.parseAddress(tail[0]);
    }

    /// @dev vm.eth_getLogs cannot wildcard a topic, so this searches pools with
    ///      USDG as token0, which covers every stock whose address sorts above
    ///      USDG's.
    function _discoverStocks() internal {
        bytes32[] memory topics = new bytes32[](2);
        topics[0] = POOL_CREATED;
        topics[1] = bytes32(uint256(uint160(usdg)));

        // On this chain block.number inside the EVM is the L1 block number, so the
        // L2 head for log queries comes from the RPC. Pools created after the
        // fork block have no code on the fork and are skipped.
        uint256 to = _rpcBlockNumber();
        forkHead = to;
        while (true) {
            uint256 from = to >= LOG_WINDOW - 1 ? to - (LOG_WINDOW - 1) : 0;
            Vm.EthGetLogs[] memory logs = vm.eth_getLogs(from, to, factory, topics);
            for (uint256 i = logs.length; i > 0; --i) {
                Vm.EthGetLogs memory entry = logs[i - 1];
                address stock = address(uint160(uint256(entry.topics[2])));
                if (accepted[stock]) continue;
                if (++candidatesChecked > MAX_CANDIDATES) return;
                uint24 fee = uint24(uint256(entry.topics[3]));
                (, address pool) = abi.decode(entry.data, (int24, address));
                if (_isTradableStock(stock, pool, fee)) {
                    accepted[stock] = true;
                    stocks.push(StockPool(stock, pool, fee));
                    if (stocks.length == MAX_STOCKS) return;
                }
            }
            if (from == 0) return;
            to = from - 1;
        }
    }

    function _rpcBlockNumber() internal returns (uint256 n) {
        bytes memory raw = vm.rpc("eth_blockNumber", "[]");
        for (uint256 i; i < raw.length; ++i) {
            n = (n << 8) | uint8(raw[i]);
        }
    }

    function _isTradableStock(address stock, address pool, uint24 fee) internal returns (bool) {
        if (stock.code.length == 0 || pool.code.length == 0) return false;

        // ERC-8056: uiMultiplier() must return exactly one non-zero word.
        (bool ok, bytes memory ret) = stock.staticcall{gas: 100_000}(abi.encodeCall(IERC8056.uiMultiplier, ()));
        if (!ok || ret.length != 32 || abi.decode(ret, (uint256)) == 0) return false;

        if (IUniswapV3Factory(factory).getPool(usdg, stock, fee) != pool) return false;
        IUniswapV3Pool p = IUniswapV3Pool(pool);
        if (p.token0() != usdg || p.token1() != stock || p.fee() != fee) return false;
        if (p.liquidity() == 0) return false;
        (uint160 sqrtPriceX96,,,,,,) = p.slot0();
        if (sqrtPriceX96 == 0) return false;

        uint256 shares = _quote(usdg, stock, fee, buyAmount);
        if (shares == 0) return false;
        return _quote(stock, usdg, fee, shares) > 0;
    }

    function _quote(address tokenIn, address tokenOut, uint24 fee, uint256 amountIn) internal returns (uint256) {
        try IQuoterV2(quoter)
            .quoteExactInputSingle(
                IQuoterV2.QuoteExactInputSingleParams({
                    tokenIn: tokenIn, tokenOut: tokenOut, amountIn: amountIn, fee: fee, sqrtPriceLimitX96: 0
                })
            ) returns (
            uint256 amountOut, uint160, uint32, uint256
        ) {
            return amountOut;
        } catch {
            return 0;
        }
    }

    // ---------------------------------------------------------------------
    // Helpers
    // ---------------------------------------------------------------------

    function _requireStock() internal {
        if (stocks.length == 0) {
            vm.skip(
                true,
                string.concat(
                    "no USDG pool with a tradable ERC-8056 stock found among ",
                    vm.toString(candidatesChecked),
                    " USDG-as-token0 pools"
                )
            );
        }
    }

    function _stock(uint256 i) internal view returns (StockPool memory) {
        return stocks[i % stocks.length];
    }

    function _fundUsdg(address who, uint256 amount) internal {
        deal(usdg, who, amount);
        vm.prank(who);
        IERC20(usdg).approve(address(router), type(uint256).max);
    }

    function _bal(address token, address who) internal view returns (uint256) {
        return IERC20(token).balanceOf(who);
    }

    function _assertRouterAllowancesZero(address stock) internal view {
        assertEq(IERC20(usdg).allowance(address(router), swapRouter), 0, "router USDG allowance to SwapRouter");
        assertEq(IERC20(stock).allowance(address(router), swapRouter), 0, "router stock allowance to SwapRouter");
    }

    function _minOf(uint256 quote) internal pure returns (uint256) {
        uint256 m = quote * 99 / 100;
        return m == 0 ? 1 : m;
    }

    function _createBuyDip(address owner, StockPool memory s, uint256 amount) internal returns (uint256 id) {
        uint256 quote = _quote(usdg, s.stock, s.fee, amount);
        _fundUsdg(owner, amount);
        vm.prank(owner);
        id = router.createBuyDipOrder(s.stock, s.fee, amount, _minOf(quote), block.timestamp + 1 days);
    }

    // ---------------------------------------------------------------------
    // Discovery report
    // ---------------------------------------------------------------------

    function test_Discovery_FindsTradableStockPoolsOnFork() public {
        _requireStock();
        console2.log("L2 head searched from:", forkHead);
        console2.log("candidate pools checked:", candidatesChecked);
        for (uint256 i; i < stocks.length; ++i) {
            console2.log("stock / pool / fee:", stocks[i].stock, stocks[i].pool, stocks[i].fee);
        }
        assertGt(stocks.length, 0);
    }

    // ---------------------------------------------------------------------
    // 1-6: buy and sell
    // ---------------------------------------------------------------------

    /// 1
    function test_Buy_DeliversSharesToCallerNotRouter() public {
        _requireStock();
        StockPool memory s = _stock(0);
        uint256 quote = _quote(usdg, s.stock, s.fee, buyAmount);
        _fundUsdg(alice, buyAmount);

        vm.prank(alice);
        uint256 out = router.buyStock(s.stock, s.fee, buyAmount, quote, block.timestamp);

        assertEq(out, quote, "shares out equals quote");
        assertEq(_bal(s.stock, alice), quote, "shares in caller wallet");
        assertEq(_bal(s.stock, address(router)), 0, "no shares in router");
        assertEq(_bal(usdg, alice), 0, "caller spent all USDG");
        assertEq(_bal(usdg, address(router)), 0, "no USDG in router");
    }

    /// 2
    function test_Buy_RevertsInsufficientOutput_WhenMinSharesOneWeiAboveQuote() public {
        _requireStock();
        StockPool memory s = _stock(0);
        uint256 quote = _quote(usdg, s.stock, s.fee, buyAmount);
        _fundUsdg(alice, buyAmount);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(KizuiRouter.InsufficientOutput.selector, quote, quote + 1));
        router.buyStock(s.stock, s.fee, buyAmount, quote + 1, block.timestamp);
    }

    /// 3
    function test_Buy_RevertsDeadlinePassed_WhenDeadlineInPast() public {
        _requireStock();
        StockPool memory s = _stock(0);
        _fundUsdg(alice, buyAmount);

        vm.prank(alice);
        vm.expectRevert(KizuiRouter.DeadlinePassed.selector);
        router.buyStock(s.stock, s.fee, buyAmount, 1, block.timestamp - 1);
    }

    /// 4
    function test_Buy_RevertsPoolNotFound_ForFeeTierWithoutPool() public {
        _requireStock();
        StockPool memory s = _stock(0);
        uint24[5] memory tiers = [uint24(100), 500, 3000, 10_000, 7777];
        uint24 emptyFee;
        for (uint256 i; i < tiers.length; ++i) {
            if (IUniswapV3Factory(factory).getPool(usdg, s.stock, tiers[i]) == address(0)) {
                emptyFee = tiers[i];
                break;
            }
        }
        assertTrue(emptyFee != 0, "found a fee tier with no pool");
        _fundUsdg(alice, buyAmount);

        vm.prank(alice);
        vm.expectRevert(KizuiRouter.PoolNotFound.selector);
        router.buyStock(s.stock, emptyFee, buyAmount, 1, block.timestamp);
    }

    /// 5
    function test_Sell_RoundTripLeavesRouterWithZeroBalances() public {
        _requireStock();
        StockPool memory s = _stock(0);
        _fundUsdg(alice, buyAmount);

        vm.startPrank(alice);
        uint256 shares = router.buyStock(
            s.stock, s.fee, buyAmount, _minOf(_quote(usdg, s.stock, s.fee, buyAmount)), block.timestamp
        );
        uint256 usdgQuote = _quote(s.stock, usdg, s.fee, shares);
        IERC20(s.stock).approve(address(router), shares);
        uint256 usdgOut = router.sellStock(s.stock, s.fee, shares, usdgQuote, block.timestamp);
        vm.stopPrank();

        assertEq(usdgOut, usdgQuote, "USDG out equals quote");
        assertEq(_bal(usdg, alice), usdgOut, "USDG back in caller wallet");
        assertEq(_bal(s.stock, alice), 0, "caller sold every share");
        assertEq(_bal(usdg, address(router)), 0, "router USDG is zero");
        assertEq(_bal(s.stock, address(router)), 0, "router stock is zero");
    }

    /// 6
    function test_Swaps_LeaveRouterAllowanceToSwapRouterAtZero() public {
        _requireStock();
        StockPool memory s = _stock(0);
        _fundUsdg(alice, buyAmount);

        vm.startPrank(alice);
        uint256 shares = router.buyStock(
            s.stock, s.fee, buyAmount, _minOf(_quote(usdg, s.stock, s.fee, buyAmount)), block.timestamp
        );
        vm.stopPrank();
        _assertRouterAllowancesZero(s.stock);

        vm.startPrank(alice);
        IERC20(s.stock).approve(address(router), shares);
        router.sellStock(s.stock, s.fee, shares, _minOf(_quote(s.stock, usdg, s.fee, shares)), block.timestamp);
        vm.stopPrank();
        _assertRouterAllowancesZero(s.stock);
    }

    // ---------------------------------------------------------------------
    // 7-8: sweepDiscounts
    // ---------------------------------------------------------------------

    function _legs(uint256 n, uint256 perLeg) internal returns (KizuiRouter.Leg[] memory legs) {
        legs = new KizuiRouter.Leg[](n);
        for (uint256 i; i < n; ++i) {
            StockPool memory s = _stock(i);
            legs[i] = KizuiRouter.Leg({
                stock: s.stock,
                fee: s.fee,
                amountIn: perLeg,
                // 99 percent of the standalone quote: earlier legs on a shared pool
                // move its price a little.
                minAmountOut: _minOf(_quote(usdg, s.stock, s.fee, perLeg))
            });
        }
    }

    /// 7a
    function test_Sweep_FiveLegsSucceedAndSettleToCaller() public {
        _requireStock();
        uint256 perLeg = 5 * usdgUnit;
        KizuiRouter.Leg[] memory legs = _legs(5, perLeg);
        _fundUsdg(alice, 5 * perLeg);

        vm.prank(alice);
        uint256[] memory outs = router.sweepDiscounts(legs, block.timestamp);

        assertEq(outs.length, 5);
        for (uint256 i; i < 5; ++i) {
            assertGe(outs[i], legs[i].minAmountOut, "leg met its minOut");
            assertEq(_bal(legs[i].stock, address(router)), 0, "no shares in router");
            _assertRouterAllowancesZero(legs[i].stock);
        }
        assertEq(_bal(usdg, alice), 0, "caller spent all USDG");
        assertEq(_bal(usdg, address(router)), 0, "no USDG in router");
    }

    /// 7b
    function test_Sweep_RevertsTooManyLegs_WithSixLegs() public {
        _requireStock();
        uint256 perLeg = 5 * usdgUnit;
        KizuiRouter.Leg[] memory legs = _legs(6, perLeg);
        _fundUsdg(alice, 6 * perLeg);

        vm.prank(alice);
        vm.expectRevert(KizuiRouter.TooManyLegs.selector);
        router.sweepDiscounts(legs, block.timestamp);
    }

    /// 7c
    function test_Sweep_RevertsEmptyLegs_WithZeroLegs() public {
        KizuiRouter.Leg[] memory legs = new KizuiRouter.Leg[](0);

        vm.prank(alice);
        vm.expectRevert(KizuiRouter.EmptyLegs.selector);
        router.sweepDiscounts(legs, block.timestamp);
    }

    /// 8
    function test_Sweep_OneLegMissingMinOutRevertsWholeCallAndNoLegSettles() public {
        _requireStock();
        uint256 perLeg = 5 * usdgUnit;
        KizuiRouter.Leg[] memory legs = _legs(3, perLeg);
        // The last leg asks for one wei more than its standalone quote. If it
        // shares a pool with an earlier leg its real output is lower still.
        legs[2].minAmountOut = _quote(usdg, legs[2].stock, legs[2].fee, perLeg) + 1;
        _fundUsdg(alice, 3 * perLeg);

        vm.prank(alice);
        vm.expectPartialRevert(KizuiRouter.InsufficientOutput.selector);
        router.sweepDiscounts(legs, block.timestamp);

        assertEq(_bal(usdg, alice), 3 * perLeg, "caller keeps all USDG");
        for (uint256 i; i < 3; ++i) {
            assertEq(_bal(legs[i].stock, alice), 0, "no leg delivered shares");
        }
        assertEq(_bal(usdg, address(router)), 0, "no USDG left in router");
    }

    // ---------------------------------------------------------------------
    // 9-15: sniper orders
    // ---------------------------------------------------------------------

    /// 9
    function test_BuyDipOrder_RouterUsdgRisesByExactlyEscrow() public {
        _requireStock();
        StockPool memory s = _stock(0);
        uint256 before = _bal(usdg, address(router));

        uint256 id = _createBuyDip(alice, s, buyAmount);

        assertEq(_bal(usdg, address(router)) - before, buyAmount, "escrow equals order amount");
        assertEq(_bal(usdg, alice), 0, "owner paid the escrow");
        KizuiRouter.Order memory o = router.getOrder(id);
        assertEq(o.owner, alice);
        assertEq(o.stock, s.stock);
        assertEq(o.fee, s.fee);
        assertEq(o.amountIn, buyAmount);
        assertEq(uint8(o.side), uint8(KizuiRouter.Side.BuyDip));
        assertEq(uint8(o.status), uint8(KizuiRouter.Status.Open));
    }

    /// 10
    function test_BuyDipOrder_ThirdPartyFillSendsSharesToOwnerNotFiller() public {
        _requireStock();
        StockPool memory s = _stock(0);
        uint256 quote = _quote(usdg, s.stock, s.fee, buyAmount);
        uint256 id = _createBuyDip(alice, s, buyAmount);

        vm.prank(bob);
        uint256 out = router.fillSniperOrder(id);

        assertEq(out, quote, "fill output equals quote");
        assertEq(_bal(s.stock, alice), out, "owner received the shares");
        assertEq(_bal(s.stock, bob), 0, "filler received nothing");
        assertEq(_bal(usdg, bob), 0, "filler received no USDG");
        assertEq(_bal(s.stock, address(router)), 0, "no shares in router");
        assertEq(_bal(usdg, address(router)), 0, "escrow fully spent");
        assertEq(uint8(router.getOrder(id).status), uint8(KizuiRouter.Status.Filled));
        _assertRouterAllowancesZero(s.stock);
    }

    /// 11
    function test_Cancel_RefundsOwnerExactlyFullEscrow() public {
        _requireStock();
        uint256 id = _createBuyDip(alice, _stock(0), buyAmount);

        vm.prank(alice);
        router.cancelSniperOrder(id);

        assertEq(_bal(usdg, alice), buyAmount, "100 percent refunded");
        assertEq(_bal(usdg, address(router)), 0, "nothing left in router");
        assertEq(uint8(router.getOrder(id).status), uint8(KizuiRouter.Status.Cancelled));
    }

    /// 12
    function test_Cancel_AfterExpiryStillRefundsOwnerFullEscrow() public {
        _requireStock();
        uint256 id = _createBuyDip(alice, _stock(0), buyAmount);
        vm.warp(router.getOrder(id).expiry + 1);

        vm.prank(bob);
        vm.expectRevert(KizuiRouter.OrderExpired.selector);
        router.fillSniperOrder(id);

        vm.prank(alice);
        router.cancelSniperOrder(id);

        assertEq(_bal(usdg, alice), buyAmount, "100 percent refunded after expiry");
        assertEq(_bal(usdg, address(router)), 0, "nothing left in router");
    }

    /// 13
    function test_FilledOrder_CannotBeFilledAgainOrCancelled() public {
        _requireStock();
        uint256 id = _createBuyDip(alice, _stock(0), buyAmount);
        vm.prank(bob);
        router.fillSniperOrder(id);

        vm.prank(bob);
        vm.expectRevert(KizuiRouter.OrderNotOpen.selector);
        router.fillSniperOrder(id);

        vm.prank(alice);
        vm.expectRevert(KizuiRouter.OrderNotOpen.selector);
        router.cancelSniperOrder(id);
    }

    /// 14
    function test_Cancel_RevertsNotOrderOwner_WhenCalledByNonOwner() public {
        _requireStock();
        uint256 id = _createBuyDip(alice, _stock(0), buyAmount);

        vm.prank(bob);
        vm.expectRevert(KizuiRouter.NotOrderOwner.selector);
        router.cancelSniperOrder(id);

        assertEq(_bal(usdg, address(router)), buyAmount, "escrow untouched");
    }

    /// 15
    function test_EscrowStaysFullyRefundable_AfterUnrelatedLiveSwapThroughRouter() public {
        _requireStock();
        StockPool memory s = _stock(0);
        uint256 escrow = buyAmount;
        uint256 id = _createBuyDip(alice, s, escrow);

        // An unrelated user swaps the same token pair through the router, both ways.
        _fundUsdg(bob, buyAmount);
        vm.startPrank(bob);
        uint256 shares = router.buyStock(
            s.stock, s.fee, buyAmount, _minOf(_quote(usdg, s.stock, s.fee, buyAmount)), block.timestamp
        );
        IERC20(s.stock).approve(address(router), shares);
        router.sellStock(s.stock, s.fee, shares, _minOf(_quote(s.stock, usdg, s.fee, shares)), block.timestamp);
        vm.stopPrank();

        // The escrow is intact and nothing can pull it through SwapRouter.
        assertEq(_bal(usdg, address(router)), escrow, "escrow intact after live swaps");
        _assertRouterAllowancesZero(s.stock);
        vm.prank(swapRouter);
        vm.expectRevert();
        IERC20(usdg).transferFrom(address(router), bob, 1);

        vm.prank(alice);
        router.cancelSniperOrder(id);
        assertEq(_bal(usdg, alice), escrow, "owner gets 100 percent back");
        assertEq(_bal(usdg, address(router)), 0, "router empty");
    }

    // ---------------------------------------------------------------------
    // Extra coverage
    // ---------------------------------------------------------------------

    function test_SellRepegOrder_FillSendsUsdgToOwnerNotFiller() public {
        _requireStock();
        StockPool memory s = _stock(0);
        _fundUsdg(alice, buyAmount);
        vm.startPrank(alice);
        uint256 shares = router.buyStock(
            s.stock, s.fee, buyAmount, _minOf(_quote(usdg, s.stock, s.fee, buyAmount)), block.timestamp
        );
        uint256 usdgQuote = _quote(s.stock, usdg, s.fee, shares);
        IERC20(s.stock).approve(address(router), shares);
        uint256 id = router.createSellRepegOrder(s.stock, s.fee, shares, _minOf(usdgQuote), block.timestamp + 1 days);
        vm.stopPrank();
        assertEq(_bal(s.stock, address(router)), shares, "shares escrowed");

        vm.prank(bob);
        uint256 out = router.fillSniperOrder(id);

        assertEq(out, usdgQuote, "fill output equals quote");
        assertEq(_bal(usdg, alice), out, "owner received the USDG");
        assertEq(_bal(usdg, bob), 0, "filler received nothing");
        assertEq(_bal(s.stock, address(router)), 0, "escrow fully spent");
        assertEq(_bal(usdg, address(router)), 0, "no USDG in router");
    }

    function test_Fill_RevertsOrderNotOpen_ForUnknownOrderId() public {
        vm.prank(bob);
        vm.expectRevert(KizuiRouter.OrderNotOpen.selector);
        router.fillSniperOrder(12345);
    }

    function test_Buy_RevertsZeroAmount_ForZeroInputOrZeroMinOut() public {
        _requireStock();
        StockPool memory s = _stock(0);
        _fundUsdg(alice, buyAmount);

        vm.prank(alice);
        vm.expectRevert(KizuiRouter.ZeroAmount.selector);
        router.buyStock(s.stock, s.fee, 0, 1, block.timestamp);

        vm.prank(alice);
        vm.expectRevert(KizuiRouter.ZeroAmount.selector);
        router.buyStock(s.stock, s.fee, buyAmount, 0, block.timestamp);
    }

    function test_Constructor_RevertsZeroAddress() public {
        vm.expectRevert(KizuiRouter.ZeroAddress.selector);
        new KizuiRouter(weth, address(0), swapRouter, factory);
    }

    function test_Router_ImmutablesMatchChainTs() public view {
        assertEq(router.WETH(), weth);
        assertEq(router.USDG(), usdg);
        assertEq(router.SWAP_ROUTER(), swapRouter);
        assertEq(router.V3_FACTORY(), factory);
    }
}
