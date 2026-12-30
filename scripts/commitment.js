// Makes the hidden bid on the bidder's own computer. Nothing here talks to the chain.

import { AbiCoder, hexlify, keccak256, randomBytes } from "ethers";

/**
 * A new secret number for one bid. The bidder has to keep it until the reveal: without it, the
 * bid cannot be opened and the bond is lost.
 */
export function newSalt() {
  return hexlify(randomBytes(32));
}

/** The same hash as commitmentFor in SealedBidAuction.sol. */
export function makeCommitment(auctionAddress, bidderAddress, amount, salt) {
  const encoded = AbiCoder.defaultAbiCoder().encode(
    ["address", "address", "uint256", "bytes32"],
    [auctionAddress, bidderAddress, amount, salt],
  );
  return keccak256(encoded);
}

/** Try a list of amounts, like a curious bidder would. Returns the one that fits, or null. */
export function guessBid(auctionAddress, bidderAddress, commitment, amounts, salt) {
  for (const amount of amounts) {
    if (makeCommitment(auctionAddress, bidderAddress, amount, salt) === commitment) return amount;
  }
  return null;
}
