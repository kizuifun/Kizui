// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ISwapRouter02} from "./interfaces/ISwapRouter02.sol";
import {IUniswapV3Factory} from "./interfaces/IUniswapV3Factory.sol";

/// @title KizuiRouter
/// @notice Immutable, non-custodial router for tokenized stocks priced in USDG,
///         settled through Uniswap V3 on Robinhood Chain.
/// @dev Invariants:
///      - WETH, USDG, SWAP_ROUTER and V3_FACTORY are immutable. There is no owner,
///        admin, proxy, pause switch, protocol fee, or rescue function.
///      - The only tokens the router ever holds are escrowed order inputs, and the
///        only ways out are a fill (output to the order owner) or a cancel (full
///        refund to the order owner).
///      - SWAP_ROUTER allowance is 0 before and after every leg and exactly amountIn
///        during it, so a swap can never reach escrowed funds.
///      - Every swap checks the pool on V3_FACTORY, checks a deadline or expiry,
///        and checks the output the recipient actually received against a
///        non-zero minimum.
contract KizuiRouter is ReentrancyGuard {
    using SafeERC20 for IERC20;

    // ---------------------------------------------------------------------
    // Types
    // ---------------------------------------------------------------------

    enum Side {
        BuyDip, // escrows USDG, buys stock on fill
        SellRepeg // escrows stock, sells for USDG on fill
    }

    enum Status {
        Open,
        Filled,
        Cancelled
    }

    struct Order {
        address owner;
        address stock;
        uint24 fee;
        Side side;
        Status status;
        uint256 amountIn;
        uint256 minAmountOut;
        uint256 expiry;
    }

    /// @notice One buy inside sweepDiscounts: USDG in, `stock` out.
    struct Leg {
        address stock;
        uint24 fee;
        uint256 amountIn;
        uint256 minAmountOut;
    }

    // ---------------------------------------------------------------------
    // Errors
    // ---------------------------------------------------------------------

    error DeadlinePassed();
    error PoolNotFound();
    error InsufficientOutput(uint256 amountOut, uint256 minAmountOut);
    error OrderNotOpen();
    error OrderExpired();
    error NotOrderOwner();
    error TooManyLegs();
    error EmptyLegs();
    error ZeroAmount();
    error ZeroAddress();
    error TransferAmountMismatch(uint256 expected, uint256 received);
    error IncompleteSwap(uint256 spent, uint256 amountIn);

    // ---------------------------------------------------------------------
    // Events
    // ---------------------------------------------------------------------

    event OrderCreated(
        uint256 indexed orderId,
        address indexed owner,
        address indexed stock,
        Side side,
        uint24 fee,
        uint256 amountIn,
        uint256 minAmountOut,
        uint256 expiry
    );
    event OrderFilled(
        uint256 indexed orderId, address indexed owner, address indexed filler, uint256 amountIn, uint256 amountOut
    );
    event OrderCancelled(uint256 indexed orderId, address indexed owner, uint256 amountRefunded);

    // ---------------------------------------------------------------------
    // Immutable configuration
    // ---------------------------------------------------------------------

    uint256 public constant MAX_LEGS = 5;

    address public immutable WETH;
    address public immutable USDG;
    address public immutable SWAP_ROUTER;
    address public immutable V3_FACTORY;

    // ---------------------------------------------------------------------
    // Order storage (append-only)
    // ---------------------------------------------------------------------

    /// @notice Id the next order will get. Ids start at 1; id 0 never exists.
    uint256 public nextOrderId = 1;

    mapping(uint256 orderId => Order) private _orders;

    constructor(address weth, address usdg, address swapRouter, address v3Factory) {
        if (weth == address(0) || usdg == address(0) || swapRouter == address(0) || v3Factory == address(0)) {
            revert ZeroAddress();
        }
        WETH = weth;
        USDG = usdg;
        SWAP_ROUTER = swapRouter;
        V3_FACTORY = v3Factory;
    }

    // ---------------------------------------------------------------------
    // Live swaps
    // ---------------------------------------------------------------------

    /// @notice Spend `amountInUsdg` USDG on `stock`; the shares go to msg.sender.
    function buyStock(address stock, uint24 fee, uint256 amountInUsdg, uint256 minSharesOut, uint256 deadline)
        external
        nonReentrant
        returns (uint256 sharesOut)
    {
        _checkDeadline(deadline);
        return _pullAndSwap(USDG, stock, fee, amountInUsdg, minSharesOut);
    }

    /// @notice Sell `sharesIn` of `stock` for USDG; the USDG goes to msg.sender.
    function sellStock(address stock, uint24 fee, uint256 sharesIn, uint256 minUsdgOut, uint256 deadline)
        external
        nonReentrant
        returns (uint256 usdgOut)
    {
        _checkDeadline(deadline);
        return _pullAndSwap(stock, USDG, fee, sharesIn, minUsdgOut);
    }

    /// @notice Buy up to MAX_LEGS stocks with USDG in one atomic transaction.
    ///         Any leg failing reverts every leg.
    function sweepDiscounts(Leg[] calldata legs, uint256 deadline)
        external
        nonReentrant
        returns (uint256[] memory amountsOut)
    {
        _checkDeadline(deadline);
        uint256 count = legs.length;
        if (count == 0) revert EmptyLegs();
        if (count > MAX_LEGS) revert TooManyLegs();

        amountsOut = new uint256[](count);
        for (uint256 i; i < count; ++i) {
            Leg calldata leg = legs[i];
            amountsOut[i] = _pullAndSwap(USDG, leg.stock, leg.fee, leg.amountIn, leg.minAmountOut);
        }
    }

    // ---------------------------------------------------------------------
    // Sniper orders
    // ---------------------------------------------------------------------

    /// @notice Escrow `usdgAmount` USDG to buy `stock` later, at no worse than
    ///         `minSharesOut`, until `expiry`.
    function createBuyDipOrder(address stock, uint24 fee, uint256 usdgAmount, uint256 minSharesOut, uint256 expiry)
        external
        nonReentrant
        returns (uint256 orderId)
    {
        return _createOrder(Side.BuyDip, stock, fee, usdgAmount, minSharesOut, expiry);
    }

    /// @notice Escrow `sharesAmount` of `stock` to sell later for no less than
    ///         `minUsdgOut`, until `expiry`.
    function createSellRepegOrder(address stock, uint24 fee, uint256 sharesAmount, uint256 minUsdgOut, uint256 expiry)
        external
        nonReentrant
        returns (uint256 orderId)
    {
        return _createOrder(Side.SellRepeg, stock, fee, sharesAmount, minUsdgOut, expiry);
    }

    /// @notice Fill an open, unexpired order. Anyone may call it. The output goes
    ///         to the order owner, never to the caller and never to the router.
    function fillSniperOrder(uint256 orderId) external nonReentrant returns (uint256 amountOut) {
        Order storage order = _orders[orderId];

        // Checks
        if (order.owner == address(0) || order.status != Status.Open) revert OrderNotOpen();
        if (block.timestamp > order.expiry) revert OrderExpired();

        // Effects
        order.status = Status.Filled;

        // Interactions
        (address tokenIn, address tokenOut) = _pair(order.side, order.stock);
        amountOut = _swap(tokenIn, tokenOut, order.fee, order.amountIn, order.minAmountOut, order.owner);

        emit OrderFilled(orderId, order.owner, msg.sender, order.amountIn, amountOut);
    }

    /// @notice Cancel an open order and refund 100 percent of its escrow to the
    ///         owner. Works before and after expiry. There is no fee.
    function cancelSniperOrder(uint256 orderId) external nonReentrant {
        Order storage order = _orders[orderId];

        // Checks
        if (order.owner != msg.sender) revert NotOrderOwner();
        if (order.status != Status.Open) revert OrderNotOpen();

        // Effects
        order.status = Status.Cancelled;
        uint256 refund = order.amountIn;
        (address tokenIn,) = _pair(order.side, order.stock);

        // Interactions
        IERC20(tokenIn).safeTransfer(msg.sender, refund);

        emit OrderCancelled(orderId, msg.sender, refund);
    }

    /// @notice Read an order.
    function getOrder(uint256 orderId) external view returns (Order memory) {
        return _orders[orderId];
    }

    // ---------------------------------------------------------------------
    // Internal
    // ---------------------------------------------------------------------

    function _createOrder(Side side, address stock, uint24 fee, uint256 amountIn, uint256 minAmountOut, uint256 expiry)
        private
        returns (uint256 orderId)
    {
        // Checks
        if (amountIn == 0 || minAmountOut == 0) revert ZeroAmount();
        if (expiry < block.timestamp) revert OrderExpired();
        (address tokenIn, address tokenOut) = _pair(side, stock);
        _requirePool(tokenIn, tokenOut, fee);

        // Effects
        orderId = nextOrderId++;
        _orders[orderId] = Order({
            owner: msg.sender,
            stock: stock,
            fee: fee,
            side: side,
            status: Status.Open,
            amountIn: amountIn,
            minAmountOut: minAmountOut,
            expiry: expiry
        });
        emit OrderCreated(orderId, msg.sender, stock, side, fee, amountIn, minAmountOut, expiry);

        // Interactions. The escrow must equal the recorded amount exactly, so a
        // token that skims on transfer can never make one order's refund draw
        // on another order's escrow.
        uint256 received = _pull(tokenIn, amountIn);
        if (received != amountIn) revert TransferAmountMismatch(amountIn, received);
    }

    /// @dev Pull `amountIn` of `tokenIn` from msg.sender, swap what actually
    ///      arrived, deliver to msg.sender.
    function _pullAndSwap(address tokenIn, address tokenOut, uint24 fee, uint256 amountIn, uint256 minAmountOut)
        private
        returns (uint256 amountOut)
    {
        if (amountIn == 0 || minAmountOut == 0) revert ZeroAmount();

        // _swap checks the pool before any approval or swap; if it is missing,
        // this pull reverts with it.
        uint256 received = _pull(tokenIn, amountIn);
        if (received == 0) revert ZeroAmount();
        return _swap(tokenIn, tokenOut, fee, received, minAmountOut, msg.sender);
    }

    /// @dev One isolated swap leg. Allowance is 0 -> amountIn -> 0, the router's
    ///      tokenIn balance must fall by exactly amountIn, and the recipient's
    ///      measured gain must reach minAmountOut.
    function _swap(
        address tokenIn,
        address tokenOut,
        uint24 fee,
        uint256 amountIn,
        uint256 minAmountOut,
        address recipient
    ) private returns (uint256 amountOut) {
        _requirePool(tokenIn, tokenOut, fee);

        IERC20 inToken = IERC20(tokenIn);
        IERC20 outToken = IERC20(tokenOut);
        uint256 inBefore = inToken.balanceOf(address(this));
        uint256 outBefore = outToken.balanceOf(recipient);

        inToken.forceApprove(SWAP_ROUTER, 0);
        inToken.forceApprove(SWAP_ROUTER, amountIn);
        // amountOutMinimum is 0 here on purpose: the binding check is below, on
        // what the recipient actually received, which also covers tokens that
        // deliver less than the pool sent. The whole call reverts if it fails.
        ISwapRouter02(SWAP_ROUTER)
            .exactInputSingle(
                ISwapRouter02.ExactInputSingleParams({
                    tokenIn: tokenIn,
                    tokenOut: tokenOut,
                    fee: fee,
                    recipient: recipient,
                    amountIn: amountIn,
                    amountOutMinimum: 0,
                    sqrtPriceLimitX96: 0
                })
            );
        inToken.forceApprove(SWAP_ROUTER, 0);

        uint256 spent = inBefore - inToken.balanceOf(address(this));
        if (spent != amountIn) revert IncompleteSwap(spent, amountIn);

        amountOut = outToken.balanceOf(recipient) - outBefore;
        if (amountOut < minAmountOut) revert InsufficientOutput(amountOut, minAmountOut);
    }

    /// @dev Transfer `amount` of `token` from msg.sender to the router and
    ///      return how much actually arrived.
    function _pull(address token, uint256 amount) private returns (uint256 received) {
        IERC20 t = IERC20(token);
        uint256 before = t.balanceOf(address(this));
        t.safeTransferFrom(msg.sender, address(this), amount);
        received = t.balanceOf(address(this)) - before;
    }

    function _requirePool(address tokenA, address tokenB, uint24 fee) private view {
        if (IUniswapV3Factory(V3_FACTORY).getPool(tokenA, tokenB, fee) == address(0)) revert PoolNotFound();
    }

    function _checkDeadline(uint256 deadline) private view {
        if (block.timestamp > deadline) revert DeadlinePassed();
    }

    function _pair(Side side, address stock) private view returns (address tokenIn, address tokenOut) {
        return side == Side.BuyDip ? (USDG, stock) : (stock, USDG);
    }
}
