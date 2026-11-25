// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {AbstractCallback} from "@reactive/src/base/AbstractCallback.sol";
import {IPayable} from "@reactive/src/interfaces/IPayable.sol";

/// @notice Base Sepolia authorization gate for simulated package releases.
contract DroneGate is AbstractCallback {
    enum Observation {
        Clear,
        Occupied,
        Uncertain
    }
    enum Status {
        Unknown,
        Pending,
        Denied,
        Authorized,
        Consumed
    }

    struct Mission {
        uint64 generation;
        uint64 lastRequest;
        bool onHold;
        bool suspended;
    }

    struct Request {
        uint64 generation;
        uint64 expiry;
        bytes32 frameHash;
        Status status;
        bool observed;
        bool dropReported;
    }

    error Unauthorized();
    error InvalidState();

    event MissionStarted(bytes32 indexed missionId, uint64 indexed generation);
    event DropRequested(
        bytes32 indexed missionId, uint64 indexed generation, uint64 indexed requestId, bytes32 frameHash, uint64 expiry
    );
    event ObservationSubmitted(
        bytes32 indexed missionId,
        uint64 indexed generation,
        uint64 indexed requestId,
        Observation outcome,
        uint8 quality
    );
    event DropReported(
        bytes32 indexed missionId, uint64 indexed generation, uint64 indexed requestId, bool wasAuthorized
    );
    event DecisionApplied(bytes32 indexed missionId, uint64 indexed generation, uint64 indexed requestId, bool allowed);
    event AuthorizationConsumed(bytes32 indexed missionId, uint64 indexed generation, uint64 indexed requestId);
    event MissionSuspended(bytes32 indexed missionId, uint64 indexed generation);

    address public immutable owner;
    address public immutable operator;
    address public immutable perception;
    address public immutable observer;
    uint64 public constant REQUEST_TTL = 120;

    mapping(bytes32 => Mission) public missions;
    mapping(bytes32 => mapping(uint64 => Request)) public requests;

    constructor(IPayable proxy, address reactive, address operator_, address perception_, address observer_)
        payable
        AbstractCallback(proxy, reactive)
    {
        if (
            operator_ == address(0) || perception_ == address(0) || observer_ == address(0) || operator_ == perception_
                || operator_ == observer_ || perception_ == observer_ || address(proxy) == address(0)
                || reactive == address(0)
        ) revert InvalidState();
        owner = msg.sender;
        operator = operator_;
        perception = perception_;
        observer = observer_;
    }

    function startMission(bytes32 missionId) external {
        if (msg.sender != owner) revert Unauthorized();
        if (missionId == bytes32(0)) revert InvalidState();
        Mission storage mission = missions[missionId];
        mission.generation++;
        mission.onHold = false;
        mission.suspended = false;
        emit MissionStarted(missionId, mission.generation);
    }

    function requestDrop(bytes32 missionId, bytes32 frameHash) external returns (uint64 requestId) {
        if (msg.sender != operator) revert Unauthorized();
        Mission storage mission = missions[missionId];
        if (mission.generation == 0 || mission.onHold || mission.suspended || frameHash == bytes32(0)) {
            revert InvalidState();
        }
        Request storage previous = requests[missionId][mission.lastRequest];
        if (previous.generation == mission.generation) {
            bool live = block.timestamp < previous.expiry;
            // Settle accepted observations in order, even if the callback arrives after expiry.
            if (
                (previous.status == Status.Pending && (live || previous.observed))
                    || (previous.status == Status.Authorized && live)
            ) revert InvalidState();
        }
        requestId = ++mission.lastRequest;
        uint64 expiry = uint64(block.timestamp) + REQUEST_TTL;
        requests[missionId][requestId] = Request(mission.generation, expiry, frameHash, Status.Pending, false, false);
        emit DropRequested(missionId, mission.generation, requestId, frameHash, expiry);
    }

    function submitObservation(
        bytes32 missionId,
        uint64 requestId,
        bytes32 frameHash,
        Observation outcome,
        uint8 quality
    ) external {
        if (msg.sender != perception) revert Unauthorized();
        Mission storage mission = missions[missionId];
        Request storage request = requests[missionId][requestId];
        if (
            mission.onHold || mission.suspended || request.generation != mission.generation
                || request.status != Status.Pending || request.observed || request.frameHash != frameHash
                || block.timestamp >= request.expiry || quality > 100
        ) revert InvalidState();
        request.observed = true;
        emit ObservationSubmitted(missionId, request.generation, requestId, outcome, quality);
    }

    function applyDecision(address reactive, bytes32 missionId, uint64 generation, uint64 requestId, bool allowed)
        external
        onlyServiceProvider
        onlyCallbackSender(reactive)
    {
        Mission storage mission = missions[missionId];
        Request storage request = requests[missionId][requestId];
        if (
            mission.generation != generation || request.generation != generation || mission.onHold || mission.suspended
                || !request.observed || request.status != Status.Pending
        ) return;

        allowed = allowed && block.timestamp < request.expiry;
        request.status = allowed ? Status.Authorized : Status.Denied;
        emit DecisionApplied(missionId, generation, requestId, allowed);
    }

    function consumeAuthorization(bytes32 missionId, uint64 requestId) external {
        if (msg.sender != operator) revert Unauthorized();
        Mission storage mission = missions[missionId];
        Request storage request = requests[missionId][requestId];
        if (
            mission.onHold || mission.suspended || request.generation != mission.generation
                || request.status != Status.Authorized || block.timestamp >= request.expiry
        ) revert InvalidState();
        request.status = Status.Consumed;
        emit AuthorizationConsumed(missionId, mission.generation, requestId);
    }

    function reportDrop(bytes32 missionId, uint64 requestId, bool authorizedAtRelease) external {
        if (msg.sender != observer) revert Unauthorized();
        Mission storage mission = missions[missionId];
        Request storage request = requests[missionId][requestId];
        if (request.status == Status.Unknown || request.dropReported) revert InvalidState();
        request.dropReported = true;
        bool wasAuthorized = authorizedAtRelease && request.status == Status.Consumed;
        if (!wasAuthorized && request.generation == mission.generation) mission.onHold = true;
        emit DropReported(missionId, request.generation, requestId, wasAuthorized);
    }

    function suspendMission(address reactive, bytes32 missionId, uint64 generation)
        external
        onlyServiceProvider
        onlyCallbackSender(reactive)
    {
        Mission storage mission = missions[missionId];
        if (generation == 0 || mission.generation != generation || mission.suspended) return;
        mission.onHold = true;
        mission.suspended = true;
        Request storage pending = requests[missionId][mission.lastRequest];
        if (
            pending.generation == generation
                && (pending.status == Status.Pending || pending.status == Status.Authorized)
        ) {
            pending.status = Status.Denied;
            emit DecisionApplied(missionId, generation, mission.lastRequest, false);
        }
        emit MissionSuspended(missionId, generation);
    }

    function coverDebt() external {
        _coverDebt();
    }
}
