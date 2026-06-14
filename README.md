# Cool Cats NFT 🐱

一个**功能完整的 ERC-721 NFT 合约训练项目**，用于学习 Solidity / web3 开发，并作为求职作品集。

技术栈：**Solidity 0.8.24 + Hardhat + OpenZeppelin v5 + Merkle Tree 白名单**。

---

## ✨ 功能特性

| 功能 | 说明 |
| --- | --- |
| 分阶段销售 | `Closed → Whitelist → Public` 三种状态由 owner 控制 |
| 白名单铸造 | 使用 **Merkle Tree** 校验，链上仅存一个 root，极省 gas |
| 公开发售 | 任何人可付费铸造 |
| 数量限制 | 最大供应量、单钱包持有上限、单笔数量上限 |
| 储备铸造 | owner 可免费铸造（团队预留 / 空投） |
| 资金管理 | owner 安全提现（`ReentrancyGuard` 防重入） |
| 元数据 | 可设置 `baseURI`，`tokenURI` 返回 `baseURI/{id}.json` |
| 链上枚举 | 继承 `ERC721Enumerable`，方便前端查询持仓 |
| Gas 优化 | 使用自定义 `error` 代替 `require` 字符串 |

---

## 📁 项目结构

```
nftSolidity/
├── contracts/
│   ├── CoolCatsNFT.sol        # ① NFT 发行合约（铸造/白名单/提现）
│   ├── Marketplace.sol        # ② NFT 交易市场（挂单/购买/版税/手续费）
│   └── mocks/
│       └── RoyaltyNFT.sol     # 测试用：支持 EIP-2981 版税的 NFT
├── scripts/
│   ├── deploy.js              # 部署 NFT 发行合约
│   ├── deployMarketplace.js   # 部署交易市场合约
│   ├── setup.js               # 一键初始化（部署 + 白名单 + baseURI + 阶段）
│   ├── mint.js                # 交互/铸造示例脚本
│   └── generateMerkle.js      # 生成白名单 Merkle root 和 proof
├── test/
│   ├── CoolCatsNFT.test.js    # NFT 发行合约测试（27 用例）
│   └── Marketplace.test.js    # 交易市场合约测试（21 用例）
├── docs/
│   ├── LOGIC.md               # 发行合约：代码 + 业务逻辑总结
│   └── MARKETPLACE.md         # 交易市场：代码 + 业务逻辑总结
├── hardhat.config.js          # Hardhat 配置
├── verify-arguments.js        # Etherscan 验证用构造参数
├── .env.example               # 环境变量模板
└── package.json
```

> 本项目包含**两个独立合约**：`CoolCatsNFT` 负责**发行/铸造** NFT；`Marketplace` 负责**二级市场买卖**。两者解耦，市场可交易任意 ERC-721。

---

## 🚀 快速开始

### 1. 安装依赖

```bash
npm install
```

### 2. 编译合约

```bash
npm run compile
```

### 3. 运行测试

```bash
npm test
```

### 4. 本地部署

开一个终端启动本地链：

```bash
npm run node
```

另开一个终端部署：

```bash
npm run deploy:local
```

---

## 🌳 白名单工作流

1. 在 `scripts/generateMerkle.js` 里维护白名单地址列表。
2. 运行 `node scripts/generateMerkle.js` 生成 **Merkle Root** 和每个地址的 **proof**。
3. owner 调用 `setMerkleRoot(root)` 把 root 写到链上。
4. owner 调用 `setSaleState(1)` 切换到白名单阶段。
5. 白名单用户调用 `whitelistMint(quantity, proof)` 铸造（proof 由前端提供）。

> 原理：合约里只存一个 32 字节的 root。验证时传入 proof，链上用 `MerkleProof.verify` 重算到 root 即可证明该地址在白名单中——无需把整个名单存上链，极大节省 gas。

---

## 🌐 部署到测试网（Sepolia）

1. 复制 `.env.example` 为 `.env` 并填入 `PRIVATE_KEY`、`SEPOLIA_RPC_URL`、`ETHERSCAN_API_KEY`。
2. 从水龙头领取测试币（如 [sepoliafaucet.com](https://sepoliafaucet.com)）。
3. 部署：

```bash
npm run deploy:sepolia
```

4. 按终端提示运行 `npx hardhat verify ...` 在 Etherscan 开源验证。

---

## 📖 合约核心方法速查

| 方法 | 权限 | 说明 |
| --- | --- | --- |
| `publicMint(quantity)` | 任何人 | 公售铸造（付费） |
| `whitelistMint(quantity, proof)` | 白名单 | 白名单铸造（付费） |
| `ownerMint(to, quantity)` | owner | 免费铸造 |
| `setSaleState(state)` | owner | 切换销售阶段 |
| `setMerkleRoot(root)` | owner | 设置白名单 root |
| `setBaseURI(uri)` | owner | 设置元数据 URI |
| `setMintPrice / setWhitelistPrice` | owner | 调整价格 |
| `withdraw()` | owner | 提取合约 ETH |
| `tokensOfOwner(addr)` | 公开查询 | 返回某地址所有 tokenId |

---

## 🧠 学习要点（面试常问）

- **为什么用 Merkle Tree 做白名单？** 省 gas + 链上不暴露完整名单。
- **`_safeMint` vs `_mint`？** 前者会检查接收方是否能处理 ERC721（防止 token 卡死在合约里）。
- **重入攻击防护？** `withdraw` 用 `call` 转账并加 `nonReentrant`，遵循 checks-effects-interactions。
- **自定义 error 的好处？** 比 `require("字符串")` 更省 gas，且便于前端解析。
- **`immutable` vs `constant`？** `constant` 编译期确定；`immutable` 在构造函数赋值后不可变。

---

## 📜 License

MIT
