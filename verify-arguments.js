/**
 * hardhat verify 的构造函数参数文件。
 * 这些值必须与 scripts/deploy.js 里实际部署用的参数完全一致，否则验证会失败。
 *
 * 用法：
 *   npx hardhat verify --network sepolia --constructor-args verify-arguments.js <合约地址>
 */
module.exports = [
  "Cool Cats NFT", // name
  "COOL", // symbol
  1000, // maxSupply
  "20000000000000000", // publicPrice  = 0.02 ETH (wei)
  "10000000000000000", // whitelistPrice = 0.01 ETH (wei)
  5, // maxPerWallet
  3, // maxPerTx
  "ipfs://YOUR_CID/", // baseURI（注意：与部署时一致；若部署后改过则填部署当时的值）
];
