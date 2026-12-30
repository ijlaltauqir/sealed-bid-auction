// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @title The clock of the auction
/// @notice First everybody commits, then everybody reveals, then it is over. The times are set
/// when the auction starts, and nobody can change them, not even the seller.
abstract contract Phases {
    enum Phase {
        Commit,
        Reveal,
        Ended
    }

    /// @notice From this second on, no new bids. Revealing starts.
    uint256 public immutable commitEnd;

    /// @notice From this second on, no more reveals. The auction is over.
    uint256 public immutable revealEnd;

    error EmptyPhase();
    error WrongPhase(Phase current, Phase needed);

    /// @dev The phases must never overlap. If somebody could still commit while others reveal,
    /// they would see the bids first and then bid a little more.
    modifier during(Phase needed) {
        Phase current = phase();
        if (current != needed) revert WrongPhase(current, needed);
        _;
    }

    constructor(uint256 commitSeconds, uint256 revealSeconds) {
        if (commitSeconds == 0 || revealSeconds == 0) revert EmptyPhase();
        commitEnd = block.timestamp + commitSeconds;
        revealEnd = commitEnd + revealSeconds;
    }

    /// @notice What can be done right now.
    /// @dev Nothing has to "switch" the phase. A contract cannot wake up on its own, so it
    /// looks at the clock each time somebody calls it.
    function phase() public view returns (Phase) {
        if (block.timestamp < commitEnd) return Phase.Commit;
        if (block.timestamp < revealEnd) return Phase.Reveal;
        return Phase.Ended;
    }
}
