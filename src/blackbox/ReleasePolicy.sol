// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {AbstractReactive} from "@reactive/src/base/AbstractReactive.sol";
import {ISystemContract} from "@reactive/src/interfaces/ISystemContract.sol";
import {ReleaseGate} from "./ReleaseGate.sol";

/// @notice Converts authenticated, unexpired vision attestations into Base callbacks.
contract ReleasePolicy is AbstractReactive {
    uint256 private constant BASE = 84532;
    uint256 private constant VISION = uint256(keccak256("VisionAttested(bytes32,bytes32,bytes32,bytes32,uint8,uint64)"));
    address public immutable owner;
    address public gate;
    mapping(bytes32 => bool) public processed;

    error InvalidConfiguration();
    event ReleaseEvaluated(bytes32 indexed requestId, bytes32 frame, bytes32 result, bool allowed);

    constructor() payable {
        owner = msg.sender;
    }

    function configure(address gate_) external {
        if (msg.sender != owner || gate != address(0) || gate_ == address(0)) revert InvalidConfiguration();
        gate = gate_;
        SYSTEM.subscribe(BASE, gate_, VISION, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
    }

    function react(LogRecord memory log) external override onlySystem {
        if (gate == address(0) || log.chainId != BASE || log.contractAddress != gate
            || log.topic0 != VISION || log.topic1 == 0 || log.data.length != 160) return;
        bytes32 requestId = bytes32(log.topic1);
        if (processed[requestId]) return;
        (bytes32 frame, bytes32 model, bytes32 result, uint256 finding, uint256 expiry) =
            abi.decode(log.data, (bytes32, bytes32, bytes32, uint256, uint256));
        if (frame == bytes32(0) || model == bytes32(0) || result == bytes32(0) || finding == 0 || finding > 3
            || expiry > type(uint64).max || block.timestamp >= expiry) return;
        bool allowed = finding == 2;
        processed[requestId] = true;
        emit ReleaseEvaluated(requestId, frame, result, allowed);
        SYSTEM.requestCallbackV_1_0(ISystemContract.CallbackConfiguration_V_1_0({
            chainId: BASE,
            recipient: gate,
            gasLimit: 500_000,
            payload: abi.encodeCall(ReleaseGate.resolveRelease, (address(0), requestId, frame, result, allowed))
        }));
    }

    function coverDebt() external {
        _coverDebt();
    }
}
