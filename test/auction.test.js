// Tests for the auction. Run with: npm test

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { network } from "hardhat";

import { guessBid, makeCommitment, newSalt } from "../scripts/commitment.js";
import { contractError } from "../scripts/errors.js";

const { ethers, networkHelpers } = await network.create();
const { time } = networkHelpers;
const eth = ethers.parseEther;
const { ZeroAddress, ZeroHash } = ethers;
const [omar, ali, sara, hina, zain] = await ethers.getSigners();

const HOUR = 3600;
const BOND = eth("1");
// The same numbers as in the enum Phase in Phases.sol.
const COMMIT = 0n;
const REVEAL = 1n;
const ENDED = 2n;

const balanceOf = (address) => ethers.provider.getBalance(address);

/** Omar starts an auction: one hour to commit, one hour to reveal. */
async function startAuction() {
  return ethers.deployContract("SealedBidAuction", ["a painting", BOND, HOUR, HOUR], omar);
}

/** Make a bid for a person or a contract. Returns what is needed to reveal it later. */
async function makeBid(auction, bidder, amount) {
  const bidderAddress = await ethers.resolveAddress(bidder);
  const salt = newSalt();
  const commitment = makeCommitment(await auction.getAddress(), bidderAddress, amount, salt);
  return { bidder, amount, salt, commitment };
}

/** Make a bid for a person and commit to it. */
async function commit(auction, person, amount) {
  const bid = await makeBid(auction, person, amount);
  await auction.connect(person).commit(bid.commitment, { value: BOND });
  return bid;
}

/** Reveal a bid honestly, or with some details changed. */
function reveal(auction, bid, { bidder, amount, salt, value } = {}) {
  const shown = amount ?? bid.amount;
  return auction
    .connect(bidder ?? bid.bidder)
    .reveal(shown, salt ?? bid.salt, { value: value ?? shown });
}

const startRevealing = async (auction) => time.increaseTo(await auction.commitEnd());
const endAuction = async (auction) => time.increaseTo(await auction.revealEnd());

/** Check that the contract refuses, with exactly this error. */
async function refuses(contract, action, name, args) {
  await assert.rejects(action, (error) => {
    const refused = contractError(contract, error);
    assert.equal(refused.name, name);
    if (args !== undefined) assert.deepEqual(refused.args, args);
    return true;
  });
}

/** The names and arguments of the auction's events in one transaction. */
async function eventsOf(auction, transaction) {
  const receipt = await (await transaction).wait();
  return receipt.logs.map((log) => {
    const event = auction.interface.parseLog(log);
    return [event.name, ...event.args];
  });
}

/** Let everybody withdraw, check that each one gets this much, and that nothing is left. */
async function paysOut(auction, amounts) {
  for (const [person, amount] of amounts) {
    if (amount === 0n) {
      const action = auction.connect(person).withdraw();
      await refuses(auction, action, "NothingToWithdraw", [person.address]);
      continue;
    }
    const before = await balanceOf(person);
    const transaction = await auction.connect(person).withdraw();
    const { fee } = await transaction.wait();
    assert.equal((await balanceOf(person)) - before + fee, amount);
    assert.deepEqual(await eventsOf(auction, transaction), [["Withdrawn", person.address, amount]]);
  }
  assert.equal(await balanceOf(auction), 0n);
}

describe("A normal auction", () => {
  it("sells to the highest bid, and pays everybody exactly what they are owed", async () => {
    const auction = await startAuction();
    assert.equal(await auction.item(), "a painting");
    assert.equal(await auction.seller(), omar.address);
    assert.equal(await auction.phase(), COMMIT);

    const bids = [];
    for (const [person, amount] of [[ali, "3"], [sara, "5"], [zain, "4"]]) {
      const bid = await makeBid(auction, person, eth(amount));
      const transaction = auction.connect(person).commit(bid.commitment, { value: BOND });
      assert.deepEqual(await eventsOf(auction, transaction), [
        ["Committed", person.address, bid.commitment],
      ]);
      bids.push(bid);
    }
    assert.equal(await auction.unrevealed(), 3n);

    await startRevealing(auction);
    assert.equal(await auction.phase(), REVEAL);
    for (const bid of bids) {
      assert.deepEqual(await eventsOf(auction, reveal(auction, bid)), [
        ["Revealed", bid.bidder.address, bid.amount],
      ]);
    }
    assert.equal(await auction.unrevealed(), 0n);

    await endAuction(auction);
    assert.equal(await auction.phase(), ENDED);
    assert.deepEqual(await eventsOf(auction, auction.settle()), [
      ["Settled", sara.address, eth("5"), 0n],
    ]);
    assert.equal(await auction.highestBidder(), sara.address);
    assert.equal(await auction.highestBid(), eth("5"));

    // The losers get bid and bond back, the winner only the bond, and Omar the price.
    await paysOut(auction, [[ali, eth("4")], [sara, BOND], [zain, eth("5")], [omar, eth("5")]]);
  });

  it("finds the same winner in every order of reveals", async () => {
    const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
    for (const order of orders) {
      const auction = await startAuction();
      const bids = [
        await commit(auction, ali, eth("3")),
        await commit(auction, sara, eth("5")),
        await commit(auction, zain, eth("4")),
      ];
      await startRevealing(auction);
      for (const index of order) await reveal(auction, bids[index]);
      await endAuction(auction);
      await auction.settle();
      assert.equal(await auction.highestBidder(), sara.address, `order ${order}`);
      await paysOut(auction, [[ali, eth("4")], [sara, BOND], [zain, eth("5")], [omar, eth("5")]]);
    }
  });

  it("lets a loser take the money out at once, without waiting for the end", async () => {
    const auction = await startAuction();
    const low = await commit(auction, ali, eth("3"));
    const high = await commit(auction, sara, eth("5"));
    await startRevealing(auction);
    await reveal(auction, low);
    // Ali leads. His bid may still be needed, so he only gets the bond so far.
    assert.equal(await auction.owedTo(ali), BOND);
    await reveal(auction, high);
    assert.equal(await auction.owedTo(ali), eth("4"));
    await auction.connect(ali).withdraw();
    // What is left is Sara's bid and bond.
    assert.equal(await balanceOf(auction), eth("6"));
  });

  it("gives a tie to the one who reveals first", async () => {
    const auction = await startAuction();
    const first = await commit(auction, ali, eth("3"));
    const second = await commit(auction, sara, eth("3"));
    await startRevealing(auction);
    await reveal(auction, second);
    await reveal(auction, first);
    await endAuction(auction);
    await auction.settle();
    assert.equal(await auction.highestBidder(), sara.address);
    await paysOut(auction, [[ali, eth("4")], [sara, BOND], [omar, eth("3")]]);
  });

  it("has no winner when nobody bids, or when the only bid is 0", async () => {
    const empty = await startAuction();
    await endAuction(empty);
    assert.deepEqual(await eventsOf(empty, empty.settle()), [["Settled", ZeroAddress, 0n, 0n]]);
    await paysOut(empty, [[omar, 0n]]);

    const auction = await startAuction();
    const bid = await commit(auction, ali, 0n);
    await startRevealing(auction);
    await reveal(auction, bid);
    await endAuction(auction);
    assert.deepEqual(await eventsOf(auction, auction.settle()), [["Settled", ZeroAddress, 0n, 0n]]);
    await paysOut(auction, [[ali, BOND], [omar, 0n]]);
  });
});

describe("The hidden bid", () => {
  it("is not in the transaction. Everybody sees only a hash and the same bond", async () => {
    const auction = await startAuction();
    const bid = await makeBid(auction, ali, eth("3"));
    const transaction = await auction.connect(ali).commit(bid.commitment, { value: BOND });
    assert.equal(transaction.value, BOND);
    const onlyTheHash = auction.interface.encodeFunctionData("commit", [bid.commitment]);
    assert.equal(transaction.data, onlyTheHash);
    assert.deepEqual([...(await auction.bidders(ali))], [bid.commitment, false]);
  });

  it("cannot be guessed by trying all amounts, but only thanks to the salt", async () => {
    const auction = await (await startAuction()).getAddress();
    const amounts = Array.from({ length: 1000 }, (_, index) => eth("0.01") * BigInt(index + 1));
    const guess = (salt) => {
      const commitment = makeCommitment(auction, ali.address, eth("3"), salt);
      return guessBid(auction, ali.address, commitment, amounts, ZeroHash);
    };
    assert.equal(guess(newSalt()), null);
    // Ali was lazy and used 0 as his salt. Now 300 tries are enough.
    assert.equal(guess(ZeroHash), eth("3"));
  });

  it("gets the same hash in JavaScript and in Solidity", async () => {
    const auction = await startAuction();
    const bid = await makeBid(auction, ali, eth("3"));
    assert.equal(await auction.commitmentFor(ali, bid.amount, bid.salt), bid.commitment);
  });

  it("looks different in another auction, for another bidder, amount or salt", async () => {
    const [auction, other] = [await startAuction(), await startAuction()];
    const [salt, otherSalt] = [newSalt(), newSalt()];
    const hashes = [
      await auction.commitmentFor(ali, 3n, salt),
      await other.commitmentFor(ali, 3n, salt),
      await auction.commitmentFor(sara, 3n, salt),
      await auction.commitmentFor(ali, 4n, salt),
      await auction.commitmentFor(ali, 3n, otherSalt),
    ];
    assert.equal(new Set(hashes).size, hashes.length);
  });
});

describe("Attack: a copied commitment", () => {
  it("cannot be opened by the copier, not even with the right numbers", async () => {
    const auction = await startAuction();
    const bid = await commit(auction, sara, eth("5"));
    await auction.connect(hina).commit(bid.commitment, { value: BOND });

    await startRevealing(auction);
    // Sara's reveal is on its way, and everybody can read it. Hina sends the same numbers and
    // is even faster.
    const copied = await auction.commitmentFor(hina, bid.amount, bid.salt);
    await refuses(auction, reveal(auction, bid, { bidder: hina }), "WrongReveal", [
      bid.commitment,
      copied,
    ]);
    await reveal(auction, bid);

    await endAuction(auction);
    await auction.settle();
    assert.equal(await auction.highestBidder(), sara.address);
    // The copy did not only fail, it cost Hina her bond.
    await paysOut(auction, [[sara, BOND], [hina, 0n], [omar, eth("6")]]);
  });

  it("cannot lock out the original, not even when the copy comes first", async () => {
    const auction = await startAuction();
    const bid = await makeBid(auction, sara, eth("5"));
    await auction.connect(hina).commit(bid.commitment, { value: BOND });
    await auction.connect(sara).commit(bid.commitment, { value: BOND });
    await startRevealing(auction);
    await reveal(auction, bid);
    assert.equal(await auction.highestBidder(), sara.address);
  });
});

describe("Attack: a late reveal", () => {
  it("is refused from the first second after the end, but not one second earlier", async () => {
    const auction = await startAuction();
    const onTime = await commit(auction, ali, eth("3"));
    const late = await commit(auction, zain, eth("8"));
    const end = await auction.revealEnd();
    await time.setNextBlockTimestamp(end - 1n);
    await reveal(auction, onTime);
    await time.setNextBlockTimestamp(end);
    await refuses(auction, reveal(auction, late), "WrongPhase", [ENDED, REVEAL]);
  });

  it("does not win, although the bid was the highest, and costs the bond", async () => {
    const auction = await startAuction();
    const onTime = await commit(auction, ali, eth("3"));
    const late = await commit(auction, zain, eth("8"));
    await startRevealing(auction);
    await reveal(auction, onTime);
    await endAuction(auction);
    await refuses(auction, reveal(auction, late), "WrongPhase", [ENDED, REVEAL]);
    await auction.settle();
    await refuses(auction, reveal(auction, late), "WrongPhase", [ENDED, REVEAL]);
    assert.equal(await auction.highestBidder(), ali.address);
    await paysOut(auction, [[ali, BOND], [zain, 0n], [omar, eth("4")]]);
  });
});

describe("Attack: a bidder who never reveals", () => {
  it("loses the bond to the seller, and does not stop the auction", async () => {
    const auction = await startAuction();
    const bid = await commit(auction, ali, eth("3"));
    await commit(auction, sara, eth("9"));
    await commit(auction, zain, eth("7"));
    await startRevealing(auction);
    await reveal(auction, bid);
    await endAuction(auction);
    assert.deepEqual(await eventsOf(auction, auction.settle()), [
      ["Settled", ali.address, eth("3"), BOND * 2n],
    ]);
    await paysOut(auction, [[ali, BOND], [sara, 0n], [zain, 0n], [omar, eth("5")]]);
  });

  it("cannot stop the auction even when nobody reveals", async () => {
    const auction = await startAuction();
    await commit(auction, ali, eth("3"));
    await commit(auction, sara, eth("9"));
    await endAuction(auction);
    assert.deepEqual(await eventsOf(auction, auction.settle()), [
      ["Settled", ZeroAddress, 0n, BOND * 2n],
    ]);
    await paysOut(auction, [[ali, 0n], [sara, 0n], [omar, eth("2")]]);
  });
});

describe("Attack: a loser who tries to block refunds", () => {
  /** Let a contract and Ali bid. The contract leads first, and then Ali outbids it. */
  async function outbidContract(name) {
    const auction = await startAuction();
    const contract = await ethers.deployContract(name, hina);
    const bid = await makeBid(auction, contract, eth("2"));
    await contract.commit(auction, bid.commitment, { value: BOND });
    const higher = await commit(auction, ali, eth("3"));
    await startRevealing(auction);
    await contract.reveal(auction, bid.amount, bid.salt, { value: bid.amount });
    assert.equal(await auction.highestBidder(), await contract.getAddress());
    await reveal(auction, higher);
    return { auction, contract };
  }

  it("works against an auction that sends the refunds itself", async () => {
    const push = await ethers.deployContract("PushAuction");
    const blocker = await ethers.deployContract("Blocker", hina);
    await push.connect(ali).bid({ value: 1n });
    await blocker.bid(push, { value: 2n });
    // Ali would pay a million times more, but nobody can outbid the blocker any more.
    const higher = push.connect(ali).bid({ value: 2_000_000n });
    await refuses(push, higher, "RefundFailed", [await blocker.getAddress()]);
  });

  it("fails here. The blocker only blocks its own money", async () => {
    const { auction, contract } = await outbidContract("Blocker");
    assert.equal(await auction.highestBidder(), ali.address);
    await endAuction(auction);
    await auction.settle();

    const reason = contract.interface.getError("NoThanks").selector;
    await refuses(auction, contract.withdraw(auction), "PaymentFailed", [reason]);
    await auction.connect(ali).withdraw();
    await auction.connect(omar).withdraw();
    // Only the blocker's own bid and bond are left, and still belong to it.
    assert.equal(await balanceOf(auction), eth("3"));
    assert.equal(await auction.owedTo(contract), eth("3"));
  });

  it("gets nothing more by asking again while being paid", async () => {
    const { auction, contract } = await outbidContract("Greedy");
    await contract.withdraw(auction);
    assert.equal(await contract.timesPaid(), 1n);
    assert.equal(
      await contract.refusedWith(),
      auction.interface.getError("NothingToWithdraw").selector,
    );
    assert.equal(await balanceOf(contract), eth("3"));
    // Ali's bid and bond are still there.
    assert.equal(await balanceOf(auction), eth("4"));
  });
});

describe("The rules", () => {
  it("give each phase exactly the time that the seller chose", async () => {
    const auction = await ethers.deployContract("SealedBidAuction", ["x", BOND, 100, 250], omar);
    const start = BigInt(await time.latest());
    assert.equal(await auction.commitEnd(), start + 100n);
    assert.equal(await auction.revealEnd(), start + 350n);
  });

  it("allow no commitment once others may reveal", async () => {
    const auction = await startAuction();
    const onTime = await makeBid(auction, ali, 3n);
    const late = await makeBid(auction, hina, 4n);
    const end = await auction.commitEnd();
    await time.setNextBlockTimestamp(end - 1n);
    await auction.connect(ali).commit(onTime.commitment, { value: BOND });
    await time.setNextBlockTimestamp(end);
    const action = auction.connect(hina).commit(late.commitment, { value: BOND });
    await refuses(auction, action, "WrongPhase", [REVEAL, COMMIT]);
  });

  it("allow no reveal while others may still commit", async () => {
    const auction = await startAuction();
    const bid = await commit(auction, ali, 3n);
    const end = await auction.commitEnd();
    await time.setNextBlockTimestamp(end - 1n);
    await refuses(auction, reveal(auction, bid), "WrongPhase", [COMMIT, REVEAL]);
    await time.setNextBlockTimestamp(end);
    await reveal(auction, bid);
  });

  it("allow one commitment for each account, with exactly the bond", async () => {
    const auction = await startAuction();
    const { commitment } = await makeBid(auction, ali, 3n);
    const send = (hash, value) => auction.connect(ali).commit(hash, { value });
    await refuses(auction, send(commitment, BOND - 1n), "WrongBond", [BOND - 1n, BOND]);
    await refuses(auction, send(commitment, BOND + 1n), "WrongBond", [BOND + 1n, BOND]);
    await refuses(auction, send(ZeroHash, BOND), "ZeroCommitment");
    await send(commitment, BOND);
    await refuses(auction, send(newSalt(), BOND), "AlreadyCommitted", [ali.address]);
    assert.equal(await auction.unrevealed(), 1n);
  });

  it("allow no other bid than the hidden one", async () => {
    const auction = await startAuction();
    const bid = await commit(auction, ali, 5n);
    await startRevealing(auction);
    await refuses(auction, reveal(auction, bid, { amount: 6n }), "WrongReveal");
    await refuses(auction, reveal(auction, bid, { amount: 4n }), "WrongReveal");
    await refuses(auction, reveal(auction, bid, { salt: newSalt() }), "WrongReveal");
    await refuses(auction, reveal(auction, bid, { value: 4n }), "WrongPayment", [4n, 5n]);
    await refuses(auction, reveal(auction, bid, { value: 6n }), "WrongPayment", [6n, 5n]);
    // A wrong try costs nothing but gas.
    await reveal(auction, bid);
    assert.equal(await auction.highestBid(), 5n);
  });

  it("allow one reveal for each commitment", async () => {
    const auction = await startAuction();
    const bid = await commit(auction, ali, 5n);
    await startRevealing(auction);
    await reveal(auction, bid);
    await refuses(auction, reveal(auction, bid), "AlreadyRevealed", [ali.address]);
    await refuses(auction, reveal(auction, bid, { bidder: hina }), "NotCommitted", [hina.address]);
    assert.equal(await auction.owedTo(ali), BOND);
  });

  it("let anyone settle, but only after the end and only once", async () => {
    const auction = await startAuction();
    const bid = await commit(auction, ali, eth("3"));
    await refuses(auction, auction.settle(), "WrongPhase", [COMMIT, ENDED]);
    await startRevealing(auction);
    await reveal(auction, bid);
    const end = await auction.revealEnd();
    await time.setNextBlockTimestamp(end - 1n);
    await refuses(auction, auction.settle(), "WrongPhase", [REVEAL, ENDED]);
    await time.setNextBlockTimestamp(end);
    await auction.connect(hina).settle();
    assert.equal(await auction.settled(), true);
    await refuses(auction, auction.settle(), "AlreadySettled");
    await paysOut(auction, [[ali, BOND], [omar, eth("3")]]);
  });

  it("refuse an auction that makes no sense", async () => {
    const factory = await ethers.getContractFactory("SealedBidAuction");
    await refuses(factory, factory.deploy("x", 0n, HOUR, HOUR), "ZeroBond");
    await refuses(factory, factory.deploy("x", BOND, 0, HOUR), "EmptyPhase");
    await refuses(factory, factory.deploy("x", BOND, HOUR, 0), "EmptyPhase");
  });

  it("refuse ETH that nobody could ever get back", async () => {
    const auction = await startAuction();
    await assert.rejects(ali.sendTransaction({ to: auction, value: 1n }), /revert/);
  });
});
