/**
 * 一键初始化脚本：部署（或复用）CoolCatsNFT，并自动完成上线前的全部配置：
 *   1) 生成白名单 Merkle root 并写入合约
 *   2) 设置 baseURI（元数据）
 *   3) 切换销售阶段
 *
 * 用法：
 *   本地：  npx hardhat run scripts/setup.js --network localhost
 *   测试网：npx hardhat run scripts/setup.js --network sepolia
 *
 * 可选环境变量：
 *   CONTRACT_ADDRESS  复用已部署的合约（不传则现场部署一个新的）
 *   BASE_URI          元数据前缀（默认 ipfs://YOUR_CID/）
 *   SALE_STATE        0=Closed 1=Whitelist 2=Public（默认 1=白名单）
 */
const hre = require("hardhat");
const { ethers } = hre;
const { buildTree, whitelist } = require("./generateMerkle");

async function main() {
  const [owner] = await ethers.getSigners();
  console.log("操作账户(owner)：", owner.address, "\n");

  // ---- 1. 部署或复用合约 ----
  let nft;
  if (process.env.CONTRACT_ADDRESS) {
    nft = await ethers.getContractAt("CoolCatsNFT", process.env.CONTRACT_ADDRESS);
    console.log("复用已部署合约：", process.env.CONTRACT_ADDRESS);
  } else {
    console.log("未提供 CONTRACT_ADDRESS，现场部署新合约 ...");
    const Factory = await ethers.getContractFactory("CoolCatsNFT");
    nft = await Factory.deploy(
      "Cool Cats NFT",
      "COOL",
      1000,
      ethers.parseEther("0.02"),
      ethers.parseEther("0.01"),
      5,
      3,
      "ipfs://YOUR_CID/"
    );
    await nft.waitForDeployment();
    console.log("✅ 已部署到：", await nft.getAddress());
  }

  // ---- 2. 生成并写入白名单 Merkle root ----
  const tree = buildTree(whitelist);
  const root = "0x" + tree.getRoot().toString("hex");
  console.log("\n→ 写入白名单 Merkle root ...");
  console.log("   名单地址数：", whitelist.length);
  console.log("   root：", root);
  await (await nft.connect(owner).setMerkleRoot(root)).wait();

  // ---- 3. 设置 baseURI ----
  const baseURI = process.env.BASE_URI || "ipfs://YOUR_CID/";
  console.log("\n→ 设置 baseURI：", baseURI);
  await (await nft.connect(owner).setBaseURI(baseURI)).wait();

  // ---- 4. 切换销售阶段 ----
  const saleState = process.env.SALE_STATE ? Number(process.env.SALE_STATE) : 1;
  const stateName = ["Closed", "Whitelist", "Public"][saleState] ?? "Unknown";
  console.log(`\n→ 切换销售阶段：${saleState} (${stateName})`);
  await (await nft.connect(owner).setSaleState(saleState)).wait();

  // ---- 完成 ----
  console.log("\n✅ 初始化完成！当前状态：");
  console.log("   合约地址：", await nft.getAddress());
  console.log("   销售阶段：", (await nft.saleState()).toString(), `(${stateName})`);
  console.log("   merkleRoot：", await nft.merkleRoot());
  console.log("   公售价：", ethers.formatEther(await nft.publicPrice()), "ETH");
  console.log("   白名单价：", ethers.formatEther(await nft.whitelistPrice()), "ETH");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
