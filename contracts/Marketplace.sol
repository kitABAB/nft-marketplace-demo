// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IERC2981} from "@openzeppelin/contracts/interfaces/IERC2981.sol";
import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title NFT Marketplace
/// @notice 一个通用的 ERC-721 交易市场：挂单、购买、取消、改价、提现。
///         支持 EIP-2981 链上版税，并向平台收取可配置的手续费。
/// @dev    资金采用"拉取式（pull over push）"结算：买家付款先记账，卖家/版税方/平台
///         各自调用 withdrawProceeds 提取，避免转账失败连累整笔交易、并降低重入风险。
contract Marketplace is Ownable, ReentrancyGuard {
    // ---------------------------------------------------------------------
    // 数据结构
    // ---------------------------------------------------------------------

    struct Listing {
        uint256 price; // 售价（wei），> 0 表示在售
        address seller; // 卖家
    }

    // nft 合约地址 => tokenId => 挂单信息
    mapping(address => mapping(uint256 => Listing)) private _listings;

    // 地址 => 可提取余额（卖家收入、版税、平台手续费都进这里）
    mapping(address => uint256) private _proceeds;

    // 平台手续费，基点（basis points）：250 = 2.5%，上限 10%
    uint96 public platformFeeBps;
    uint96 public constant MAX_FEE_BPS = 1000; // 10%
    uint96 public constant BPS_DENOMINATOR = 10000;

    // EIP-2981 接口 id
    bytes4 private constant _INTERFACE_ID_ERC2981 = 0x2a55205a;

    // ---------------------------------------------------------------------
    // 自定义 error
    // ---------------------------------------------------------------------
    error PriceMustBeAboveZero();
    error NotOwnerOfToken();
    error NotApprovedForMarketplace();
    error AlreadyListed(address nft, uint256 tokenId);
    error NotListed(address nft, uint256 tokenId);
    error NotSeller();
    error PriceNotMet(uint256 price, uint256 sent);
    error NoProceeds();
    error TransferFailed();
    error FeeTooHigh();

    // ---------------------------------------------------------------------
    // 事件
    // ---------------------------------------------------------------------
    event ItemListed(
        address indexed seller,
        address indexed nft,
        uint256 indexed tokenId,
        uint256 price
    );
    event ItemUpdated(
        address indexed seller,
        address indexed nft,
        uint256 indexed tokenId,
        uint256 newPrice
    );
    event ItemCanceled(address indexed seller, address indexed nft, uint256 indexed tokenId);
    event ItemBought(
        address indexed buyer,
        address indexed nft,
        uint256 indexed tokenId,
        uint256 price
    );
    event RoyaltyPaid(address indexed receiver, uint256 amount);
    event ProceedsWithdrawn(address indexed account, uint256 amount);
    event PlatformFeeUpdated(uint96 newFeeBps);

    // ---------------------------------------------------------------------
    // 构造
    // ---------------------------------------------------------------------
    constructor(uint96 platformFeeBps_) Ownable(msg.sender) {
        if (platformFeeBps_ > MAX_FEE_BPS) revert FeeTooHigh();
        platformFeeBps = platformFeeBps_;
    }

    // ---------------------------------------------------------------------
    // 修饰器
    // ---------------------------------------------------------------------

    modifier notListed(address nft, uint256 tokenId) {
        if (_listings[nft][tokenId].price > 0) revert AlreadyListed(nft, tokenId);
        _;
    }

    modifier isListed(address nft, uint256 tokenId) {
        if (_listings[nft][tokenId].price == 0) revert NotListed(nft, tokenId);
        _;
    }

    // ---------------------------------------------------------------------
    // 卖家操作
    // ---------------------------------------------------------------------

    /// @notice 挂单出售一个 NFT。卖家须先把该 NFT approve 给本市场合约。
    function listItem(address nft, uint256 tokenId, uint256 price)
        external
        notListed(nft, tokenId)
    {
        if (price == 0) revert PriceMustBeAboveZero();

        IERC721 token = IERC721(nft);
        if (token.ownerOf(tokenId) != msg.sender) revert NotOwnerOfToken();

        // 市场必须被授权才能在成交时转移该 NFT
        if (
            token.getApproved(tokenId) != address(this) &&
            !token.isApprovedForAll(msg.sender, address(this))
        ) {
            revert NotApprovedForMarketplace();
        }

        _listings[nft][tokenId] = Listing({price: price, seller: msg.sender});
        emit ItemListed(msg.sender, nft, tokenId, price);
    }

    /// @notice 取消挂单
    function cancelListing(address nft, uint256 tokenId) external isListed(nft, tokenId) {
        if (_listings[nft][tokenId].seller != msg.sender) revert NotSeller();
        delete _listings[nft][tokenId];
        emit ItemCanceled(msg.sender, nft, tokenId);
    }

    /// @notice 修改挂单价格
    function updateListing(address nft, uint256 tokenId, uint256 newPrice)
        external
        isListed(nft, tokenId)
    {
        if (newPrice == 0) revert PriceMustBeAboveZero();
        if (_listings[nft][tokenId].seller != msg.sender) revert NotSeller();
        _listings[nft][tokenId].price = newPrice;
        emit ItemUpdated(msg.sender, nft, tokenId, newPrice);
    }

    // ---------------------------------------------------------------------
    // 买家操作
    // ---------------------------------------------------------------------

    /// @notice 购买一个在售 NFT。
    /// @dev 遵循 checks-effects-interactions：先校验、先删除挂单与记账，最后才转移 NFT。
    function buyItem(address nft, uint256 tokenId)
        external
        payable
        nonReentrant
        isListed(nft, tokenId)
    {
        Listing memory item = _listings[nft][tokenId];
        if (msg.value < item.price) revert PriceNotMet(item.price, msg.value);

        // effects：先删挂单，防止重入重复购买
        delete _listings[nft][tokenId];

        uint256 price = item.price;

        // 1) 版税（EIP-2981，可选）
        uint256 royaltyAmount = 0;
        address royaltyReceiver;
        if (_supportsRoyalty(nft)) {
            (royaltyReceiver, royaltyAmount) = IERC2981(nft).royaltyInfo(tokenId, price);
            // 防御：版税不应超过售价
            if (royaltyAmount > price) royaltyAmount = 0;
            if (royaltyAmount > 0 && royaltyReceiver != address(0)) {
                _proceeds[royaltyReceiver] += royaltyAmount;
                emit RoyaltyPaid(royaltyReceiver, royaltyAmount);
            } else {
                royaltyAmount = 0;
            }
        }

        // 2) 平台手续费
        uint256 fee = (price * platformFeeBps) / BPS_DENOMINATOR;

        // 3) 卖家所得 = 售价 - 版税 - 手续费
        uint256 sellerProceeds = price - royaltyAmount - fee;
        _proceeds[item.seller] += sellerProceeds;
        if (fee > 0) _proceeds[owner()] += fee;

        // 4) 多付的部分退给买家（同样走拉取式）
        uint256 excess = msg.value - price;
        if (excess > 0) _proceeds[msg.sender] += excess;

        // interactions：最后转移 NFT
        IERC721(nft).safeTransferFrom(item.seller, msg.sender, tokenId);

        emit ItemBought(msg.sender, nft, tokenId, price);
    }

    /// @notice 提取自己的余额（卖家收入 / 版税 / 平台手续费 / 多付退款）
    function withdrawProceeds() external nonReentrant {
        uint256 amount = _proceeds[msg.sender];
        if (amount == 0) revert NoProceeds();

        _proceeds[msg.sender] = 0; // effects 先清零，防重入
        (bool success, ) = payable(msg.sender).call{value: amount}("");
        if (!success) revert TransferFailed();

        emit ProceedsWithdrawn(msg.sender, amount);
    }

    // ---------------------------------------------------------------------
    // 管理
    // ---------------------------------------------------------------------

    function setPlatformFee(uint96 newFeeBps) external onlyOwner {
        if (newFeeBps > MAX_FEE_BPS) revert FeeTooHigh();
        platformFeeBps = newFeeBps;
        emit PlatformFeeUpdated(newFeeBps);
    }

    // ---------------------------------------------------------------------
    // 查询
    // ---------------------------------------------------------------------

    function getListing(address nft, uint256 tokenId) external view returns (Listing memory) {
        return _listings[nft][tokenId];
    }

    function getProceeds(address account) external view returns (uint256) {
        return _proceeds[account];
    }

    // ---------------------------------------------------------------------
    // 内部
    // ---------------------------------------------------------------------

    /// @dev 安全地检测 NFT 是否支持 EIP-2981，用 try/catch 兼容不实现 ERC165 的合约
    function _supportsRoyalty(address nft) private view returns (bool) {
        try IERC165(nft).supportsInterface(_INTERFACE_ID_ERC2981) returns (bool ok) {
            return ok;
        } catch {
            return false;
        }
    }
}
