// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {ERC721Royalty} from "@openzeppelin/contracts/token/ERC721/extensions/ERC721Royalty.sol";

/// @title RoyaltyNFT (mock)
/// @notice 仅用于测试 Marketplace 的 EIP-2981 版税分账逻辑。
/// @dev    任何人可自由 mint，并设置默认版税；非生产用。
contract RoyaltyNFT is ERC721Royalty {
    uint256 private _nextId = 1;

    /// @param royaltyReceiver 版税接收方
    /// @param feeNumerator    版税基点（500 = 5%）
    constructor(address royaltyReceiver, uint96 feeNumerator) ERC721("Royalty NFT", "ROY") {
        _setDefaultRoyalty(royaltyReceiver, feeNumerator);
    }

    function mint(address to) external returns (uint256 tokenId) {
        tokenId = _nextId++;
        _safeMint(to, tokenId);
    }
}
