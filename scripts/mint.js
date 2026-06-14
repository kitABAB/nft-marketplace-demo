/**
 * 交互/铸造示例脚本：演示 owner 设置阶段、用户公售铸造、查询持仓、提现。
 *
 * 用法：先部署得到地址，填入 CONTRACT_ADDRESS，或通过环境变量传入：
 *   $env:CONTRACT_ADDRESS="0x..."; npm run mint:local
 */
const hre = require("hardhat");
const { ethers } = hre;

const CONTRACT_ADDRESS = process.env.CONTRACT_ADDRESS || "";

async function main() {
  if (!CONTRACT_ADDRESS) {
    throw new Error("请先设置 CONTRACT_ADDRESS 环境变量（已部署的合约地址）");
  }

  const [owner, user] = await ethers.getSigners();
  const nft = await ethers.getContractAt("CoolCatsNFT", CONTRACT_ADDRESS);

  console.log("合约：", CONTRACT_ADDRESS);
  console.log("owner：", owner.address);
  console.log("user ：", user.address, "\n");

  // 1) owner 切换到公售
  console.log("→ 切换到公售阶段 ...");
  await (await nft.connect(owner).setSaleState(2)).wait();

  // 2) user 公售铸造 2 个
  const price = await nft.publicPrice();
  const quantity = 2n;
  console.log(`→ user 铸造 ${quantity} 个，单价 ${ethers.formatEther(price)} ETH ...`);
  await (await nft.connect(user).publicMint(quantity, { value: price * quantity })).wait();

  // 3) 查询
  const owned = await nft.tokensOfOwner(user.address);
  console.log("user 持有的 tokenId：", owned.map((x) => x.toString()));
  console.log("当前总供应量：", (await nft.totalSupply()).toString());

  // 4) owner 提现
  const before = await ethers.provider.getBalance(owner.address);
  console.log("\n→ owner 提现 ...");
  await (await nft.connect(owner).withdraw()).wait();
  const after = await ethers.provider.getBalance(owner.address);
  console.log("owner 余额变化：", ethers.formatEther(after - before), "ETH（约，含 gas 抵扣）");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
