// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Phases} from "./Phases.sol";
import {Refunds} from "./Refunds.sol";

/// @title An auction where all bids stay hidden until the bidding is over
/// @notice Each bidder first commits to a bid by sending only a hash of it, together with a
/// bond. Later they reveal the bid and pay it. The highest revealed bid wins.
/// @dev For learning. Nobody has audited this contract.
contract SealedBidAuction is Phases, Refunds {
    struct Bidder {
        bytes32 commitment;
        bool revealed;
    }

    address public immutable seller;

    /// @notice What everybody pays to take part, no matter how high their bid is. Those who
    /// reveal get it back.
    /// @dev It is the same for all, because an amount that depends on the bid would give a hint.
    uint256 public immutable bond;

    /// @notice What is being sold. Handing it over happens outside of this contract.
    string public item;

    mapping(address account => Bidder) public bidders;

    /// @notice How many bidders have committed and not revealed yet.
    /// @dev A number is enough to know how many bonds are lost in the end. Going through a list
    /// of all bidders would cost more gas with each one, and somebody could make the list so
    /// long that the auction can never be settled.
    uint256 public unrevealed;

    /// @notice The leader so far, and the winner once the auction has ended.
    address public highestBidder;
    uint256 public highestBid;

    bool public settled;

    event Committed(address indexed bidder, bytes32 commitment);
    event Revealed(address indexed bidder, uint256 amount);
    event Settled(address indexed winner, uint256 price, uint256 lostBonds);

    error ZeroBond();
    error WrongBond(uint256 sent, uint256 needed);
    error ZeroCommitment();
    error AlreadyCommitted(address bidder);
    error NotCommitted(address bidder);
    error AlreadyRevealed(address bidder);
    error WrongReveal(bytes32 commitment, bytes32 revealed);
    error WrongPayment(uint256 sent, uint256 bid);
    error AlreadySettled();

    /// @param item_ What is being sold.
    /// @param bond_ What a bidder loses by not revealing. It should hurt: see `settle`.
    /// @param commitSeconds How long bidders can commit.
    /// @param revealSeconds How long they can reveal after that.
    constructor(
        string memory item_,
        uint256 bond_,
        uint256 commitSeconds,
        uint256 revealSeconds
    ) Phases(commitSeconds, revealSeconds) {
        if (bond_ == 0) revert ZeroBond();
        seller = msg.sender;
        item = item_;
        bond = bond_;
    }

    /// @notice Bid without telling anybody how much. Send exactly the bond, not the bid.
    /// @dev Two bidders may send the same commitment. Refusing the second one looks like a good
    /// idea against copying, but then the copy could come first and lock out the original.
    /// @param commitment Made by scripts/commitment.js on the bidder's own computer.
    function commit(bytes32 commitment) external payable during(Phase.Commit) {
        if (msg.value != bond) revert WrongBond(msg.value, bond);
        if (commitment == 0) revert ZeroCommitment();
        // One bid for each account. A second one would overwrite the first, and nobody could
        // ever reveal the first one and get its bond back.
        if (bidders[msg.sender].commitment != 0) revert AlreadyCommitted(msg.sender);

        bidders[msg.sender].commitment = commitment;
        unrevealed += 1;
        emit Committed(msg.sender, commitment);
    }

    /// @notice Show your bid and pay it. If somebody bids more, you can take it out again.
    /// @param amount The bid. Exactly this much ETH must come with the call.
    /// @param salt The secret number that was used for the commitment.
    function reveal(uint256 amount, bytes32 salt) external payable during(Phase.Reveal) {
        // 1. Checks.
        Bidder storage bidder = bidders[msg.sender];
        if (bidder.commitment == 0) revert NotCommitted(msg.sender);
        if (bidder.revealed) revert AlreadyRevealed(msg.sender);
        bytes32 revealed = commitmentFor(msg.sender, amount, salt);
        if (revealed != bidder.commitment) revert WrongReveal(bidder.commitment, revealed);
        if (msg.value != amount) revert WrongPayment(msg.value, amount);

        // 2. Effects. There is no step 3: this function sends nothing to anybody.
        bidder.revealed = true;
        unrevealed -= 1;
        _owe(msg.sender, bond);
        if (amount > highestBid) {
            // The old leader has lost now. At the first reveal this is 0 ETH for address 0.
            _owe(highestBidder, highestBid);
            highestBidder = msg.sender;
            highestBid = amount;
        } else {
            _owe(msg.sender, amount);
        }
        emit Revealed(msg.sender, amount);
    }

    /// @notice Finish the auction. The seller gets the price, and the bonds of everybody who did
    /// not reveal. Anyone can call this, so the seller cannot delay it.
    /// @dev Without a lost bond, not revealing would be free. One person could commit to many
    /// bids from many accounts, watch the others reveal, and then open only the cheapest bid
    /// that still wins.
    function settle() external during(Phase.Ended) {
        if (settled) revert AlreadySettled();
        settled = true;
        uint256 lostBonds = unrevealed * bond;
        _owe(seller, highestBid + lostBonds);
        emit Settled(highestBidder, highestBid, lostBonds);
    }

    /// @notice The commitment for a bid.
    /// @dev Do not ask a node on the internet for this, because it would learn your bid. Use
    /// scripts/commitment.js, which does the same on your own computer.
    ///
    /// The bidder's address is what makes a copied commitment useless. The salt stops others
    /// from trying all likely bids. With the address of the auction, the same bid and salt look
    /// different in two auctions.
    function commitmentFor(
        address bidder,
        uint256 amount,
        bytes32 salt
    ) public view returns (bytes32) {
        return keccak256(abi.encode(address(this), bidder, amount, salt));
    }
}
