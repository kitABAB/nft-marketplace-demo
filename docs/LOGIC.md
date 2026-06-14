# CoolCatsNFT 代码逻辑 & 业务逻辑总结

> 配套合约：`contracts/CoolCatsNFT.sol`
> 技术栈：Solidity ^0.8.20 + OpenZeppelin v5 + Hardhat + Merkle Tree 白名单

本文档分两部分：
1. **业务逻辑** —— 这个 NFT 项目"在干什么"（站在产品/运营角度）
2. **代码逻辑** —— 合约"怎么实现的"（站在工程/面试角度）

---

## 一、业务逻辑

### 1.1 整体定位

这是一个标准的 **PFP（头像类）NFT 发行合约**，模拟真实项目（如 Cool Cats / Azuki）的发售流程：
团队先预留一部分，再让白名单用户优先低价铸造，最后向公众开放发售，结束后团队提取销售款。

### 1.2 销售生命周期

合约用一个状态机控制整个发售节奏，由项目方（owner）手动推进：

```
┌──────────┐  setSaleState(1)  ┌────────────┐  setSaleState(2)  ┌──────────┐
│  Closed  │ ────────────────> │ Whitelist  │ ────────────────> │  Public  │
│ (默认)   │                   │ 白名单阶段 │                   │ 公开发售 │
└──────────┘                   └────────────┘                   └──────────┘
   不可铸造                      仅白名单地址                      任何人可铸
                                 低价 (0.01)                       原价 (0.02)
```

> owner 可以随时来回切换状态，甚至切回 `Closed` 暂停发售。

### 1.3 三种铸造方式对比

| 铸造方式 | 谁能调用 | 阶段要求 | 是否收费 | 受限制 | 业务场景 |
| --- | --- | --- | --- | --- | --- |
| `whitelistMint` | 白名单地址 | Whitelist | 收费（低价） | 单笔/单钱包/总量 | 早期支持者优先、低价铸造 |
| `publicMint` | 任何人 | Public | 收费（原价） | 单笔/单钱包/总量 | 公开发售，回笼资金 |
| `ownerMint` | 仅 owner | 任意阶段 | 免费 | 仅受总量限制 | 团队预留、空投、市场合作 |

### 1.4 限制规则（防女巫 / 公平发售）

- **总量上限 `maxSupply`**：发行总数，部署后永不可改。
- **单钱包上限 `maxPerWallet`**：防止单地址囤货（注意：换地址仍可绕过，这是行业通病）。
- **单笔上限 `maxPerTx`**：限制一次交易铸造数量，降低被脚本批量抢的优势。
- **白名单（Merkle）**：只有名单内地址能在白名单阶段铸造。

### 1.5 资金流

```
用户铸造付 ETH ──> 全部存入合约 ──> owner 调用 withdraw() ──> 全部转给 owner
```

- 用户多付的 ETH 会留在合约里（合约不自动退款），最终由 owner 一并提走。
- 合约还实现了 `receive()`，可以直接收 ETH（预留二级版税/捐赠等场景）。

### 1.6 元数据（图片/属性从哪来）

- 链上只存一个 `baseURI`（通常是 IPFS 目录）。
- `tokenURI(id)` 返回 `baseURI/{id}.json`，钱包/市场据此拉取该 NFT 的图片和属性。
- owner 可通过 `setBaseURI` 更新（常见玩法：先用占位图盲盒，揭晓后再换成正式图）。

---

## 二、代码逻辑

### 2.1 继承结构

```solidity
contract CoolCatsNFT is ERC721Enumerable, Ownable, ReentrancyGuard
```

| 父合约 | 作用 |
| --- | --- |
| `ERC721` / `ERC721Enumerable` | NFT 标准 + 可枚举（支持 `totalSupply` / `tokenOfOwnerByIndex`，方便前端查持仓） |
| `Ownable` | 权限控制，`onlyOwner` 修饰管理函数（OZ v5 构造时需传 `initialOwner`） |
| `ReentrancyGuard` | 提供 `nonReentrant`，防重入攻击 |

### 2.2 关键状态变量

| 变量 | 类型 | 说明 |
| --- | --- | --- |
| `maxSupply` | `immutable` | 总量上限，构造时定死，省 gas 且不可篡改 |
| `saleState` | `enum` | 当前销售阶段 |
| `publicPrice` / `whitelistPrice` | `uint256` | 两种价格，owner 可调 |
| `maxPerWallet` / `maxPerTx` | `uint256` | 数量限制 |
| `merkleRoot` | `bytes32` | 白名单根，链上仅存这 32 字节 |
| `_baseTokenURI` | `string` | 元数据前缀 |
| `_nextTokenId` | `uint256` | 自增 ID，从 1 开始 |

### 2.3 铸造核心流程

三个铸造函数最终都走私有辅助函数，逻辑高度复用：

```
publicMint / whitelistMint
        │
        ├─ 1. 校验销售阶段          (WrongSaleState)
        ├─ 2. [白名单] 校验 proof    (InvalidMerkleProof)
        ├─ 3. _checkAndCollect()    ← 数量/上限/付款统一校验
        │       ├─ quantity != 0    (InvalidQuantity)
        │       ├─ <= maxPerTx      (MaxPerTxExceeded)
        │       ├─ 总量未超          (MaxSupplyExceeded)
        │       ├─ 钱包未超          (MaxPerWalletExceeded)
        │       └─ 付款足额          (InsufficientPayment)
        └─ 4. _mintMany()           ← 循环 _safeMint
```

- **遵循 checks-effects-interactions**：先校验，再改状态，最后才与外部交互。
- **`_safeMint`**：会检查接收方（若是合约）是否实现 `onERC721Received`，防止 NFT 永久卡死在不支持的合约里。

### 2.4 Merkle 白名单验证（重点）

链上验证逻辑：

```solidity
bytes32 leaf = keccak256(bytes.concat(keccak256(abi.encode(msg.sender))));
if (!MerkleProof.verify(proof, merkleRoot, leaf)) revert InvalidMerkleProof();
```

- **叶子用"双重哈希"** `keccak256(keccak256(...))`：这是 OpenZeppelin 推荐做法，防止第二原像攻击（second preimage attack）。
- **链下脚本 `generateMerkle.js` 必须用完全一致的叶子算法**，否则 proof 验证不过——这是本项目里最容易踩的坑。
- **省 gas 原理**：链上不存整个名单，只存一个 root；用户铸造时自带 proof，合约用 `O(log n)` 次哈希重算到 root 即可证明"我在名单里"。

### 2.5 提现的安全设计

```solidity
function withdraw() external onlyOwner nonReentrant {
    uint256 balance = address(this).balance;
    (bool success, ) = payable(owner()).call{value: balance}("");
    if (!success) revert WithdrawFailed();
    emit Withdrawn(owner(), balance);
}
```

- 用 `call` 而非 `transfer`/`send`：后者有 2300 gas 限制，可能在收款方是合约时失败。
- 加 `nonReentrant`：防止收款方在回调里重入。
- 用 `if (!success) revert`：显式检查转账结果。

### 2.6 OZ v5 必须的重写

因为同时继承了 `ERC721Enumerable`，OZ v5 要求重写这两个钩子（否则编译报错）：

```solidity
function _update(...) override(ERC721Enumerable) { ... }       // 转移/铸造/销毁的统一入口
function _increaseBalance(...) override(ERC721Enumerable) { ... }
function supportsInterface(...) override(ERC721Enumerable) { ... }
```

### 2.7 Gas 优化点

- 全部用自定义 `error`（如 `revert MaxSupplyExceeded()`）代替 `require("字符串")`，部署和调用都更省 gas，前端也更好解析。
- `maxSupply` 用 `immutable`，读取走字节码而非 storage。

### 2.8 自定义错误一览

| error | 触发场景 |
| --- | --- |
| `WrongSaleState` | 在错误的销售阶段调用铸造 |
| `InvalidQuantity` | 数量为 0（或部署时 maxSupply 为 0） |
| `MaxPerTxExceeded` / `MaxPerWalletExceeded` | 超出单笔 / 单钱包限制 |
| `MaxSupplyExceeded` | 超出总量 |
| `InsufficientPayment` | 付款不足 |
| `InvalidMerkleProof` | 白名单证明无效 |
| `WithdrawFailed` | 提现转账失败 |
| `ZeroAddress` | 铸造目标为零地址 |
| `NonexistentToken` | 查询不存在的 tokenURI |

---

## 三、典型调用时序（owner + 用户）

```
owner: setMerkleRoot(root)        # 写入白名单根
owner: setSaleState(1)            # 开启白名单阶段
user : whitelistMint(2, proof)    # 白名单用户低价铸造（前端提供 proof）
owner: setSaleState(2)            # 切换到公售
user : publicMint(3)              # 公众原价铸造
owner: setBaseURI("ipfs://...")   # 揭晓正式元数据
owner: withdraw()                 # 提取全部销售款
```

---

## 四、已知局限 / 可改进项（面试可主动提）

- **单钱包限制可被多地址绕过**：行业通病，彻底解决需链下风控或 KYC。
- **没有退款机制**：用户多付不退，靠前端精确计算 `value`。
- **白名单无单独限额**：白名单和公售共用 `maxPerWallet`，如需分开要额外记账。
- **可扩展方向**：加入 `Pausable`（紧急暂停）、`ERC2981`（二级版税）、`Permit`/签名白名单、分阶段不同 `maxPerWallet` 等。
