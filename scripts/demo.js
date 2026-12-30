// One auction from the first bid to the last refund, on a chain in memory. Run with: npm run demo
// The accounts are Hardhat's test accounts. Their keys are public: never send them real ETH.

import { network } from "hardhat";

import { guessBid, makeCommitment, newSalt } from "./commitment.js";
import { contractError } from "./errors.js";

const { ethers, networkHelpers } = await network.create();
const [omar, ali, sara, hina, bilal, zain] = await ethers.getSigners();
const eth = ethers.parseEther;
const show = (wei) => Number(ethers.formatEther(wei));

const HOUR = 3600;
const BOND = eth("1");

const auction = await ethers.deployContract(
  "SealedBidAuction",
  ["a painting", BOND, HOUR, HOUR],
  omar,
);
const auctionAddress = await auction.getAddress();
const blocker = await ethers.deployContract("Blocker", hina);

/** Do one step, and print what happened. */
async function step(text, action) {
  try {
    await action();
    console.log(`  ${text}: done`);
  } catch (error) {
    console.log(`  ${text}: REFUSED, ${contractError(auction, error).name}`);
  }
}

/** Let someone take out their money, and print how much it was. */
async function withdraw(name, person) {
  const amount = await auction.owedTo(person);
  await step(`${name} withdraws ${show(amount)} ETH`, () => auction.connect(person).withdraw());
}

/** Make a bid on the bidder's own computer. The salt never leaves it before the reveal. */
async function makeBid(bidder, amount) {
  const salt = newSalt();
  const bidderAddress = await bidder.getAddress();
  const commitment = makeCommitment(auctionAddress, bidderAddress, amount, salt);
  return { amount, salt, commitment };
}

const commit = (person, bid) => auction.connect(person).commit(bid.commitment, { value: BOND });
const reveal = (person, bid) =>
  auction.connect(person).reveal(bid.amount, bid.salt, { value: bid.amount });

console.log(`Omar sells ${await auction.item()}. One hour to commit, then one hour to reveal`);
console.log(`Everybody pays the same bond, ${show(BOND)} ETH, and gets it back for revealing`);

const bids = {
  ali: await makeBid(ali, eth("3")),
  sara: await makeBid(sara, eth("5")),
  bilal: await makeBid(bilal, eth("9")),
  zain: await makeBid(zain, eth("8")),
  blocker: await makeBid(blocker, eth("2")),
};

console.log("\nHour 1: commit. The chain sees only hashes");
await step("Ali hides a bid of 3 ETH", () => commit(ali, bids.ali));
await step("Sara hides a bid of 5 ETH", () => commit(sara, bids.sara));
await step("Bilal hides a bid of 9 ETH", () => commit(bilal, bids.bilal));
await step("Zain hides a bid of 8 ETH", () => commit(zain, bids.zain));
await step("Hina copies Sara's commitment", () => commit(hina, bids.sara));
await step("Hina also bids 2 ETH with a contract that refuses all ETH", () =>
  blocker.commit(auction, bids.blocker.commitment, { value: BOND }),
);

const amounts = Array.from({ length: 1000 }, (_, index) => eth("0.01") * BigInt(index + 1));
const { commitment } = bids.ali;
const guess = guessBid(auctionAddress, ali.address, commitment, amounts, ethers.ZeroHash);
const found = guess === null ? "none fits" : `it is ${show(guess)} ETH`;
console.log(`  Hina tries ${amounts.length} amounts to guess Ali's bid: ${found}`);

await networkHelpers.time.increaseTo(await auction.commitEnd());
console.log("\nHour 2: reveal, and pay the bid");
await step("Hina's contract reveals 2 ETH and leads", () =>
  blocker.reveal(auction, bids.blocker.amount, bids.blocker.salt, { value: bids.blocker.amount }),
);
await step("Ali reveals 3 ETH and leads", () => reveal(ali, bids.ali));
await step("Hina reads Sara's numbers and sends them first", () => reveal(hina, bids.sara));
await step("Sara reveals 5 ETH and leads", () => reveal(sara, bids.sara));
console.log("  Bilal never reveals");

await networkHelpers.time.increaseTo(await auction.revealEnd());
console.log("\nOver");
await step("Zain reveals 8 ETH too late", () => reveal(zain, bids.zain));
await step("Ali settles the auction", () => auction.connect(ali).settle());
const winner = (await auction.highestBidder()) === sara.address ? "Sara" : "somebody else";
const price = show(await auction.highestBid());
console.log(`  -> ${winner} wins for ${price} ETH, ${await auction.unrevealed()} bonds are lost`);

console.log("\nEverybody takes out their own money");
await step("Hina's contract withdraws 3 ETH", () => blocker.withdraw(auction));
await withdraw("Ali", ali);
await withdraw("Sara", sara);
await withdraw("Hina", hina);
await withdraw("Bilal", bilal);
await withdraw("Zain", zain);
await withdraw("Omar", omar);
const left = show(await ethers.provider.getBalance(auction));
const blocked = show(await auction.owedTo(blocker));
console.log(`  -> ${left} ETH left inside, and ${blocked} of them belong to Hina's contract`);
