// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @title Money that waits until its owner takes it
/// @notice The auction never sends ETH to anybody on its own. It writes down who should get
/// how much, and each person takes their own money out.
/// @dev Sending ETH to a contract runs that contract's code, and this code can refuse. If the
/// auction sent the refunds itself, one bidder who refuses could stop it for everybody.
abstract contract Refunds {
    /// @notice How much ETH each account can take out right now.
    mapping(address account => uint256) public owedTo;

    event Withdrawn(address indexed account, uint256 amount);

    error NothingToWithdraw(address account);
    error PaymentFailed(bytes reason);

    /// @notice Take out everything that belongs to you. This works at any time.
    function withdraw() external {
        uint256 amount = owedTo[msg.sender];
        if (amount == 0) revert NothingToWithdraw(msg.sender);

        // This must come before the call. The receiver's code runs during it, and could ask
        // for the same money again.
        owedTo[msg.sender] = 0;
        emit Withdrawn(msg.sender, amount);

        (bool success, bytes memory reason) = msg.sender.call{value: amount}("");
        // This undoes everything, so the money still belongs to the account.
        if (!success) revert PaymentFailed(reason);
    }

    /// @dev Write down that this account may take out some more ETH.
    function _owe(address account, uint256 amount) internal {
        owedTo[account] += amount;
    }
}
