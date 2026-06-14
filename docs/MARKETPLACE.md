# Marketplace 代码逻辑 & 业务逻辑总结

> 配套合约：`contracts/Marketplace.sol`
> 技术栈：Solidity ^0.8.20 + OpenZeppelin v5（EIP-2981 版税）+ Hardhat

> ⚠️ 先理清一个概念：`CoolCatsNFT` 是**发行合约**（创造 NFT），`Marketplace` 是**交易市场**（撮合买卖已存在的 NFT）。两者是两个独立合约，市场可以交易任意符合 ERC-721 的 NFT。

---

## 一、业务逻辑

### 1.1 整体定位

一个**通用的 NFT 二级交易市场**（类似 OpenSea 的最简内核）：任何人都能把自己持有的 NFT 挂单出售，任何人都能付 ETH 购买。成交时自动给原创作者分**版税**、给平台抽**手续费**，剩下的归卖家。

### 1.2 核心角色

| 角色 | 能做什么 |
| --- | --- |
| 卖家 Seller | 挂单 `listItem`、改价 `updateListing`、取消 `cancelListing`、提现 `withdrawProceeds` |
| 买家 Buyer | 购买 `buyItem`、提取多付退款 `withdrawProceeds` |
| 版税方 Royalty | 成交后自动入账，自行 `withdrawProceeds` |
| 平台 Owner | 调手续费 `setPlatformFee`、提取手续费收入 |

### 1.3 一笔交易的完整流程

```
卖家：approve(market, tokenId)        # 授权市场可转移这个 NFT
卖家：listItem(nft, tokenId, price)   # 挂单（NFT 仍在卖家钱包里）
          │
买家：buyItem(nft, tokenId) + 付 ETH
          │
          ├─ 市场把 NFT 从卖家转给买家
          ├─ 版税方入账（按 EIP-2981）
          ├─ 平台入账（手续费）
          ├─ 卖家入账（售价 - 版税 - 手续费）
          └─ 买家多付的退款入账
          │
各方：withdrawProceeds()              # 各自提取自己的余额
```

> 关键设计：挂单期间 **NFT 不托管在市场合约里**，仍留在卖家钱包，市场只是拿到了"授权"。成交瞬间才转移。这样更安全，卖家随时能取消。

### 1.4 资金怎么分（以售价 1 ETH、版税 5%、手续费 2.5% 为例）

| 去向 | 金额 | 说明 |
| --- | --- | --- |
| 版税方 | 0.05 ETH | `price * 版税率`（EIP-2981 链上读取） |
| 平台 | 0.025 ETH | `price * platformFeeBps / 10000` |
| 卖家 | 0.925 ETH | 售价 - 版税 - 手续费 |

- 手续费有硬上限 `MAX_FEE_BPS = 1000`（10%），owner 也不能设更高，保护用户。
- 若被交易的 NFT 不支持 EIP-2981，则版税为 0，全部归卖家（扣手续费后）。

### 1.5 为什么"先记账、后提现"（pull over push）

成交时市场**不直接把 ETH 转给**卖家/版税方，而是先把金额记到各自的 `proceeds` 余额里，让他们事后自己来提。原因：

1. **安全**：避免在一笔交易里向多个外部地址转账，任一方是恶意合约就可能重入或卡住整笔交易。
2. **健壮**：某个收款方是无法接收 ETH 的合约时，不会导致购买失败。
3. 这是业界（Solidity 官方文档）推荐的资金结算模式。

---

## 二、代码逻辑

### 2.1 继承结构

```solidity
contract Marketplace is Ownable, ReentrancyGuard
```

- `Ownable`：平台方权限（调手续费）。
- `ReentrancyGuard`：`buyItem` 和 `withdrawProceeds` 都加 `nonReentrant` 防重入。

### 2.2 核心存储

```solidity
mapping(address => mapping(uint256 => Listing)) private _listings; // nft => tokenId => 挂单
mapping(address => uint256) private _proceeds;                      // 地址 => 可提余额
uint96 public platformFeeBps;                                       // 手续费(基点)

struct Listing { uint256 price; address seller; }
```

- 用 `price > 0` 表示"在售"，`price == 0` 表示"未挂单/已售/已取消"——省一个 bool 字段。

### 2.3 挂单 listItem 的三道校验

```solidity
if (price == 0) revert PriceMustBeAboveZero();
if (token.ownerOf(tokenId) != msg.sender) revert NotOwnerOfToken();   // 必须是持有者
if (getApproved != market && !isApprovedForAll) revert NotApprovedForMarketplace(); // 必须先授权
```

第三条最关键：市场没拿到授权，成交时就无法转移 NFT，所以挂单时就提前拦住。

### 2.4 购买 buyItem 的执行顺序（CEI 模式）

```
checks：  isListed 修饰器 + msg.value >= price
effects： delete _listings[nft][tokenId];   ← 先删挂单（防重入重复买）
          计算并累加各方 proceeds（版税 / 手续费 / 卖家 / 买家退款）
interactions： safeTransferFrom(seller -> buyer)  ← 最后才做外部调用
```

**先删挂单、先记账，最后才转 NFT**，是防重入的标准写法。

### 2.5 版税检测（EIP-2981）

```solidity
function _supportsRoyalty(address nft) private view returns (bool) {
    try IERC165(nft).supportsInterface(0x2a55205a) returns (bool ok) {
        return ok;
    } catch {
        return false;   // 不实现 ERC165 的老合约也不会让交易崩
    }
}
```

- 用 `try/catch` 包住外部调用，兼容那些根本没实现 `supportsInterface` 的 NFT。
- 确认支持后再调 `royaltyInfo(tokenId, price)` 拿到（接收方, 版税额）。
- 防御：若返回的版税额 > 售价，直接当作 0，避免下溢。

### 2.6 提现 withdrawProceeds

```solidity
uint256 amount = _proceeds[msg.sender];
if (amount == 0) revert NoProceeds();
_proceeds[msg.sender] = 0;                 // effects：先清零
(bool ok, ) = payable(msg.sender).call{value: amount}("");
if (!ok) revert TransferFailed();
```

先清零再转账（CEI）+ `nonReentrant`，双保险防重入。

### 2.7 自定义错误一览

| error | 触发场景 |
| --- | --- |
| `PriceMustBeAboveZero` | 挂单/改价价格为 0 |
| `NotOwnerOfToken` | 挂单者不是 NFT 持有者 |
| `NotApprovedForMarketplace` | 挂单前未授权市场 |
| `AlreadyListed` / `NotListed` | 重复挂单 / 操作未挂单的 token |
| `NotSeller` | 非卖家取消或改价 |
| `PriceNotMet` | 买家付款不足 |
| `NoProceeds` | 无余额可提 |
| `TransferFailed` | 提现转账失败 |
| `FeeTooHigh` | 设置的手续费超过 10% 上限 |

---

## 三、与发行合约（CoolCatsNFT）的关系

```
┌────────────────┐  ① 铸造           ┌──────────┐
│  CoolCatsNFT   │ ───────────────> │  用户钱包 │ 持有 NFT
│  (发行合约)    │                   └────┬─────┘
└────────────────┘                        │ ② approve + listItem
                                          ▼
                                   ┌────────────────┐  ③ buyItem
                                   │  Marketplace   │ <──────── 其他买家
                                   │  (交易市场)    │
                                   └────────────────┘
```

- 用户先在**发行合约**铸造得到 NFT；
- 再拿到**市场合约**挂单、被别人买走；
- 市场是通用的，不止能交易 CoolCatsNFT，任何 ERC-721 都行。

---

## 四、已知局限 / 可改进项（面试可主动提）

- **仅支持固定价（fixed price）**：没有拍卖、出价（offer/bid）功能。
- **仅支持 ETH 计价**：不支持 ERC-20（如 USDC/WETH）支付。
- **不支持批量购买 / 打包出售**。
- **授权被撤销的隐患**：挂单后卖家若手动 revoke approve 或转走 NFT，购买会在 `safeTransferFrom` 处 revert（交易失败、不会丢钱），但挂单仍残留——可加链下索引或 `try/catch` 清理。
- **可扩展方向**：英式拍卖、ERC-20 支付、offer 系统、EIP-712 链下签名挂单（gas-less listing）。
