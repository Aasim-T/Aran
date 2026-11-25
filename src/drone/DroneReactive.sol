// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {AbstractReactive} from "@reactive/src/base/AbstractReactive.sol";
import {ISystemContract} from "@reactive/src/interfaces/ISystemContract.sol";
import {DroneGate} from "./DroneGate.sol";

contract DroneReactive is AbstractReactive {
    uint256 public constant BASE_SEPOLIA = 84532;
    uint8 public constant MIN_QUALITY = 40;
    uint8 public constant MAX_UNCERTAIN = 3;
    uint256 private constant OBSERVATION_TOPIC =
        uint256(keccak256("ObservationSubmitted(bytes32,uint64,uint64,uint8,uint8)"));
    uint256 private constant DROP_TOPIC = uint256(keccak256("DropReported(bytes32,uint64,uint64,bool)"));

    struct Risk {
        uint64 generation;
        uint64 lastObservation;
        uint8 uncertainStreak;
        bool suspended;
    }

    error InvalidConfiguration();
    event PolicyEvaluated(
        bytes32 indexed missionId, uint64 indexed generation, uint64 indexed requestId, bool allowed, uint8 streak
    );
    event SuspensionRequested(
        bytes32 indexed missionId, uint64 indexed generation, uint64 indexed requestId, bool unauthorizedDrop
    );

    address public immutable configurator;
    address public gate;
    mapping(bytes32 => Risk) public risks;

    constructor() payable {
        configurator = msg.sender;
    }

    function configureGate(address gate_) external {
        if (msg.sender != configurator || gate != address(0) || gate_ == address(0)) revert InvalidConfiguration();
        gate = gate_;
        SYSTEM.subscribe(BASE_SEPOLIA, gate_, OBSERVATION_TOPIC, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
        SYSTEM.subscribe(BASE_SEPOLIA, gate_, DROP_TOPIC, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
    }

    function react(LogRecord memory log) external override onlySystem {
        if (
            gate == address(0) || log.chainId != BASE_SEPOLIA || log.contractAddress != gate || log.topic2 == 0
                || log.topic2 > type(uint64).max || log.topic3 == 0 || log.topic3 > type(uint64).max
        ) return;
        bytes32 missionId = bytes32(log.topic1);
        uint64 generation = uint64(log.topic2);
        uint64 requestId = uint64(log.topic3);

        if (log.topic0 == DROP_TOPIC && log.data.length == 32) {
            if (abi.decode(log.data, (uint256)) == 0 && generation >= risks[missionId].generation) {
                _suspend(_generation(missionId, generation), missionId, generation, requestId, true);
            }
        } else if (log.topic0 == OBSERVATION_TOPIC && log.data.length == 64) {
            (uint256 outcome, uint256 quality) = abi.decode(log.data, (uint256, uint256));
            if (
                outcome > uint256(DroneGate.Observation.Uncertain) || quality > 100
                    || generation < risks[missionId].generation
            ) return;
            Risk storage risk = _generation(missionId, generation);
            if (risk.suspended || requestId <= risk.lastObservation) return;
            risk.lastObservation = requestId;
            bool uncertain = quality < MIN_QUALITY || outcome == uint256(DroneGate.Observation.Uncertain);
            risk.uncertainStreak = uncertain ? risk.uncertainStreak + 1 : 0;
            bool allowed = !uncertain && outcome == uint256(DroneGate.Observation.Clear);
            emit PolicyEvaluated(missionId, generation, requestId, allowed, risk.uncertainStreak);
            if (risk.uncertainStreak == MAX_UNCERTAIN) {
                _suspend(risk, missionId, generation, requestId, false);
            } else {
                _callback(
                    abi.encodeCall(DroneGate.applyDecision, (address(0), missionId, generation, requestId, allowed))
                );
            }
        }
    }

    function _generation(bytes32 missionId, uint64 generation) private returns (Risk storage risk) {
        risk = risks[missionId];
        if (risk.generation != generation) {
            risk.generation = generation;
            risk.lastObservation = 0;
            risk.uncertainStreak = 0;
            risk.suspended = false;
        }
    }

    function _suspend(Risk storage risk, bytes32 missionId, uint64 generation, uint64 requestId, bool fault) private {
        if (risk.suspended) return;
        risk.suspended = true;
        emit SuspensionRequested(missionId, generation, requestId, fault);
        _callback(abi.encodeCall(DroneGate.suspendMission, (address(0), missionId, generation)));
    }

    function _callback(bytes memory payload) private {
        SYSTEM.requestCallbackV_1_0(
            ISystemContract.CallbackConfiguration_V_1_0({
                chainId: BASE_SEPOLIA, recipient: gate, gasLimit: 500_000, payload: payload
            })
        );
    }

    function coverDebt() external {
        _coverDebt();
    }
}
