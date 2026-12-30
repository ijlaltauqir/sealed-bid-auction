# sealed-bid-auction

An auction where nobody can see the bids until the bidding is over. That is not easy on a
blockchain, because everything that is sent there is public. The trick is to do it in two
steps. First each bidder sends only a hash of their bid. When nobody can bid any more, they
show the real numbers and pay. The highest bid wins, and everybody else who showed their bid
gets their money back.

The first contract that sold `.eth` names, in 2017, also used hidden bids and a reveal
([EIP-162](https://eips.ethereum.org/EIPS/eip-162)).

**For learning, not real funds.** Everything runs on Hardhat's private chain in memory. There
is no testnet and no real ETH in this project. The accounts are Hardhat's test accounts, and
their private keys are public: never send real ETH to them.

Project 3 of 10 in my medium blockchain series.
Previous project: [reentrancy-lab](https://github.com/ijlaltauqir/reentrancy-lab).

```mermaid
sequenceDiagram
    participant S as Sara
    participant A as Auction
    participant O as Omar, the seller
    Note over A: Phase 1: commit
    S->>A: commit(hash) + bond
    Note over A: Phase 2: reveal
    S->>A: reveal(bid, salt) + the bid in ETH
    Note over A: Is the hash the same? Is it the highest bid?
    Note over A: Phase 3: ended
    O->>A: settle()
    O->>A: withdraw()
    A->>O: the price + bonds of those who did not reveal
    S->>A: withdraw()
    A->>S: her bond, and her bid too if she lost
```

## Try it

You need [Node.js](https://nodejs.org) 22.13 or newer.

```
git clone https://github.com/ijlaltauqir/sealed-bid-auction
cd sealed-bid-auction
npm ci
npm test
npm run -s demo
```

`npm ci` installs exactly the versions in `package-lock.json`, including the Solidity
compiler.

| File | What it is |
|---|---|
| `contracts/Phases.sol` | the clock: commit, reveal, ended |
| `contracts/Refunds.sol` | who can take out how much, and `withdraw` |
| `contracts/SealedBidAuction.sol` | the auction itself: `commit`, `reveal`, `settle` |
| `contracts/testing/ContractBidders.sol` | bidders that are contracts and make trouble, only for the tests and the demo |
| `contracts/testing/PushAuction.sol` | an auction with a common mistake, only for the tests |
| `scripts/commitment.js` | makes the salt and the hash on the bidder's own computer |
| `scripts/demo.js` | the story you see below |
| `scripts/errors.js` | turns a failed transaction into the name of the contract's error |

| Function | When | What it does |
|---|---|---|
| `commit(commitment)` | phase 1 | sends the hash of a bid, and the bond. Once for each account |
| `reveal(amount, salt)` | phase 2 | shows the bid and pays it |
| `settle()` | phase 3, once | gives the seller the price and the lost bonds. Anyone can call it |
| `withdraw()` | always | takes out everything that belongs to you |
| `phase()`, `owedTo(account)`, `highestBid()` | always | show what is going on |

## Real output

You should get exactly the same output.

```
$ npm run -s demo
Omar sells a painting. One hour to commit, then one hour to reveal
Everybody pays the same bond, 1 ETH, and gets it back for revealing

Hour 1: commit. The chain sees only hashes
  Ali hides a bid of 3 ETH: done
  Sara hides a bid of 5 ETH: done
  Bilal hides a bid of 9 ETH: done
  Zain hides a bid of 8 ETH: done
  Hina copies Sara's commitment: done
  Hina also bids 2 ETH with a contract that refuses all ETH: done
  Hina tries 1000 amounts to guess Ali's bid: none fits

Hour 2: reveal, and pay the bid
  Hina's contract reveals 2 ETH and leads: done
  Ali reveals 3 ETH and leads: done
  Hina reads Sara's numbers and sends them first: REFUSED, WrongReveal
  Sara reveals 5 ETH and leads: done
  Bilal never reveals

Over
  Zain reveals 8 ETH too late: REFUSED, WrongPhase
  Ali settles the auction: done
  -> Sara wins for 5 ETH, 3 bonds are lost

Everybody takes out their own money
  Hina's contract withdraws 3 ETH: REFUSED, PaymentFailed
  Ali withdraws 4 ETH: done
  Sara withdraws 1 ETH: done
  Hina withdraws 0 ETH: REFUSED, NothingToWithdraw
  Bilal withdraws 0 ETH: REFUSED, NothingToWithdraw
  Zain withdraws 0 ETH: REFUSED, NothingToWithdraw
  Omar withdraws 8 ETH: done
  -> 3 ETH left inside, and 3 of them belong to Hina's contract
```

## How it works

1. **Commit.** Ali picks a bid and a salt, which is a big random number. His computer makes a
   hash of the auction's address, his own address, the bid and the salt. Only this hash goes to
   the chain. Nobody can turn it back into the bid.
2. **Why the salt?** Without it, others could make the hash for 0.01 ETH, 0.02 ETH and so on,
   until one fits. That takes less than a second. The salt has 32 random bytes, and nobody can
   try them all.
3. **The bond.** Everybody sends the same amount with the hash. If Ali sent 3 ETH and Sara 5
   ETH, the hash would hide nothing.
4. **Reveal.** Now nobody can bid any more, so the numbers may become public. Ali sends the bid,
   the salt and the ETH. The contract makes the hash again and compares. If only one digit is
   different, it refuses. He gets his bond back.
5. **The winner.** The contract only remembers the highest bid so far. When somebody bids more,
   the old leader can take the money out at once. If two bids are the same, the one who reveals
   first wins.
6. **Settle.** After the end, anyone can finish the auction. The seller gets the price, and the
   bonds of everybody who did not reveal. The contract does not go through a list of bidders. It
   only counts how many did not reveal, so a thousand bidders cost no more gas than two.
7. **Refunds.** The contract never sends money to anybody on its own. It writes down what it
   owes, and each person takes it out with `withdraw`. If a receiver refuses the ETH, only their
   own withdrawal fails.

## Attacks, and the tests that cover them

All tests are in `test/auction.test.js`.

| Attack | What stops it | Test |
|---|---|---|
| Copy somebody's commitment, and later send the same numbers | the bidder's address is part of the hash | "cannot be opened by the copier, not even with the right numbers" |
| Send the copy first, so that the original is refused | the same hash is allowed twice | "cannot lock out the original, not even when the copy comes first" |
| Reveal after the end | the clock is checked in every call | "is refused from the first second after the end, but not one second earlier" |
| Reveal late and hope to win anyway | a late bid does not count, and the bond is lost | "does not win, although the bid was the highest, and costs the bond" |
| Never reveal | the bond goes to the seller, and `settle` waits for nobody | "loses the bond to the seller, and does not stop the auction" |
| Nobody reveals at all | the same | "cannot stop the auction even when nobody reveals" |
| Lose with a contract that refuses ETH, to block all refunds | everybody takes out their own money | "fails here. The blocker only blocks its own money" |
| Ask for the refund again while being paid | the balance is set to 0 before the ETH is sent | "gets nothing more by asking again while being paid" |
| Guess a bid by trying all amounts | the salt | "cannot be guessed by trying all amounts, but only thanks to the salt" |

The blocker is a real attack. The test "works against an auction that sends the refunds itself"
lets the same contract bid in `PushAuction`, and there nobody can outbid it any more.

I also broke the contracts and `scripts/commitment.js` on purpose, in 64 ways. The tests noticed
every one of them. In the first round two got through, because no test checked how long the
phases last. Now one does.

## Run the tests

```
npm test
```

27 tests. GitHub also runs them after every push.

## Can you explain it?

1. Everybody pays the same bond, and the contract does not ask for the bid itself until the
   reveal. What would the others learn if you had to send your bid together with the hash?
2. Hina copies Sara's hash, and later she can read Sara's bid and salt. Why can she still not
   open her copy? What would happen if the hash was made only from the bid and the salt?
3. Refusing a hash that was already used looks like a good way to stop copying. Why would it
   make things worse?
4. Hina commits to 1, 2, 3 and so on up to 10 ETH from ten accounts. She waits until the others
   have revealed. What is her plan, and what does it cost her here?
5. Ali sends his reveal one minute too early, and the contract refuses it. He can try again
   later. Why does he still have a problem?

## Limits

- A bidder can wait, look at the other bids, and then decide not to reveal. That costs only the
  bond. If the bond is small and the item is expensive, this can be worth it.
- The seller gets the lost bonds, so the seller is happy when somebody misses the reveal. The
  time to reveal should be long, and bidders should not wait until the last minute.
- The clock of a blockchain is not exact. The computers that make the blocks can also leave out
  a transaction for a while.
- A bidder who loses the salt cannot reveal, and loses the bond.
- Only the amounts are hidden. Everybody can see who takes part, and after the reveal also all
  the bids that did not win.
- There is no lowest price. If only one person reveals, they win with any bid above 0.
- The contract only handles the money. It cannot make sure that the seller hands over the item.
- `withdraw` pays only to the account that did the bidding. A contract that cannot receive ETH
  never gets its money back.
- `npm audit` lists a problem in `zod`, a package that Hardhat uses to read its settings. There
  was no fixed version for Hardhat when I made this. It is only a tool on your own computer and
  not part of the contracts.
- Nobody has audited these contracts. Do not put real ETH in them.

Written with Claude as a coding partner.
