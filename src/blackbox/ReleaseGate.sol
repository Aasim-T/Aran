// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {AbstractCallback} from "@reactive/src/base/AbstractCallback.sol";
import {IPayable} from "@reactive/src/interfaces/IPayable.sol";

/// @notice One expiring permission per simulated parcel release on Base Sepolia.
contract ReleaseGate is AbstractCallback {
    enum Status { Unknown, Pending, Allowed, Denied, Expired }

    struct Request {
        bytes32 frame;
        bytes32 result;
        uint64 expiresAt;
        Status decision;
        uint8 finding;
    }

    uint64 public constant WINDOW = 90;
    address public immutable recorder;
    address public immutable modelSigner;
    mapping(bytes32 => Request) public requests;

    error InvalidRequest();
    error Unauthorized();
    event ReleaseRequested(bytes32 indexed requestId, bytes32 frame, uint64 expiresAt);
    event VisionAttested(bytes32 indexed requestId, bytes32 frame, bytes32 model, bytes32 result, uint8 finding, uint64 expiresAt);
    event ReleaseResolved(bytes32 indexed requestId, bytes32 frame, bytes32 result, bool allowed);

    constructor(IPayable proxy, address policy, address recorder_, address model_) payable AbstractCallback(proxy, policy) {
        if (address(proxy) == address(0) || policy == address(0) || recorder_ == address(0)
            || model_ == address(0) || recorder_ == model_) revert InvalidRequest();
        recorder = recorder_;
        modelSigner = model_;
    }

    function requestRelease(bytes32 requestId, bytes32 frame) external {
        if (msg.sender != recorder) revert Unauthorized();
        if (requestId == bytes32(0) || frame == bytes32(0) || requests[requestId].decision != Status.Unknown) {
            revert InvalidRequest();
        }
        uint64 expiresAt = uint64(block.timestamp) + WINDOW;
        requests[requestId] = Request(frame, bytes32(0), expiresAt, Status.Pending, 0);
        emit ReleaseRequested(requestId, frame, expiresAt);
    }

    function attest(bytes32 requestId, bytes32 frame, bytes32 model, bytes32 result, uint8 finding) external {
        if (msg.sender != modelSigner) revert Unauthorized();
        Request storage request = requests[requestId];
        if (status(requestId) != Status.Pending || request.frame != frame || request.result != bytes32(0)
            || model == bytes32(0) || result == bytes32(0) || finding == 0 || finding > 3) revert InvalidRequest();
        request.result = result;
        request.finding = finding;
        emit VisionAttested(requestId, frame, model, result, finding, request.expiresAt);
    }

    function resolveRelease(address reactive, bytes32 requestId, bytes32 frame, bytes32 result, bool allowed)
        external onlyServiceProvider onlyCallbackSender(reactive)
    {
        Request storage request = requests[requestId];
        if (status(requestId) != Status.Pending) return;
        if (request.frame != frame || result == bytes32(0) || request.result != result
            || (allowed && request.finding != 2)) revert InvalidRequest();
        request.decision = allowed ? Status.Allowed : Status.Denied;
        emit ReleaseResolved(requestId, frame, result, allowed);
    }

    function status(bytes32 requestId) public view returns (Status) {
        Request storage request = requests[requestId];
        if ((request.decision == Status.Pending || request.decision == Status.Allowed)
            && block.timestamp >= request.expiresAt) return Status.Expired;
        return request.decision;
    }

    function coverDebt() external {
        _coverDebt();
    }
}
