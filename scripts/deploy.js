/**
 * 部署 CoolCatsNFT 合约。
 *
 * 本地：  npm run deploy:local   （需先 npm run node）
 * 测试网：npm run deploy:sepolia （需配置 .env）
 */
const hre = require("hardhat");
const { ethers } = hre;

async function main() {
  const [deployer] = await ethers.getSigners();
  console.log("部署账户：", deployer.address);
  console.log("账户余额：", ethers.formatEther(await ethers.provider.getBalance(deployer.address)), "ETH\n");

  // ---- 构造参数（按需修改）----
  const name = "Cool Cats NFT";
  const symbol = "COOL";
  const maxSupply = 1000;
  const publicPrice = ethers.parseEther("0.02");
  const whitelistPrice = ethers.parseEther("0.01");
  const maxPerWallet = 5;
  const maxPerTx = 3;
  const baseURI = "ipfs://YOUR_CID/"; // 部署后用 setBaseURI 替换为真实 CID

  const Factory = await ethers.getContractFactory("CoolCatsNFT");
  const nft = await Factory.deploy(
    name,
    symbol,
    maxSupply,
    publicPrice,
    whitelistPrice,
    maxPerWallet,
    maxPerTx,
    baseURI
  );
  await nft.waitForDeployment();

  const address = await nft.getAddress();
  console.log("✅ CoolCatsNFT 已部署到：", address);
  console.log("\n后续步骤：");
  console.log(`  1) setMerkleRoot(<root>)  设置白名单`);
  console.log(`  2) setSaleState(1)        开启白名单阶段（2 为公售）`);
  console.log(`  3) setBaseURI("ipfs://真实CID/")  设置元数据`);

  // 在公链上提示如何做合约验证
  if (hre.network.name !== "hardhat" && hre.network.name !== "localhost") {
    console.log("\n开源验证：");
    console.log(
      `  npx hardhat verify --network ${hre.network.name} ${address} ` +
        `"${name}" "${symbol}" ${maxSupply} ${publicPrice} ${whitelistPrice} ` +
        `${maxPerWallet} ${maxPerTx} "${baseURI}"`
    );
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
