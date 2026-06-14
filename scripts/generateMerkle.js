/**
 * 生成白名单 Merkle Root 与每个地址的 proof。
 *
 * 叶子节点算法必须与合约 whitelistMint 中保持一致：
 *   leaf = keccak256(keccak256(abi.encode(address)))
 * 即 OpenZeppelin 推荐的"双重哈希"方案，可防止第二原像攻击。
 *
 * 运行： node scripts/generateMerkle.js
 */
const { MerkleTree } = require("merkletreejs");
const { ethers } = require("ethers");

// 用 ethers 的 keccak256 作为 merkletreejs 的哈希函数（避免额外依赖 keccak256 包）。
// merkletreejs 会以 Buffer 调用它，这里转成 0x 字符串再转回 Buffer。
function keccak256(data) {
  const hex = ethers.keccak256("0x" + Buffer.from(data).toString("hex"));
  return Buffer.from(hex.slice(2), "hex");
}

// ⚠️ 在这里维护你的白名单地址（部署时替换成真实地址）
const whitelist = [
  "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266", // hardhat 默认账户 #0
  "0x70997970C51812dc3A010C7d01b50e0d17dc79C8", // #1
  "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC", // #2
];

/** 与合约一致的叶子哈希 */
function hashLeaf(address) {
  // abi.encode(address) -> 32 字节左填充；再做双重 keccak256
  const encoded = ethers.AbiCoder.defaultAbiCoder().encode(["address"], [address]);
  const inner = ethers.keccak256(encoded);
  return Buffer.from(ethers.keccak256(inner).slice(2), "hex");
}

function buildTree(addresses) {
  const leaves = addresses.map(hashLeaf);
  return new MerkleTree(leaves, keccak256, { sortPairs: true });
}

function main() {
  const tree = buildTree(whitelist);
  const root = "0x" + tree.getRoot().toString("hex");

  console.log("=== Merkle Root ===");
  console.log(root);
  console.log("\n在 owner 钱包调用：setMerkleRoot(root) 把它写到链上\n");

  console.log("=== 每个地址的 proof ===");
  const proofs = {};
  for (const addr of whitelist) {
    const proof = tree.getHexProof(hashLeaf(addr));
    proofs[addr] = proof;
    console.log(`\n${addr}`);
    console.log(JSON.stringify(proof));
  }

  return { root, proofs };
}

// 既支持命令行直接运行，也支持被其它脚本/测试 require
if (require.main === module) {
  main();
}

module.exports = { buildTree, hashLeaf, whitelist, main };
