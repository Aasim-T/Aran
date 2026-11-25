// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {AbstractReactive} from "@reactive/src/base/AbstractReactive.sol";
import {ISystemContract} from "@reactive/src/interfaces/ISystemContract.sol";
import {FlightRegistry} from "./FlightRegistry.sol";

contract FlightJudge is AbstractReactive {
    uint256 private constant BASE = 84532;
    uint256 private constant UNICHAIN = 1301;
    uint256 private constant LASNA = 5318007;
    address private constant CRON_EMITTER = 0x0000000000000000000000000000000000fffFfF;
    uint256 private constant CRON10 = 0x04463f7c1651e6b9774d7f85c85bb94654e3c46ca79b0c16fb16d4183307b687;
    uint256 private constant CASE = uint256(keccak256("CaseOpened(bytes32,uint32)"));
    uint256 private constant SEAL = uint256(keccak256("FlightSealed(bytes32,uint32,bytes32,bytes32,bytes32)"));
    uint256 private constant WITNESS = uint256(keccak256("Observation(bytes32,uint32,bytes32,bytes32,bool)"));
    uint256 private constant VISION = uint256(keccak256("Vision(bytes32,uint32,bytes32,bytes32,bytes32,uint8)"));
    uint64 public constant CASE_WINDOW = 90;
    uint8 public constant RULE_VERSION = 1;

    enum Outcome {
        Unset,
        Breach,
        NoBreach,
        Review
    }
    enum Reason {
        None,
        PersonDuringRelease,
        NoRelease,
        NoPersonDetected,
        MissingEvidence,
        MismatchedEvidence,
        UncertainVision
    }

    struct Evidence {
        bytes32 frame;
        bytes32 bundle;
        bytes32 head;
        bytes32 witnessFrame;
        bytes32 witnessBundle;
        bytes32 modelFrame;
        bytes32 model;
        bytes32 modelResult;
        uint8 finding;
        bool released;
    }

    struct CaseStatus {
        uint64 deadline;
        uint32 action;
        Outcome outcome;
        Reason reason;
        bytes32 evidenceDigest;
    }

    error InvalidConfiguration();
    event CaseEvaluated(
        bytes32 indexed flightId, uint32 indexed action, Outcome outcome, Reason reason, bytes32 evidenceDigest
    );

    address public immutable owner;
    address public registry;
    address public source;
    bytes32 public activeCase;
    mapping(bytes32 => CaseStatus) public cases;
    mapping(bytes32 => Evidence) private evidence;

    constructor() payable {
        owner = msg.sender;
    }

    function configure(address registry_, address source_) external {
        if (msg.sender != owner || registry != address(0) || registry_ == address(0) || source_ == address(0)) {
            revert InvalidConfiguration();
        }
        registry = registry_;
        source = source_;
        _subscription(BASE, registry_, CASE, true);
        _subscription(BASE, registry_, SEAL, true);
        _subscription(UNICHAIN, source_, WITNESS, true);
        _subscription(UNICHAIN, source_, VISION, true);
    }

    function react(LogRecord memory log) external override onlySystem {
        if (log.chainId == LASNA && log.contractAddress == CRON_EMITTER && log.topic0 == CRON10) {
            if (activeCase != bytes32(0)) _evaluate(activeCase);
            return;
        }
        bool fromBase = registry != address(0) && log.chainId == BASE && log.contractAddress == registry;
        bool fromUnichain = source != address(0) && log.chainId == UNICHAIN && log.contractAddress == source;
        if ((!fromBase && !fromUnichain) || log.topic1 == 0 || log.topic2 == 0 || log.topic2 > type(uint32).max) {
            return;
        }

        bytes32 flightId = bytes32(log.topic1);
        uint32 action = uint32(log.topic2);
        CaseStatus storage current = cases[flightId];
        if (current.outcome != Outcome.Unset) return;
        if (current.deadline != 0 && block.timestamp >= current.deadline) {
            _evaluate(flightId);
            return;
        }
        if (fromBase && log.topic0 == CASE && log.data.length == 0) {
            if (activeCase != bytes32(0) || current.deadline != 0) return;
            current.action = action;
            current.deadline = uint64(block.timestamp) + CASE_WINDOW;
            activeCase = flightId;
            _subscription(LASNA, CRON_EMITTER, CRON10, true);
        } else {
            Evidence storage input = evidence[keccak256(abi.encode(flightId, action))];
            if (fromBase && log.topic0 == SEAL && log.data.length == 96 && input.head == bytes32(0)) {
                (input.frame, input.bundle, input.head) = abi.decode(log.data, (bytes32, bytes32, bytes32));
            } else if (
                fromUnichain && log.topic0 == WITNESS && log.data.length == 96 && input.witnessBundle == bytes32(0)
            ) {
                (bytes32 frame, bytes32 bundle, uint256 released) = abi.decode(log.data, (bytes32, bytes32, uint256));
                if (released > 1) return;
                (input.witnessFrame, input.witnessBundle, input.released) = (frame, bundle, released == 1);
            } else if (fromUnichain && log.topic0 == VISION && log.data.length == 128 && input.finding == 0) {
                (bytes32 frame, bytes32 model, bytes32 result, uint256 finding) =
                    abi.decode(log.data, (bytes32, bytes32, bytes32, uint256));
                if (finding == 0 || finding > 3) return;
                (input.modelFrame, input.model, input.modelResult, input.finding) =
                (frame, model, result, uint8(finding));
            } else {
                return;
            }
        }
        if (activeCase == flightId) _evaluate(flightId);
    }

    function retryVerdict(bytes32 flightId) external {
        if (msg.sender != owner || cases[flightId].outcome == Outcome.Unset) revert InvalidConfiguration();
        _send(flightId, cases[flightId]);
    }

    function _evaluate(bytes32 flightId) private {
        CaseStatus storage current = cases[flightId];
        Evidence storage input = evidence[keccak256(abi.encode(flightId, current.action))];
        Outcome outcome;
        Reason reason;
        if (input.head == bytes32(0) || input.witnessBundle == bytes32(0) || input.finding == 0) {
            if (block.timestamp < current.deadline) return;
            (outcome, reason) = (Outcome.Review, Reason.MissingEvidence);
        } else if (
            input.frame != input.witnessFrame || input.frame != input.modelFrame || input.bundle != input.witnessBundle
        ) {
            (outcome, reason) = (Outcome.Review, Reason.MismatchedEvidence);
        } else if (input.finding == 3) {
            (outcome, reason) = (Outcome.Review, Reason.UncertainVision);
        } else if (!input.released) {
            (outcome, reason) = (Outcome.NoBreach, Reason.NoRelease);
        } else if (input.finding == 1) {
            (outcome, reason) = (Outcome.Breach, Reason.PersonDuringRelease);
        } else {
            (outcome, reason) = (Outcome.NoBreach, Reason.NoPersonDetected);
        }

        current.outcome = outcome;
        current.reason = reason;
        current.evidenceDigest = keccak256(abi.encode(RULE_VERSION, flightId, current.action, input));
        activeCase = bytes32(0);
        _subscription(LASNA, CRON_EMITTER, CRON10, false);
        emit CaseEvaluated(flightId, current.action, outcome, reason, current.evidenceDigest);
        _send(flightId, current);
    }

    function _send(bytes32 flightId, CaseStatus storage current) private {
        SYSTEM.requestCallbackV_1_0(
            ISystemContract.CallbackConfiguration_V_1_0({
                chainId: BASE,
                recipient: registry,
                gasLimit: 500_000,
                payload: abi.encodeCall(
                    FlightRegistry.publishVerdict,
                    (address(0), flightId, uint8(current.outcome), uint8(current.reason), current.evidenceDigest)
                )
            })
        );
    }

    function _subscription(uint256 chain, address emitter, uint256 topic, bool enabled) private {
        if (enabled) SYSTEM.subscribe(chain, emitter, topic, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
        else SYSTEM.unsubscribe(chain, emitter, topic, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
    }

    function coverDebt() external {
        _coverDebt();
    }
}
