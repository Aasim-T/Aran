// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {AbstractCallback} from "@reactive/src/base/AbstractCallback.sol";
import {IPayable} from "@reactive/src/interfaces/IPayable.sol";

/// @notice Base Sepolia recorder commitments and published incident verdicts.
contract FlightRegistry is AbstractCallback {
    struct Flight {
        bytes32 head;
        uint32 count;
        bool opened;
        bool closed;
    }

    struct Verdict {
        uint8 outcome;
        uint8 reason;
        bytes32 evidence;
    }

    error InvalidState();
    error Unauthorized();

    event FlightOpened(bytes32 indexed flightId);
    event Checkpoint(bytes32 indexed flightId, uint32 count, bytes32 previous, bytes32 head);
    event FlightSealed(bytes32 indexed flightId, uint32 indexed actionId, bytes32 frame, bytes32 bundle, bytes32 head);
    event CaseOpened(bytes32 indexed flightId, uint32 indexed actionId);
    event VerdictPublished(bytes32 indexed flightId, uint8 outcome, uint8 reason, bytes32 evidence);

    address public immutable recorder;
    address public immutable reviewer;
    bytes32 public activeCase;
    mapping(bytes32 => Flight) public flights;
    mapping(bytes32 => Verdict) public verdicts;

    constructor(IPayable proxy, address reactive, address recorder_, address reviewer_)
        payable
        AbstractCallback(proxy, reactive)
    {
        if (
            address(proxy) == address(0) || reactive == address(0) || recorder_ == address(0) || reviewer_ == address(0)
                || recorder_ == reviewer_
        ) revert InvalidState();
        recorder = recorder_;
        reviewer = reviewer_;
    }

    function openFlight(bytes32 flightId) external {
        if (msg.sender != recorder) revert Unauthorized();
        if (flightId == bytes32(0) || flights[flightId].opened) revert InvalidState();
        flights[flightId].opened = true;
        emit FlightOpened(flightId);
    }

    function checkpoint(bytes32 flightId, uint32 count, bytes32 previous, bytes32 head) external {
        if (msg.sender != recorder) revert Unauthorized();
        _checkpoint(flightId, count, previous, head);
    }

    function sealFlight(
        bytes32 flightId,
        uint32 actionId,
        uint32 count,
        bytes32 previous,
        bytes32 head,
        bytes32 frame,
        bytes32 bundle
    ) external {
        if (msg.sender != recorder) revert Unauthorized();
        if (actionId == 0 || frame == bytes32(0) || bundle == bytes32(0)) revert InvalidState();
        _checkpoint(flightId, count, previous, head);
        flights[flightId].closed = true;
        emit FlightSealed(flightId, actionId, frame, bundle, head);
    }

    function openCase(bytes32 flightId, uint32 actionId) external {
        if (msg.sender != reviewer) revert Unauthorized();
        if (activeCase != bytes32(0) || !flights[flightId].opened || verdicts[flightId].outcome != 0 || actionId == 0) {
            revert InvalidState();
        }
        activeCase = flightId;
        emit CaseOpened(flightId, actionId);
    }

    function publishVerdict(address reactive, bytes32 flightId, uint8 outcome, uint8 reason, bytes32 evidence)
        external
        onlyServiceProvider
        onlyCallbackSender(reactive)
    {
        if (verdicts[flightId].outcome != 0) return;
        if (activeCase != flightId || flightId == bytes32(0) || outcome == 0 || outcome > 3) revert InvalidState();
        verdicts[flightId] = Verdict(outcome, reason, evidence);
        activeCase = bytes32(0);
        emit VerdictPublished(flightId, outcome, reason, evidence);
    }

    function _checkpoint(bytes32 flightId, uint32 count, bytes32 previous, bytes32 head) private {
        Flight storage flight = flights[flightId];
        if (
            !flight.opened || flight.closed || count <= flight.count || previous != flight.head || head == bytes32(0)
                || head == previous
        ) revert InvalidState();
        flight.head = head;
        flight.count = count;
        emit Checkpoint(flightId, count, previous, head);
    }

    function coverDebt() external {
        _coverDebt();
    }
}

