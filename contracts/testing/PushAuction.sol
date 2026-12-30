// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @title An auction that sends refunds on its own. DO NOT COPY THIS
/// @notice A small open auction with a common mistake. It is only here so that the tests can
/// show that Blocker is a real attack: here it works.
contract PushAuction {
    address public highestBidder;
    uint256 public highestBid;

    error BidTooLow(uint256 highestBid);
    error RefundFailed(address bidder);

    function bid() external payable {
        if (msg.value <= highestBid) revert BidTooLow(highestBid);
        address loser = highestBidder;
        uint256 refund = highestBid;
        highestBidder = msg.sender;
        highestBid = msg.value;

        // MISTAKE: the loser decides if this works. If not, the new bid is undone as well.
        (bool success, ) = loser.call{value: refund}("");
        if (!success) revert RefundFailed(loser);
    }
}
