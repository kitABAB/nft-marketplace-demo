/**
 * 部署 Marketplace（NFT 交易市场）合约。
 *
 * 本地：  npx hardhat run scripts/deployMarketplace.js --network localhost
 * 测试网：npx hardhat run scripts/deployMarketplace.js --network sepolia
 */
const hre = require("hardhat");
const { ethers } = hre;

async function main() {
  const [deployer] = await ethers.getSigners();
  console.log("部署账户：", deployer.address);

  // 平台手续费：基点，250 = 2.5%（上限 1000 = 10%）
  const platformFeeBps = 250;

  const Factory = await ethers.getContractFactory("Marketplace");
  const market = await Factory.deploy(platformFeeBps);
  await market.waitForDeployment();

  const address = await market.getAddress();
  console.log("✅ Marketplace 已部署到：", address);
  console.log("   平台手续费：", platformFeeBps / 100, "%");

  if (hre.network.name !== "hardhat" && hre.network.name !== "localhost") {
    console.log("\n开源验证：");
    console.log(`  npx hardhat verify --network ${hre.network.name} ${address} ${platformFeeBps}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
