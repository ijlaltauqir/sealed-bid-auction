// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {SealedBidAuction} from "../SealedBidAuction.sol";
import {PushAuction} from "./PushAuction.sol";

// Bidders that are contracts, and try to make trouble when they get their money back. Only the
// tests and the demo use them.

/// @notice A contract can bid like everybody else. It only passes the calls on.
abstract contract ContractBidder {
    function commit(SealedBidAuction auction, bytes32 commitment) external payable {
        auction.commit{value: msg.value}(commitment);
    }

    function reveal(SealedBidAuction auction, uint256 amount, bytes32 salt) external payable {
        auction.reveal{value: msg.value}(amount, salt);
    }

    function withdraw(SealedBidAuction auction) external {
        auction.withdraw();
    }
}

/// @notice Refuses every payment. Its hope: if the auction cannot pay it back, nobody can
/// outbid it, or nobody else gets their refund.
contract Blocker is ContractBidder {
    error NoThanks();

    function bid(PushAuction auction) external payable {
        auction.bid{value: msg.value}();
    }

    receive() external payable {
        revert NoThanks();
    }
}

/// @notice Asks for its refund a second time while it is being paid.
contract Greedy is ContractBidder {
    uint256 public timesPaid;

    /// @notice The error that stopped the second call, or 0 if nothing stopped it.
    bytes4 public refusedWith;

    receive() external payable {
        timesPaid += 1;
        // Twice is enough to show the problem.
        if (timesPaid > 1) return;
        try SealedBidAuction(msg.sender).withdraw() {} catch (bytes memory reason) {
            refusedWith = bytes4(reason);
        }
    }
}
