const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-toolbox/network-helpers");

describe("Marketplace", function () {
  const FEE_BPS = 250n; // 2.5%
  const BPS = 10000n;
  const PRICE = ethers.parseEther("1");
  const TOKEN_ID = 1n;

  // 部署一个普通 NFT（无版税）+ 市场，并给 seller 铸造一个 token
  async function deployFixture() {
    const [owner, seller, buyer, other] = await ethers.getSigners();

    // 用 CoolCatsNFT 作为被交易的普通 NFT（不支持版税）
    const NFTFactory = await ethers.getContractFactory("CoolCatsNFT");
    const nft = await NFTFactory.deploy(
      "Cool Cats NFT",
      "COOL",
      1000,
      0,
      0,
      100,
      100,
      "ipfs://CID/"
    );
    await nft.waitForDeployment();
    // owner 给 seller 铸造一个（tokenId=1）
    await nft.connect(owner).ownerMint(seller.address, 1);

    const MarketFactory = await ethers.getContractFactory("Marketplace");
    const market = await MarketFactory.deploy(FEE_BPS);
    await market.waitForDeployment();

    return { nft, market, owner, seller, buyer, other };
  }

  // 卖家挂单的便捷函数：approve + listItem
  async function listFixture() {
    const ctx = await deployFixture();
    const { nft, market, seller } = ctx;
    await nft.connect(seller).approve(await market.getAddress(), TOKEN_ID);
    await market.connect(seller).listItem(await nft.getAddress(), TOKEN_ID, PRICE);
    return ctx;
  }

  describe("部署", function () {
    it("初始化手续费正确", async function () {
      const { market } = await loadFixture(deployFixture);
      expect(await market.platformFeeBps()).to.equal(FEE_BPS);
    });

    it("手续费超过上限应回退", async function () {
      const Factory = await ethers.getContractFactory("Marketplace");
      await expect(Factory.deploy(1001)).to.be.revertedWithCustomError(Factory, "FeeTooHigh");
    });
  });

  describe("挂单 listItem", function () {
    it("授权后可成功挂单并触发事件", async function () {
      const { nft, market, seller } = await loadFixture(deployFixture);
      const nftAddr = await nft.getAddress();
      await nft.connect(seller).approve(await market.getAddress(), TOKEN_ID);

      await expect(market.connect(seller).listItem(nftAddr, TOKEN_ID, PRICE))
        .to.emit(market, "ItemListed")
        .withArgs(seller.address, nftAddr, TOKEN_ID, PRICE);

      const listing = await market.getListing(nftAddr, TOKEN_ID);
      expect(listing.price).to.equal(PRICE);
      expect(listing.seller).to.equal(seller.address);
    });

    it("价格为 0 应回退", async function () {
      const { nft, market, seller } = await loadFixture(deployFixture);
      await nft.connect(seller).approve(await market.getAddress(), TOKEN_ID);
      await expect(
        market.connect(seller).listItem(await nft.getAddress(), TOKEN_ID, 0)
      ).to.be.revertedWithCustomError(market, "PriceMustBeAboveZero");
    });

    it("非持有者挂单应回退", async function () {
      const { nft, market, other } = await loadFixture(deployFixture);
      await expect(
        market.connect(other).listItem(await nft.getAddress(), TOKEN_ID, PRICE)
      ).to.be.revertedWithCustomError(market, "NotOwnerOfToken");
    });

    it("未授权市场应回退", async function () {
      const { nft, market, seller } = await loadFixture(deployFixture);
      await expect(
        market.connect(seller).listItem(await nft.getAddress(), TOKEN_ID, PRICE)
      ).to.be.revertedWithCustomError(market, "NotApprovedForMarketplace");
    });

    it("重复挂单应回退", async function () {
      const { nft, market, seller } = await loadFixture(listFixture);
      await expect(
        market.connect(seller).listItem(await nft.getAddress(), TOKEN_ID, PRICE)
      ).to.be.revertedWithCustomError(market, "AlreadyListed");
    });
  });

  describe("取消 / 改价", function () {
    it("卖家可取消挂单", async function () {
      const { nft, market, seller } = await loadFixture(listFixture);
      const nftAddr = await nft.getAddress();
      await expect(market.connect(seller).cancelListing(nftAddr, TOKEN_ID))
        .to.emit(market, "ItemCanceled")
        .withArgs(seller.address, nftAddr, TOKEN_ID);
      const listing = await market.getListing(nftAddr, TOKEN_ID);
      expect(listing.price).to.equal(0);
    });

    it("非卖家不能取消", async function () {
      const { nft, market, other } = await loadFixture(listFixture);
      await expect(
        market.connect(other).cancelListing(await nft.getAddress(), TOKEN_ID)
      ).to.be.revertedWithCustomError(market, "NotSeller");
    });

    it("卖家可改价", async function () {
      const { nft, market, seller } = await loadFixture(listFixture);
      const nftAddr = await nft.getAddress();
      const newPrice = ethers.parseEther("2");
      await expect(market.connect(seller).updateListing(nftAddr, TOKEN_ID, newPrice))
        .to.emit(market, "ItemUpdated")
        .withArgs(seller.address, nftAddr, TOKEN_ID, newPrice);
      expect((await market.getListing(nftAddr, TOKEN_ID)).price).to.equal(newPrice);
    });

    it("取消未挂单的 token 应回退", async function () {
      const { nft, market, seller } = await loadFixture(deployFixture);
      await expect(
        market.connect(seller).cancelListing(await nft.getAddress(), TOKEN_ID)
      ).to.be.revertedWithCustomError(market, "NotListed");
    });
  });

  describe("购买 buyItem（无版税）", function () {
    it("成功购买：NFT 转移、挂单清除、款项入账", async function () {
      const { nft, market, seller, buyer, owner } = await loadFixture(listFixture);
      const nftAddr = await nft.getAddress();

      await expect(market.connect(buyer).buyItem(nftAddr, TOKEN_ID, { value: PRICE }))
        .to.emit(market, "ItemBought")
        .withArgs(buyer.address, nftAddr, TOKEN_ID, PRICE);

      // NFT 已归买家
      expect(await nft.ownerOf(TOKEN_ID)).to.equal(buyer.address);
      // 挂单已清除
      expect((await market.getListing(nftAddr, TOKEN_ID)).price).to.equal(0);

      // 分账：fee = 2.5%，卖家拿剩下的
      const fee = (PRICE * FEE_BPS) / BPS;
      expect(await market.getProceeds(owner.address)).to.equal(fee);
      expect(await market.getProceeds(seller.address)).to.equal(PRICE - fee);
    });

    it("付款不足应回退", async function () {
      const { nft, market, buyer } = await loadFixture(listFixture);
      await expect(
        market.connect(buyer).buyItem(await nft.getAddress(), TOKEN_ID, { value: PRICE - 1n })
      ).to.be.revertedWithCustomError(market, "PriceNotMet");
    });

    it("购买未挂单的 token 应回退", async function () {
      const { nft, market, buyer } = await loadFixture(deployFixture);
      await expect(
        market.connect(buyer).buyItem(await nft.getAddress(), TOKEN_ID, { value: PRICE })
      ).to.be.revertedWithCustomError(market, "NotListed");
    });

    it("多付的部分退给买家（计入 proceeds）", async function () {
      const { nft, market, buyer } = await loadFixture(listFixture);
      const overpay = ethers.parseEther("0.5");
      await market.connect(buyer).buyItem(await nft.getAddress(), TOKEN_ID, {
        value: PRICE + overpay,
      });
      expect(await market.getProceeds(buyer.address)).to.equal(overpay);
    });
  });

  describe("购买 buyItem（含 EIP-2981 版税）", function () {
    async function royaltyFixture() {
      const [owner, seller, buyer, royaltyReceiver] = await ethers.getSigners();

      // 版税 5% 给 royaltyReceiver
      const RoyFactory = await ethers.getContractFactory("RoyaltyNFT");
      const royNft = await RoyFactory.deploy(royaltyReceiver.address, 500);
      await royNft.waitForDeployment();
      await royNft.mint(seller.address); // tokenId = 1

      const MarketFactory = await ethers.getContractFactory("Marketplace");
      const market = await MarketFactory.deploy(FEE_BPS);
      await market.waitForDeployment();

      await royNft.connect(seller).approve(await market.getAddress(), TOKEN_ID);
      await market.connect(seller).listItem(await royNft.getAddress(), TOKEN_ID, PRICE);

      return { royNft, market, owner, seller, buyer, royaltyReceiver };
    }

    it("成交时按 EIP-2981 给版税方分账", async function () {
      const { royNft, market, owner, seller, buyer, royaltyReceiver } = await loadFixture(
        royaltyFixture
      );

      await market.connect(buyer).buyItem(await royNft.getAddress(), TOKEN_ID, { value: PRICE });

      const royalty = (PRICE * 500n) / BPS; // 5%
      const fee = (PRICE * FEE_BPS) / BPS; // 2.5%
      const sellerProceeds = PRICE - royalty - fee;

      expect(await market.getProceeds(royaltyReceiver.address)).to.equal(royalty);
      expect(await market.getProceeds(owner.address)).to.equal(fee);
      expect(await market.getProceeds(seller.address)).to.equal(sellerProceeds);
      expect(await royNft.ownerOf(TOKEN_ID)).to.equal(buyer.address);
    });
  });

  describe("提现 withdrawProceeds", function () {
    it("卖家可提取收入", async function () {
      const { nft, market, seller, buyer } = await loadFixture(listFixture);
      await market.connect(buyer).buyItem(await nft.getAddress(), TOKEN_ID, { value: PRICE });

      const fee = (PRICE * FEE_BPS) / BPS;
      const sellerProceeds = PRICE - fee;

      await expect(market.connect(seller).withdrawProceeds()).to.changeEtherBalance(
        seller,
        sellerProceeds
      );
      expect(await market.getProceeds(seller.address)).to.equal(0);
    });

    it("无余额提现应回退", async function () {
      const { market, other } = await loadFixture(deployFixture);
      await expect(market.connect(other).withdrawProceeds()).to.be.revertedWithCustomError(
        market,
        "NoProceeds"
      );
    });
  });

  describe("管理：手续费", function () {
    it("owner 可调整手续费", async function () {
      const { market, owner } = await loadFixture(deployFixture);
      await expect(market.connect(owner).setPlatformFee(500))
        .to.emit(market, "PlatformFeeUpdated")
        .withArgs(500);
      expect(await market.platformFeeBps()).to.equal(500);
    });

    it("超过上限应回退", async function () {
      const { market, owner } = await loadFixture(deployFixture);
      await expect(market.connect(owner).setPlatformFee(1001)).to.be.revertedWithCustomError(
        market,
        "FeeTooHigh"
      );
    });

    it("非 owner 不能调整", async function () {
      const { market, other } = await loadFixture(deployFixture);
      await expect(market.connect(other).setPlatformFee(100)).to.be.revertedWithCustomError(
        market,
        "OwnableUnauthorizedAccount"
      );
    });
  });
});
