// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {Vm} from "./EmergencyLoop.t.sol";
import {DroneGate} from "../drone/DroneGate.sol";
import {DroneReactive} from "../drone/DroneReactive.sol";
import {IReactive} from "@reactive/src/interfaces/IReactive.sol";
import {ISystemContract} from "@reactive/src/interfaces/ISystemContract.sol";
import {IPayable} from "@reactive/src/interfaces/IPayable.sol";

contract DroneMockSystem {
    uint256 public count;
    address public target;
    bytes public payload;

    function subscribe(uint256 chain, address, uint256, uint256, uint256, uint256) external pure {
        require(chain == 84532);
    }

    function requestCallbackV_1_0(ISystemContract.CallbackConfiguration_V_1_0 calldata config) external {
        require(config.chainId == 84532);
        target = config.recipient;
        payload = config.payload;
        count++;
    }
}

contract DroneLoopTest {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address private constant SYSTEM = 0x8888888888888888888888888888888888888888;
    DroneMockSystem private constant system = DroneMockSystem(SYSTEM);
    address private constant PROXY = address(0x1001);
    address private constant PERCEPTION = address(0x1002);
    address private constant OBSERVER = address(0x1003);
    bytes32 private constant MISSION = keccak256("mission");
    bytes32 private constant FRAME = 0x9dff50df08c635815f4b19da10f756605a34a79a48d4ba48712782502975a70e;
    DroneGate private gate;
    DroneReactive private reactive;

    function setUp() public {
        vm.etch(SYSTEM, address(new DroneMockSystem()).code);
        reactive = new DroneReactive();
        gate = new DroneGate(IPayable(payable(PROXY)), address(reactive), address(this), PERCEPTION, OBSERVER);
        reactive.configureGate(address(gate));
        gate.startMission(MISSION);
    }

    function testClearObservationProducesSingleUseAuthorization() public {
        uint64 id = _observe(DroneGate.Observation.Clear, 92);
        _deliver();
        _deliver();
        gate.consumeAuthorization(MISSION, id);
        vm.expectRevert(DroneGate.InvalidState.selector);
        gate.consumeAuthorization(MISSION, id);

        IReactive.LogRecord memory report = _report(id, true);
        _react(report);
        require(system.count() == 1, "Authorized release must not suspend");
    }

    function testDeniedReleaseReportLocksImmediatelyThenSuspends() public {
        uint64 id = _observe(DroneGate.Observation.Occupied, 92);
        _deliver();
        vm.expectRevert(DroneGate.InvalidState.selector);
        gate.consumeAuthorization(MISSION, id);

        IReactive.LogRecord memory report = _report(id, false);
        (,, bool onHold, bool suspended) = gate.missions(MISSION);
        require(onHold && !suspended, "Unauthorized report must lock before callback");
        vm.expectRevert(DroneGate.InvalidState.selector);
        gate.requestDrop(MISSION, FRAME);
        _react(report);
        _react(report);
        require(system.count() == 2, "Duplicate reports must not request a callback");
        _deliver();
        (,,, suspended) = gate.missions(MISSION);
        require(suspended);
    }

    function testThreeDistinctPoorObservationsSuspend() public {
        uint64 last;
        for (uint64 i = 1; i <= 3; i++) {
            last = _observe(DroneGate.Observation.Uncertain, 25);
            _deliver();
            if (i == 1) {
                gate.requestDrop(MISSION, FRAME);
                vm.warp(block.timestamp + 120);
            }
        }
        (,,, bool suspended) = gate.missions(MISSION);
        require(suspended);
        (,,, DroneGate.Status status,,) = gate.requests(MISSION, last);
        require(status == DroneGate.Status.Denied, "Suspension must deny the pending request");
        (,, uint8 streak,) = reactive.risks(MISSION);
        require(streak == 3);
    }

    function testDuplicatesCannotAddStrikes() public {
        uint64 id = gate.requestDrop(MISSION, FRAME);
        IReactive.LogRecord memory log = _submit(id, DroneGate.Observation.Uncertain, 25);
        _react(log);
        _react(log);
        require(system.count() == 1);
        (,, uint8 streak,) = reactive.risks(MISSION);
        require(streak == 1);
    }

    function testStaleAndExpiredCallbacksCannotAuthorize() public {
        uint64 expired = _observe(DroneGate.Observation.Clear, 92);
        vm.warp(block.timestamp + 120);
        vm.expectRevert(DroneGate.InvalidState.selector);
        gate.requestDrop(MISSION, FRAME);
        _deliver();
        vm.expectRevert(DroneGate.InvalidState.selector);
        gate.consumeAuthorization(MISSION, expired);

        uint64 stale = _observe(DroneGate.Observation.Clear, 92);
        gate.startMission(MISSION);
        _deliver();
        vm.expectRevert(DroneGate.InvalidState.selector);
        gate.consumeAuthorization(MISSION, stale);
    }

    function testLateReportOfUnauthorizedReleaseCannotBeMaskedByConsumption() public {
        uint64 id = _observe(DroneGate.Observation.Clear, 92);
        _deliver();
        gate.consumeAuthorization(MISSION, id);

        _react(_report(id, false));
        _deliver();
        (,,, bool suspended) = gate.missions(MISSION);
        require(suspended);
    }

    function testUntrustedReportsAndCallbacksCannotAuthorize() public {
        uint64 id = gate.requestDrop(MISSION, FRAME);
        vm.expectRevert(DroneGate.Unauthorized.selector);
        gate.submitObservation(MISSION, id, FRAME, DroneGate.Observation.Clear, 92);
        vm.prank(PERCEPTION);
        vm.expectRevert(DroneGate.InvalidState.selector);
        gate.submitObservation(MISSION, id, bytes32(0), DroneGate.Observation.Clear, 92);
        (bool accepted,) =
            address(gate).call(abi.encodeCall(DroneGate.applyDecision, (address(reactive), MISSION, 1, id, true)));
        require(!accepted);
    }

    function _observe(DroneGate.Observation outcome, uint8 quality) private returns (uint64 id) {
        id = gate.requestDrop(MISSION, FRAME);
        _react(_submit(id, outcome, quality));
    }

    function _submit(uint64 id, DroneGate.Observation outcome, uint8 quality)
        private
        returns (IReactive.LogRecord memory)
    {
        vm.recordLogs();
        vm.prank(PERCEPTION);
        gate.submitObservation(MISSION, id, FRAME, outcome, quality);
        return _lastLog();
    }

    function _report(uint64 id, bool authorizedAtRelease) private returns (IReactive.LogRecord memory) {
        vm.recordLogs();
        vm.prank(OBSERVER);
        gate.reportDrop(MISSION, id, authorizedAtRelease);
        return _lastLog();
    }

    function _lastLog() private returns (IReactive.LogRecord memory log) {
        Vm.Log[] memory entries = vm.getRecordedLogs();
        Vm.Log memory entry = entries[entries.length - 1];
        log.chainId = 84532;
        log.contractAddress = entry.emitter;
        log.topic0 = uint256(entry.topics[0]);
        log.topic1 = uint256(entry.topics[1]);
        log.topic2 = uint256(entry.topics[2]);
        log.topic3 = uint256(entry.topics[3]);
        log.data = entry.data;
    }

    function _react(IReactive.LogRecord memory log) private {
        vm.prank(SYSTEM);
        reactive.react(log);
    }

    function _deliver() private {
        bytes memory data = system.payload();
        address sender = address(reactive);
        assembly {
            mstore(add(data, 36), sender)
        }
        address target = system.target();
        vm.prank(PROXY);
        (bool delivered,) = target.call(data);
        require(delivered, "Callback failed");
    }
}
