// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {BlackBoxSystem, Vm} from "./BlackBox.t.sol";
import {ReleaseGate} from "../blackbox/ReleaseGate.sol";
import {ReleasePolicy} from "../blackbox/ReleasePolicy.sol";
import {IReactive} from "@reactive/src/interfaces/IReactive.sol";
import {IPayable} from "@reactive/src/interfaces/IPayable.sol";

contract ReleaseAuthorizationTest {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address private constant SYSTEM = 0x8888888888888888888888888888888888888888;
    address private constant PROXY = address(0x901);
    address private constant MODEL = address(0x904);
    bytes32 private constant ID = bytes32(uint256(1));
    bytes32 private constant FRAME = bytes32(uint256(2));
    bytes32 private constant RESULT = bytes32(uint256(3));
    bytes32 private constant WEIGHTS = bytes32(uint256(4));
    ReleaseGate private gate;
    ReleasePolicy private policy;

    function setUp() public {
        vm.warp(1000);
        vm.etch(SYSTEM, address(new BlackBoxSystem()).code);
        policy = new ReleasePolicy();
        gate = new ReleaseGate(IPayable(payable(PROXY)), address(policy), address(this), MODEL);
        policy.configure(address(gate));
        gate.requestRelease(ID, FRAME);
    }

    function testClearFrameAllowsReleaseOnlyAfterCallback() public {
        _react(_attest(2));
        require(gate.status(ID) == ReleaseGate.Status.Pending);
        _deliver();
        require(gate.status(ID) == ReleaseGate.Status.Allowed);
        vm.warp(1090);
        require(gate.status(ID) == ReleaseGate.Status.Expired);
    }

    function testOccupiedAndUncertainFramesAreDenied() public {
        _react(_attest(1));
        _deliver();
        require(gate.status(ID) == ReleaseGate.Status.Denied);
        bytes32 other = bytes32(uint256(5));
        gate.requestRelease(other, FRAME);
        IReactive.LogRecord memory log = _attestFor(other, 3);
        _react(log);
        _deliver();
        require(gate.status(other) == ReleaseGate.Status.Denied);
    }

    function testMissingOrLateCallbackCannotAuthorize() public {
        _react(_attest(2));
        vm.warp(1090);
        _deliver();
        require(gate.status(ID) == ReleaseGate.Status.Expired);
    }

    function testUnauthorizedDuplicateAndWrongFrameAttestationsFail() public {
        vm.expectRevert(ReleaseGate.Unauthorized.selector);
        gate.attest(ID, FRAME, WEIGHTS, RESULT, 2);
        vm.prank(MODEL);
        vm.expectRevert(ReleaseGate.InvalidRequest.selector);
        gate.attest(ID, RESULT, WEIGHTS, RESULT, 2);
        _attest(2);
        vm.prank(MODEL);
        vm.expectRevert(ReleaseGate.InvalidRequest.selector);
        gate.attest(ID, FRAME, WEIGHTS, RESULT, 1);
        vm.expectRevert(ReleaseGate.InvalidRequest.selector);
        gate.requestRelease(ID, RESULT);
    }

    function testForgedSourceAndReplayDoNotQueueCallbacks() public {
        IReactive.LogRecord memory log = _attest(2);
        log.contractAddress = address(this);
        _react(log);
        require(BlackBoxSystem(SYSTEM).callbacks() == 0);
        log.contractAddress = address(gate);
        _react(log);
        _react(log);
        require(BlackBoxSystem(SYSTEM).callbacks() == 1);
        _deliver();
        _deliver();
        require(gate.status(ID) == ReleaseGate.Status.Allowed);
    }

    function testDirectCallbackCannotAuthorize() public {
        _attest(2);
        (bool success,) = address(gate).call(
            abi.encodeCall(ReleaseGate.resolveRelease, (address(policy), ID, FRAME, RESULT, true))
        );
        require(!success && gate.status(ID) == ReleaseGate.Status.Pending);
    }

    function _attest(uint8 finding) private returns (IReactive.LogRecord memory) {
        return _attestFor(ID, finding);
    }

    function _attestFor(bytes32 id, uint8 finding) private returns (IReactive.LogRecord memory log) {
        vm.recordLogs();
        vm.prank(MODEL);
        gate.attest(id, FRAME, WEIGHTS, RESULT, finding);
        Vm.Log[] memory entries = vm.getRecordedLogs();
        log.chainId = 84532;
        log.contractAddress = address(gate);
        log.topic0 = uint256(entries[0].topics[0]);
        log.topic1 = uint256(entries[0].topics[1]);
        log.data = entries[0].data;
    }

    function _react(IReactive.LogRecord memory log) private {
        vm.prank(SYSTEM);
        policy.react(log);
    }

    function _deliver() private {
        bytes memory payload = BlackBoxSystem(SYSTEM).payload();
        address sender = address(policy);
        assembly {
            mstore(add(payload, 36), sender)
        }
        vm.prank(PROXY);
        (bool success,) = address(gate).call(payload);
        require(success);
    }
}
