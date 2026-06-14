const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-toolbox/network-helpers");
const { buildTree, hashLeaf } = require("../scripts/generateMerkle");

const SaleState = { Closed: 0, Whitelist: 1, Public: 2 };

describe("CoolCatsNFT", function () {
  // 默认部署参数
  const NAME = "Cool Cats NFT";
  const SYMBOL = "COOL";
  const MAX_SUPPLY = 100;
  const PUBLIC_PRICE = ethers.parseEther("0.02");
  const WL_PRICE = ethers.parseEther("0.01");
  const MAX_PER_WALLET = 5;
  const MAX_PER_TX = 3;
  const BASE_URI = "ipfs://CID/";

  async function deployFixture() {
    const [owner, alice, bob, carol, outsider] = await ethers.getSigners();

    const Factory = await ethers.getContractFactory("CoolCatsNFT");
    const nft = await Factory.deploy(
      NAME,
      SYMBOL,
      MAX_SUPPLY,
      PUBLIC_PRICE,
      WL_PRICE,
      MAX_PER_WALLET,
      MAX_PER_TX,
      BASE_URI
    );
    await nft.waitForDeployment();

    // 用 alice/bob/carol 组成白名单
    const whitelist = [alice.address, bob.address, carol.address];
    const tree = buildTree(whitelist);
    const root = "0x" + tree.getRoot().toString("hex");
    const proofOf = (addr) => tree.getHexProof(hashLeaf(addr));

    return { nft, owner, alice, bob, carol, outsider, root, proofOf, tree };
  }

  describe("部署", function () {
    it("初始化参数正确", async function () {
      const { nft, owner } = await loadFixture(deployFixture);
      expect(await nft.name()).to.equal(NAME);
      expect(await nft.symbol()).to.equal(SYMBOL);
      expect(await nft.owner()).to.equal(owner.address);
      expect(await nft.maxSupply()).to.equal(MAX_SUPPLY);
      expect(await nft.publicPrice()).to.equal(PUBLIC_PRICE);
      expect(await nft.whitelistPrice()).to.equal(WL_PRICE);
      expect(await nft.maxPerWallet()).to.equal(MAX_PER_WALLET);
      expect(await nft.maxPerTx()).to.equal(MAX_PER_TX);
      expect(await nft.saleState()).to.equal(SaleState.Closed);
      expect(await nft.totalSupply()).to.equal(0);
    });

    it("maxSupply 为 0 应回退", async function () {
      const Factory = await ethers.getContractFactory("CoolCatsNFT");
      await expect(
        Factory.deploy(NAME, SYMBOL, 0, PUBLIC_PRICE, WL_PRICE, MAX_PER_WALLET, MAX_PER_TX, BASE_URI)
      ).to.be.revertedWithCustomError(Factory, "InvalidQuantity");
    });
  });

  describe("公售铸造 publicMint", function () {
    it("非公售阶段不能铸造", async function () {
      const { nft, alice } = await loadFixture(deployFixture);
      await expect(
        nft.connect(alice).publicMint(1, { value: PUBLIC_PRICE })
      ).to.be.revertedWithCustomError(nft, "WrongSaleState");
    });

    it("公售阶段可付费铸造并正确发放 tokenId", async function () {
      const { nft, owner, alice } = await loadFixture(deployFixture);
      await nft.connect(owner).setSaleState(SaleState.Public);

      await expect(nft.connect(alice).publicMint(2, { value: PUBLIC_PRICE * 2n }))
        .to.emit(nft, "Transfer");

      expect(await nft.balanceOf(alice.address)).to.equal(2);
      expect(await nft.totalSupply()).to.equal(2);
      expect(await nft.ownerOf(1)).to.equal(alice.address);
      expect(await nft.ownerOf(2)).to.equal(alice.address);
    });

    it("付款不足应回退", async function () {
      const { nft, owner, alice } = await loadFixture(deployFixture);
      await nft.connect(owner).setSaleState(SaleState.Public);
      await expect(
        nft.connect(alice).publicMint(2, { value: PUBLIC_PRICE })
      ).to.be.revertedWithCustomError(nft, "InsufficientPayment");
    });

    it("数量为 0 应回退", async function () {
      const { nft, owner, alice } = await loadFixture(deployFixture);
      await nft.connect(owner).setSaleState(SaleState.Public);
      await expect(
        nft.connect(alice).publicMint(0, { value: 0 })
      ).to.be.revertedWithCustomError(nft, "InvalidQuantity");
    });

    it("超过单笔上限应回退", async function () {
      const { nft, owner, alice } = await loadFixture(deployFixture);
      await nft.connect(owner).setSaleState(SaleState.Public);
      await expect(
        nft.connect(alice).publicMint(MAX_PER_TX + 1, { value: PUBLIC_PRICE * 4n })
      ).to.be.revertedWithCustomError(nft, "MaxPerTxExceeded");
    });

    it("超过单钱包上限应回退", async function () {
      const { nft, owner, alice } = await loadFixture(deployFixture);
      await nft.connect(owner).setSaleState(SaleState.Public);
      // maxPerWallet=5，先铸 3，再铸 3 => 超出
      await nft.connect(alice).publicMint(3, { value: PUBLIC_PRICE * 3n });
      await expect(
        nft.connect(alice).publicMint(3, { value: PUBLIC_PRICE * 3n })
      ).to.be.revertedWithCustomError(nft, "MaxPerWalletExceeded");
    });

    it("多付的 ETH 留在合约（可被 owner 提走）", async function () {
      const { nft, owner, alice } = await loadFixture(deployFixture);
      await nft.connect(owner).setSaleState(SaleState.Public);
      await nft.connect(alice).publicMint(1, { value: PUBLIC_PRICE * 2n });
      expect(await ethers.provider.getBalance(await nft.getAddress())).to.equal(PUBLIC_PRICE * 2n);
    });
  });

  describe("白名单铸造 whitelistMint", function () {
    it("白名单地址带正确 proof 可铸造", async function () {
      const { nft, owner, alice, root, proofOf } = await loadFixture(deployFixture);
      await nft.connect(owner).setMerkleRoot(root);
      await nft.connect(owner).setSaleState(SaleState.Whitelist);

      await nft.connect(alice).whitelistMint(2, proofOf(alice.address), {
        value: WL_PRICE * 2n,
      });
      expect(await nft.balanceOf(alice.address)).to.equal(2);
    });

    it("非白名单地址应回退", async function () {
      const { nft, owner, outsider, alice, root, proofOf } = await loadFixture(deployFixture);
      await nft.connect(owner).setMerkleRoot(root);
      await nft.connect(owner).setSaleState(SaleState.Whitelist);

      // outsider 不在名单，借用 alice 的 proof 也无法通过
      await expect(
        nft.connect(outsider).whitelistMint(1, proofOf(alice.address), { value: WL_PRICE })
      ).to.be.revertedWithCustomError(nft, "InvalidMerkleProof");
    });

    it("非白名单阶段应回退", async function () {
      const { nft, owner, alice, root, proofOf } = await loadFixture(deployFixture);
      await nft.connect(owner).setMerkleRoot(root);
      // 仍处于 Closed
      await expect(
        nft.connect(alice).whitelistMint(1, proofOf(alice.address), { value: WL_PRICE })
      ).to.be.revertedWithCustomError(nft, "WrongSaleState");
    });

    it("白名单价低于公售价", async function () {
      const { nft, owner, alice, root, proofOf } = await loadFixture(deployFixture);
      await nft.connect(owner).setMerkleRoot(root);
      await nft.connect(owner).setSaleState(SaleState.Whitelist);
      await expect(
        nft.connect(alice).whitelistMint(1, proofOf(alice.address), { value: WL_PRICE - 1n })
      ).to.be.revertedWithCustomError(nft, "InsufficientPayment");
    });
  });

  describe("储备铸造 ownerMint", function () {
    it("owner 可免费铸造给任意地址", async function () {
      const { nft, owner, bob } = await loadFixture(deployFixture);
      await nft.connect(owner).ownerMint(bob.address, 4);
      expect(await nft.balanceOf(bob.address)).to.equal(4);
    });

    it("ownerMint 不受 maxPerWallet / 阶段限制", async function () {
      const { nft, owner, bob } = await loadFixture(deployFixture);
      // maxPerWallet=5，但 owner 可超发
      await nft.connect(owner).ownerMint(bob.address, 10);
      expect(await nft.balanceOf(bob.address)).to.equal(10);
    });

    it("非 owner 调用应回退", async function () {
      const { nft, alice, bob } = await loadFixture(deployFixture);
      await expect(
        nft.connect(alice).ownerMint(bob.address, 1)
      ).to.be.revertedWithCustomError(nft, "OwnableUnauthorizedAccount");
    });

    it("铸造到零地址应回退", async function () {
      const { nft, owner } = await loadFixture(deployFixture);
      await expect(
        nft.connect(owner).ownerMint(ethers.ZeroAddress, 1)
      ).to.be.revertedWithCustomError(nft, "ZeroAddress");
    });
  });

  describe("供应量上限", function () {
    it("超过 maxSupply 应回退", async function () {
      const Factory = await ethers.getContractFactory("CoolCatsNFT");
      const [owner, alice] = await ethers.getSigners();
      // 小供应量便于测试：maxSupply=2, 单笔上限/钱包上限放大
      const nft = await Factory.deploy(NAME, SYMBOL, 2, PUBLIC_PRICE, WL_PRICE, 100, 100, BASE_URI);
      await nft.waitForDeployment();
      await nft.connect(owner).setSaleState(SaleState.Public);

      await nft.connect(alice).publicMint(2, { value: PUBLIC_PRICE * 2n });
      await expect(
        nft.connect(alice).publicMint(1, { value: PUBLIC_PRICE })
      ).to.be.revertedWithCustomError(nft, "MaxSupplyExceeded");
    });
  });

  describe("元数据 tokenURI", function () {
    it("返回 baseURI/{id}.json", async function () {
      const { nft, owner, alice } = await loadFixture(deployFixture);
      await nft.connect(owner).setSaleState(SaleState.Public);
      await nft.connect(alice).publicMint(1, { value: PUBLIC_PRICE });
      expect(await nft.tokenURI(1)).to.equal(`${BASE_URI}1.json`);
    });

    it("查询不存在的 token 应回退", async function () {
      const { nft } = await loadFixture(deployFixture);
      await expect(nft.tokenURI(999)).to.be.revertedWithCustomError(nft, "NonexistentToken");
    });

    it("setBaseURI 后更新", async function () {
      const { nft, owner, alice } = await loadFixture(deployFixture);
      await nft.connect(owner).setSaleState(SaleState.Public);
      await nft.connect(alice).publicMint(1, { value: PUBLIC_PRICE });
      await nft.connect(owner).setBaseURI("ipfs://NEW/");
      expect(await nft.tokenURI(1)).to.equal("ipfs://NEW/1.json");
    });
  });

  describe("查询 tokensOfOwner", function () {
    it("返回地址持有的全部 tokenId", async function () {
      const { nft, owner, alice } = await loadFixture(deployFixture);
      await nft.connect(owner).setSaleState(SaleState.Public);
      await nft.connect(alice).publicMint(3, { value: PUBLIC_PRICE * 3n });
      const ids = (await nft.tokensOfOwner(alice.address)).map((x) => Number(x));
      expect(ids).to.deep.equal([1, 2, 3]);
    });
  });

  describe("提现 withdraw", function () {
    it("owner 可提走全部余额", async function () {
      const { nft, owner, alice } = await loadFixture(deployFixture);
      await nft.connect(owner).setSaleState(SaleState.Public);
      await nft.connect(alice).publicMint(3, { value: PUBLIC_PRICE * 3n });

      const contractBal = await ethers.provider.getBalance(await nft.getAddress());
      expect(contractBal).to.equal(PUBLIC_PRICE * 3n);

      await expect(nft.connect(owner).withdraw()).to.changeEtherBalances(
        [owner, nft],
        [contractBal, -contractBal]
      );
    });

    it("非 owner 不能提现", async function () {
      const { nft, alice } = await loadFixture(deployFixture);
      await expect(
        nft.connect(alice).withdraw()
      ).to.be.revertedWithCustomError(nft, "OwnableUnauthorizedAccount");
    });
  });

  describe("权限与事件", function () {
    it("setSaleState 触发事件", async function () {
      const { nft, owner } = await loadFixture(deployFixture);
      await expect(nft.connect(owner).setSaleState(SaleState.Public))
        .to.emit(nft, "SaleStateChanged")
        .withArgs(SaleState.Public);
    });

    it("非 owner 不能改配置", async function () {
      const { nft, alice } = await loadFixture(deployFixture);
      await expect(
        nft.connect(alice).setSaleState(SaleState.Public)
      ).to.be.revertedWithCustomError(nft, "OwnableUnauthorizedAccount");
      await expect(
        nft.connect(alice).setBaseURI("x")
      ).to.be.revertedWithCustomError(nft, "OwnableUnauthorizedAccount");
    });

    it("supportsInterface 支持 ERC721 与 Enumerable", async function () {
      const { nft } = await loadFixture(deployFixture);
      expect(await nft.supportsInterface("0x80ac58cd")).to.equal(true); // ERC721
      expect(await nft.supportsInterface("0x780e9d63")).to.equal(true); // ERC721Enumerable
    });
  });
});
