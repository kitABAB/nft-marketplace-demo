// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {ERC721Enumerable} from "@openzeppelin/contracts/token/ERC721/extensions/ERC721Enumerable.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

/// @title Cool Cats NFT
/// @notice 一个功能完整的 ERC-721 合约：分阶段销售（关闭 / 白名单 / 公售）、
///         Merkle 白名单、数量限制、储备铸造、安全提现。用于 web3 学习与作品集。
/// @dev    基于 OpenZeppelin v5。继承 Enumerable 方便前端查询持仓。
contract CoolCatsNFT is ERC721Enumerable, Ownable, ReentrancyGuard {
    using Strings for uint256;

    // ---------------------------------------------------------------------
    // 销售阶段
    // ---------------------------------------------------------------------
    enum SaleState {
        Closed, // 0：不可铸造
        Whitelist, // 1：仅白名单
        Public // 2：公开发售
    }

    // ---------------------------------------------------------------------
    // 不可变 / 常量配置
    // ---------------------------------------------------------------------

    /// @notice 最大供应量，部署时确定，永不改变
    uint256 public immutable maxSupply;

    // ---------------------------------------------------------------------
    // 可变状态
    // ---------------------------------------------------------------------

    SaleState public saleState;

    uint256 public publicPrice; // 公售单价（wei）
    uint256 public whitelistPrice; // 白名单单价（wei）

    uint256 public maxPerWallet; // 单钱包持有上限
    uint256 public maxPerTx; // 单笔铸造数量上限

    bytes32 public merkleRoot; // 白名单 Merkle root

    string private _baseTokenURI; // 元数据前缀

    uint256 private _nextTokenId = 1; // 自增 tokenId，从 1 开始

    // ---------------------------------------------------------------------
    // 自定义 error（比 require 字符串更省 gas）
    // ---------------------------------------------------------------------
    error SaleNotActive();
    error WrongSaleState();
    error InvalidQuantity();
    error MaxSupplyExceeded();
    error MaxPerWalletExceeded();
    error MaxPerTxExceeded();
    error InsufficientPayment();
    error InvalidMerkleProof();
    error WithdrawFailed();
    error ZeroAddress();
    error NonexistentToken();

    // ---------------------------------------------------------------------
    // 事件
    // ---------------------------------------------------------------------
    event SaleStateChanged(SaleState newState);
    event MerkleRootUpdated(bytes32 newRoot);
    event BaseURIUpdated(string newBaseURI);
    event Withdrawn(address indexed to, uint256 amount);

    // ---------------------------------------------------------------------
    // 构造函数
    // ---------------------------------------------------------------------
    constructor(
        string memory name_,
        string memory symbol_,
        uint256 maxSupply_,
        uint256 publicPrice_,
        uint256 whitelistPrice_,
        uint256 maxPerWallet_,
        uint256 maxPerTx_,
        string memory baseTokenURI_
    ) ERC721(name_, symbol_) Ownable(msg.sender) {
        if (maxSupply_ == 0) revert InvalidQuantity();
        maxSupply = maxSupply_;
        publicPrice = publicPrice_;
        whitelistPrice = whitelistPrice_;
        maxPerWallet = maxPerWallet_;
        maxPerTx = maxPerTx_;
        _baseTokenURI = baseTokenURI_;
    }

    // ---------------------------------------------------------------------
    // 铸造逻辑
    // ---------------------------------------------------------------------

    /// @notice 公开发售铸造
    /// @param quantity 铸造数量
    function publicMint(uint256 quantity) external payable nonReentrant {
        if (saleState != SaleState.Public) revert WrongSaleState();
        _checkAndCollect(quantity, publicPrice);
        _mintMany(msg.sender, quantity);
    }

    /// @notice 白名单铸造
    /// @param quantity 铸造数量
    /// @param proof    该地址对应的 Merkle proof
    function whitelistMint(uint256 quantity, bytes32[] calldata proof)
        external
        payable
        nonReentrant
    {
        if (saleState != SaleState.Whitelist) revert WrongSaleState();

        // 叶子节点 = keccak256(地址)，双重哈希防止第二原像攻击
        bytes32 leaf = keccak256(bytes.concat(keccak256(abi.encode(msg.sender))));
        if (!MerkleProof.verify(proof, merkleRoot, leaf)) {
            revert InvalidMerkleProof();
        }

        _checkAndCollect(quantity, whitelistPrice);
        _mintMany(msg.sender, quantity);
    }

    /// @notice owner 免费铸造（团队预留 / 空投），不受销售阶段与价格限制
    /// @param to       接收地址
    /// @param quantity 铸造数量
    function ownerMint(address to, uint256 quantity) external onlyOwner {
        if (to == address(0)) revert ZeroAddress();
        if (quantity == 0) revert InvalidQuantity();
        if (totalSupply() + quantity > maxSupply) revert MaxSupplyExceeded();
        _mintMany(to, quantity);
    }

    // ---------------------------------------------------------------------
    // 内部辅助
    // ---------------------------------------------------------------------

    /// @dev 公共的数量 / 上限 / 付款校验，遵循 checks-effects-interactions
    function _checkAndCollect(uint256 quantity, uint256 unitPrice) private {
        if (quantity == 0) revert InvalidQuantity();
        if (quantity > maxPerTx) revert MaxPerTxExceeded();
        if (totalSupply() + quantity > maxSupply) revert MaxSupplyExceeded();
        if (balanceOf(msg.sender) + quantity > maxPerWallet) {
            revert MaxPerWalletExceeded();
        }
        if (msg.value < unitPrice * quantity) revert InsufficientPayment();
    }

    /// @dev 批量安全铸造
    function _mintMany(address to, uint256 quantity) private {
        for (uint256 i = 0; i < quantity; i++) {
            uint256 tokenId = _nextTokenId++;
            _safeMint(to, tokenId);
        }
    }

    // ---------------------------------------------------------------------
    // owner 管理函数
    // ---------------------------------------------------------------------

    function setSaleState(SaleState newState) external onlyOwner {
        saleState = newState;
        emit SaleStateChanged(newState);
    }

    function setMerkleRoot(bytes32 newRoot) external onlyOwner {
        merkleRoot = newRoot;
        emit MerkleRootUpdated(newRoot);
    }

    function setBaseURI(string calldata newBaseURI) external onlyOwner {
        _baseTokenURI = newBaseURI;
        emit BaseURIUpdated(newBaseURI);
    }

    function setPublicPrice(uint256 newPrice) external onlyOwner {
        publicPrice = newPrice;
    }

    function setWhitelistPrice(uint256 newPrice) external onlyOwner {
        whitelistPrice = newPrice;
    }

    function setMaxPerWallet(uint256 newMax) external onlyOwner {
        maxPerWallet = newMax;
    }

    function setMaxPerTx(uint256 newMax) external onlyOwner {
        maxPerTx = newMax;
    }

    /// @notice owner 提取合约余额，使用 call 转账并防重入
    function withdraw() external onlyOwner nonReentrant {
        uint256 balance = address(this).balance;
        (bool success, ) = payable(owner()).call{value: balance}("");
        if (!success) revert WithdrawFailed();
        emit Withdrawn(owner(), balance);
    }

    // ---------------------------------------------------------------------
    // 查询
    // ---------------------------------------------------------------------

    /// @notice 返回某地址持有的全部 tokenId（链下/前端用，勿在合约内循环调用）
    function tokensOfOwner(address account) external view returns (uint256[] memory) {
        uint256 count = balanceOf(account);
        uint256[] memory ids = new uint256[](count);
        for (uint256 i = 0; i < count; i++) {
            ids[i] = tokenOfOwnerByIndex(account, i);
        }
        return ids;
    }

    /// @notice tokenURI 返回 baseURI/{id}.json
    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        if (_ownerOf(tokenId) == address(0)) revert NonexistentToken();
        string memory base = _baseURI();
        return bytes(base).length > 0
            ? string(abi.encodePacked(base, tokenId.toString(), ".json"))
            : "";
    }

    // ---------------------------------------------------------------------
    // 重写
    // ---------------------------------------------------------------------

    function _baseURI() internal view override returns (string memory) {
        return _baseTokenURI;
    }

    // 下面两个重写是 OZ v5 中 ERC721Enumerable 所要求的
    function _update(address to, uint256 tokenId, address auth)
        internal
        override(ERC721Enumerable)
        returns (address)
    {
        return super._update(to, tokenId, auth);
    }

    function _increaseBalance(address account, uint128 value)
        internal
        override(ERC721Enumerable)
    {
        super._increaseBalance(account, value);
    }

    function supportsInterface(bytes4 interfaceId)
        public
        view
        override(ERC721Enumerable)
        returns (bool)
    {
        return super.supportsInterface(interfaceId);
    }

    // 允许合约直接收款（例如二级版税/捐赠场景）
    receive() external payable {}
}
