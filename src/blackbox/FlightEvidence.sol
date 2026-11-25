// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

/// @notice Unichain Sepolia evidence submitted by accounts independent of the recorder.
contract FlightEvidence {
    error InvalidEvidence();
    error Unauthorized();

    event Observation(bytes32 indexed flightId, uint32 indexed actionId, bytes32 frame, bytes32 bundle, bool released);
    event Vision(
        bytes32 indexed flightId, uint32 indexed actionId, bytes32 frame, bytes32 model, bytes32 result, uint8 finding
    );

    address public immutable observer;
    address public immutable modelSigner;
    mapping(bytes32 => bool) private observed;
    mapping(bytes32 => bool) private inferred;

    constructor(address observer_, address modelSigner_) {
        if (observer_ == address(0) || modelSigner_ == address(0) || observer_ == modelSigner_) {
            revert InvalidEvidence();
        }
        observer = observer_;
        modelSigner = modelSigner_;
    }

    // Observers submit only after independently preserving and checking the encrypted bundle.
    function observe(bytes32 flightId, uint32 actionId, bytes32 frame, bytes32 bundle, bool released) external {
        if (msg.sender != observer) revert Unauthorized();
        bytes32 key = keccak256(abi.encode(flightId, actionId));
        if (observed[key] || flightId == bytes32(0) || actionId == 0 || frame == bytes32(0) || bundle == bytes32(0)) {
            revert InvalidEvidence();
        }
        observed[key] = true;
        emit Observation(flightId, actionId, frame, bundle, released);
    }

    // 1 = person in zone, 2 = no person detected, 3 = uncertain.
    function attestVision(
        bytes32 flightId,
        uint32 actionId,
        bytes32 frame,
        bytes32 model,
        bytes32 result,
        uint8 finding
    ) external {
        if (msg.sender != modelSigner) revert Unauthorized();
        bytes32 key = keccak256(abi.encode(flightId, actionId));
        if (
            inferred[key] || flightId == bytes32(0) || actionId == 0 || frame == bytes32(0) || model == bytes32(0)
                || result == bytes32(0) || finding == 0 || finding > 3
        ) revert InvalidEvidence();
        inferred[key] = true;
        emit Vision(flightId, actionId, frame, model, result, finding);
    }
}
