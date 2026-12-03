// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {FlightRegistry} from "../blackbox/FlightRegistry.sol";
import {FlightEvidence} from "../blackbox/FlightEvidence.sol";
import {FlightJudge} from "../blackbox/FlightJudge.sol";
import {IReactive} from "@reactive/src/interfaces/IReactive.sol";
import {ISystemContract} from "@reactive/src/interfaces/ISystemContract.sol";
import {IPayable} from "@reactive/src/interfaces/IPayable.sol";

interface Vm {
    struct Log {
        bytes32[] topics;
        bytes data;
        address emitter;
    }

    function etch(address target, bytes calldata code) external;
    function warp(uint256 timestamp) external;
    function expectRevert(bytes4 selector) external;
    function recordLogs() external;
    function prank(address sender) external;
    function getRecordedLogs() external returns (Log[] memory);
}

contract BlackBoxSystem {
    bytes public payload;
    address public target;
    uint256 public callbacks;
    bool public cron;

    function subscribe(uint256 chain, address, uint256, uint256, uint256, uint256) external {
        if (chain == 5318007) cron = true;
    }

    function unsubscribe(uint256 chain, address, uint256, uint256, uint256, uint256) external {
        require(chain == 5318007);
        cron = false;
    }

    function requestCallbackV_1_0(ISystemContract.CallbackConfiguration_V_1_0 calldata config) external {
        require(config.chainId == 84532);
        payload = config.payload;
        target = config.recipient;
        callbacks++;
    }
}

contract BlackBoxTest {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address private constant PROXY = address(0x901);
    address private constant REVIEWER = address(0x902);
    address private constant WITNESS = address(0x903);
    address private constant MODEL = address(0x904);
    address private constant SYSTEM = 0x8888888888888888888888888888888888888888;
    bytes32 private constant FLIGHT = keccak256("flight");
    bytes32 private constant FRAME = keccak256("frame");
    bytes32 private constant PACKET = keccak256("packet");
    bytes32 private constant HEAD = keccak256("head");
    bytes32 private constant WEIGHTS = keccak256("weights");
    bytes32 private constant RESULT = keccak256("result");
    BlackBoxSystem private constant system = BlackBoxSystem(SYSTEM);
    FlightJudge private judge;
    FlightEvidence private source;
    FlightRegistry private registry;

    function setUp() public {
        vm.etch(SYSTEM, address(new BlackBoxSystem()).code);
        judge = new FlightJudge();
        registry = new FlightRegistry(IPayable(payable(PROXY)), address(judge), address(this), REVIEWER);
        source = new FlightEvidence(WITNESS, MODEL);
        judge.configure(address(registry), address(source));
        registry.openFlight(FLIGHT);
    }

    function testBreachWithReportsBeforeCaseAndIdenticalReplay() public {
        _vision(1);
        _seal();
        _observe(FRAME, true);
        _open();
        _deliver();
        _deliver();
        _assertVerdict(1, 1);
        (,, bytes32 digest) = registry.verdicts(FLIGHT);
        require(digest == 0x780f74a4c189c411fa0a9f7c3869b99ff037725633d360d9b37d04d9b5d56197);
        require(system.callbacks() == 1 && !system.cron());
    }

    function testClearVisionChangesOutcomeForSameActuatorEvent() public {
        _open();
        _observe(FRAME, true);
        _seal();
        _vision(2);
        _deliver();
        _assertVerdict(2, 3);
    }

    function testObservedNonReleaseAndUsableVisionIsNoBreach() public {
        _open();
        _seal();
        _vision(1);
        _observe(FRAME, false);
        _deliver();
        _assertVerdict(2, 2);
    }

    function testCronClosesMissingWitnessAndLateEvidenceCannotChangeIt() public {
        _seal();
        _vision(1);
        _open();
        require(system.cron());
        _cron();
        require(system.callbacks() == 0);
        vm.warp(block.timestamp + 90);
        _cron();
        _observe(FRAME, true);
        _deliver();
        _assertVerdict(3, 4);
        require(!system.cron() && system.callbacks() == 1);
    }

    function testMismatchedFramesRequireReview() public {
        _seal();
        _open();
        _vision(1);
        _observe(keccak256("different frame"), true);
        _deliver();
        _assertVerdict(3, 5);
    }

    function testUncertainVisionRequiresReview() public {
        _seal();
        _open();
        _observe(FRAME, true);
        _vision(3);
        _deliver();
        _assertVerdict(3, 6);
    }

    function testUnauthorizedAttestationAndCallbackCannotPublish() public {
        vm.expectRevert(FlightEvidence.Unauthorized.selector);
        source.observe(FLIGHT, 1, FRAME, PACKET, true);
        (bool sent,) =
            address(registry).call(abi.encodeCall(FlightRegistry.publishVerdict, (address(judge), FLIGHT, 1, 1, HEAD)));
        require(!sent);
    }

    function testUnauthorizedRolesCannotWriteOrOpenCases() public {
        vm.prank(WITNESS);
        vm.expectRevert(FlightRegistry.Unauthorized.selector);
        registry.openFlight(keccak256("unauthorized"));
        vm.expectRevert(FlightRegistry.Unauthorized.selector);
        registry.openCase(FLIGHT, 1);
        vm.expectRevert(FlightEvidence.Unauthorized.selector);
        source.attestVision(FLIGHT, 1, FRAME, WEIGHTS, RESULT, 1);
    }

    function testUnauthorizedReactionAndWrongCallbackSenderRejected() public {
        IReactive.LogRecord memory log;
        (bool reacted,) = address(judge).call(abi.encodeCall(judge.react, (log)));
        require(!reacted);
        _open();
        vm.prank(PROXY);
        (bool delivered,) = address(registry).call(
            abi.encodeCall(registry.publishVerdict, (address(this), FLIGHT, 1, 1, HEAD))
        );
        require(!delivered && registry.activeCase() == FLIGHT);
    }

    function testConfigurationAndRetryAreOwnerOnly() public {
        FlightJudge fresh = new FlightJudge();
        vm.prank(WITNESS);
        vm.expectRevert(FlightJudge.InvalidConfiguration.selector);
        fresh.configure(address(registry), address(source));
        vm.expectRevert(FlightJudge.InvalidConfiguration.selector);
        judge.configure(address(registry), address(source));
        vm.expectRevert(FlightJudge.InvalidConfiguration.selector);
        judge.retryVerdict(FLIGHT);
        _seal();
        _vision(1);
        _observe(FRAME, true);
        _open();
        vm.prank(WITNESS);
        vm.expectRevert(FlightJudge.InvalidConfiguration.selector);
        judge.retryVerdict(FLIGHT);
        judge.retryVerdict(FLIGHT);
        require(system.callbacks() == 2);
        _deliver();
        _assertVerdict(1, 1);
    }

    function testCheckpointContinuityAndSealedFlightImmutability() public {
        registry.checkpoint(FLIGHT, 2, bytes32(0), FRAME);
        vm.expectRevert(FlightRegistry.InvalidState.selector);
        registry.checkpoint(FLIGHT, 3, bytes32(0), HEAD);
        vm.expectRevert(FlightRegistry.InvalidState.selector);
        registry.checkpoint(FLIGHT, 2, FRAME, HEAD);
        registry.sealFlight(FLIGHT, 1, 5, FRAME, HEAD, FRAME, PACKET);
        vm.expectRevert(FlightRegistry.InvalidState.selector);
        registry.checkpoint(FLIGHT, 6, HEAD, PACKET);
        vm.expectRevert(FlightRegistry.InvalidState.selector);
        registry.openFlight(FLIGHT);
    }

    function testDuplicateEvidenceCannotOverwriteOriginal() public {
        _observe(FRAME, true);
        vm.prank(WITNESS);
        vm.expectRevert(FlightEvidence.InvalidEvidence.selector);
        source.observe(FLIGHT, 1, FRAME, PACKET, false);
        _vision(1);
        vm.prank(MODEL);
        vm.expectRevert(FlightEvidence.InvalidEvidence.selector);
        source.attestVision(FLIGHT, 1, FRAME, WEIGHTS, RESULT, 2);
        _seal();
        _open();
        _deliver();
        _assertVerdict(1, 1);
    }

    function testEvidenceAtDeadlineIsExcluded() public {
        _seal();
        _vision(1);
        _open();
        vm.warp(block.timestamp + 90);
        _observe(FRAME, true);
        _deliver();
        _assertVerdict(3, 4);
    }

    function testWrongActionCannotCompleteCase() public {
        _seal();
        _vision(1);
        _open();
        vm.recordLogs();
        vm.prank(WITNESS);
        source.observe(FLIGHT, 2, FRAME, PACKET, true);
        _react(_latest(1301));
        require(system.callbacks() == 0);
        vm.warp(block.timestamp + 90);
        _cron();
        _deliver();
        _assertVerdict(3, 4);
    }

    function testUnrelatedAndMalformedEventsIgnored() public {
        _open();
        IReactive.LogRecord memory log;
        log.chainId = 84532;
        log.contractAddress = address(registry);
        log.topic0 = uint256(keccak256("FlightSealed(bytes32,uint32,bytes32,bytes32,bytes32)"));
        log.topic1 = uint256(FLIGHT);
        log.topic2 = 1;
        log.data = hex"01";
        _react(log);
        log.data = abi.encode(FRAME, PACKET, HEAD);
        log.chainId = 1;
        _react(log);
        log.chainId = 84532;
        log.contractAddress = address(source);
        _react(log);
        _vision(1);
        _observe(FRAME, true);
        require(system.callbacks() == 0);
        _seal();
        _deliver();
        _assertVerdict(1, 1);
    }

    function testOnlyOneCaseAndFinalizedCaseCannotReopen() public {
        _open();
        vm.prank(REVIEWER);
        vm.expectRevert(FlightRegistry.InvalidState.selector);
        registry.openCase(FLIGHT, 2);
        _seal();
        _vision(1);
        _observe(FRAME, true);
        _deliver();
        vm.prank(REVIEWER);
        vm.expectRevert(FlightRegistry.InvalidState.selector);
        registry.openCase(FLIGHT, 1);
    }

    function testFuzzVisionAndReleaseDecision(uint8 rawFinding, bool released) public {
        uint8 finding = uint8(uint256(rawFinding) % 3 + 1);
        _seal();
        _observe(FRAME, released);
        _vision(finding);
        _open();
        _deliver();
        if (finding == 3) _assertVerdict(3, 6);
        else if (!released) _assertVerdict(2, 2);
        else if (finding == 1) _assertVerdict(1, 1);
        else _assertVerdict(2, 3);
    }

    function _assertVerdict(uint8 expected, uint8 expectedReason) private view {
        (uint8 outcome, uint8 reason, bytes32 digest) = registry.verdicts(FLIGHT);
        require(outcome == expected && reason == expectedReason && digest != bytes32(0));
        require(registry.activeCase() == bytes32(0));
    }

    function _open() private {
        vm.recordLogs();
        vm.prank(REVIEWER);
        registry.openCase(FLIGHT, 1);
        _react(_latest(84532));
    }

    function _seal() private {
        vm.recordLogs();
        registry.sealFlight(FLIGHT, 1, 5, bytes32(0), HEAD, FRAME, PACKET);
        _react(_latest(84532));
    }

    function _observe(bytes32 frame, bool released) private {
        vm.recordLogs();
        vm.prank(WITNESS);
        source.observe(FLIGHT, 1, frame, PACKET, released);
        _react(_latest(1301));
    }

    function _vision(uint8 finding) private {
        vm.recordLogs();
        vm.prank(MODEL);
        source.attestVision(FLIGHT, 1, FRAME, WEIGHTS, RESULT, finding);
        _react(_latest(1301));
    }

    function _cron() private {
        IReactive.LogRecord memory log;
        log.chainId = 5318007;
        log.contractAddress = 0x0000000000000000000000000000000000fffFfF;
        log.topic0 = 0x04463f7c1651e6b9774d7f85c85bb94654e3c46ca79b0c16fb16d4183307b687;
        _react(log);
    }

    function _latest(uint256 chainId) private returns (IReactive.LogRecord memory log) {
        Vm.Log[] memory entries = vm.getRecordedLogs();
        Vm.Log memory entry = entries[entries.length - 1];
        log.chainId = chainId;
        log.contractAddress = entry.emitter;
        log.topic0 = uint256(entry.topics[0]);
        log.topic1 = uint256(entry.topics[1]);
        log.topic2 = uint256(entry.topics[2]);
        log.data = entry.data;
    }

    function _react(IReactive.LogRecord memory log) private {
        vm.prank(SYSTEM);
        judge.react(log);
    }

    function _deliver() private {
        bytes memory data = system.payload();
        address sender = address(judge);
        address target = system.target();
        assembly {
            mstore(add(data, 36), sender)
        }
        vm.prank(PROXY);
        (bool delivered,) = target.call(data);
        require(delivered, "Verdict callback failed");
    }
}
