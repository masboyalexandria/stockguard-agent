// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title PlanAudit — on-chain audit anchor for StockGuard Agent decisions.
/// @notice Stores the hash of each agent decision record (plan accepted or
/// refused by guardrails) on Base Sepolia. The full record stays off-chain
/// (it is reproducible from the feed seed + inputs); this contract makes
/// the decision tamper-evident and timestamped. It holds no funds and
/// executes no trades.
contract PlanAudit {
    struct Decision {
        bytes32 recordHash; // sha256 of the canonical audit record
        bytes32 planHash;   // sha256 of plan + feed snapshot
        bool accepted;      // guardrail verdict
        uint64 feedTick;    // price-feed tick the plan was built from
        uint256 anchoredAt; // block timestamp
        address agent;      // account that anchored the record
    }

    Decision[] public decisions;

    event DecisionAnchored(
        uint256 indexed index,
        bytes32 recordHash,
        bytes32 planHash,
        bool accepted,
        uint64 feedTick
    );

    /// @notice Anchor one agent decision record.
    function anchor(
        bytes32 recordHash,
        bytes32 planHash,
        bool accepted,
        uint64 feedTick
    ) external returns (uint256 index) {
        index = decisions.length;
        decisions.push(
            Decision({
                recordHash: recordHash,
                planHash: planHash,
                accepted: accepted,
                feedTick: feedTick,
                anchoredAt: block.timestamp,
                agent: msg.sender
            })
        );
        emit DecisionAnchored(index, recordHash, planHash, accepted, feedTick);
    }

    function decisionCount() external view returns (uint256) {
        return decisions.length;
    }

    function getDecision(uint256 index) external view returns (Decision memory) {
        return decisions[index];
    }
}
