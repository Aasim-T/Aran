# AEGIS release-gate prototype

This guide documents the earlier release-gate contract prototype. The active `/drone` route runs the [black-box simulator and evidence verifier](../blackbox/README.md).

From the repository root, use `forge test --match-contract DroneLoopTest -vv` to exercise the earlier contracts and `node --test frontend/app/drone/mission.test.mjs` to exercise its local policy model.

## First testnet loop

Use separate funded operator, perception, and observer accounts on Base Sepolia. Use a deployer funded on Base Sepolia and Lasna. Check the active callback proxy against the [Reactive chain documentation](https://dev.reactive.network/origins-and-destinations).

1. Deploy `src/drone/DroneReactive.sol:DroneReactive` on Lasna.
2. Deploy `src/drone/DroneGate.sol:DroneGate` on Base Sepolia with the callback proxy, Lasna contract address, operator, perception account, and observer, in that order.
3. Fund both contracts and call `configureGate(address)` on Lasna with the Base contract address. Wait for the subscriptions. See the [Reactive funding and debt guide](https://dev.reactive.network/debugging).
4. The Base deployer calls `startMission(bytes32)`. The operator calls `requestDrop(bytes32,bytes32)` with the mission ID and SHA-256 digest of the PNG. Read the request ID from `DropRequested`.
5. The perception account calls `submitObservation(bytes32,uint64,bytes32,uint8,uint8)` with the mission ID, request ID, frame hash, outcome, and quality. Outcomes are `0` clear, `1` occupied, and `2` uncertain. Use outcome `0` and quality `92` for the positive smoke test.
6. Capture the Base observation receipt, Lasna `PolicyEvaluated` receipt, and Base callback receipt containing the matching `DecisionApplied` event. Check callback debt and record elapsed time. The operator may call `consumeAuthorization(bytes32,uint64)` once before expiry.

The observer's `reportDrop(bytes32,uint64,bool)` transaction attests whether the simulator had confirmed consumption at the time of release. The gate checks its own consumption record as well. If either check fails for the active generation, the gate holds immediately and Reactive requests suspension. Three consecutive accepted uncertain observations also trigger suspension. Requests without an accepted observation cannot add or reset strikes. An accepted observation holds the next request until its callback settles or the owner starts a new generation. A late authorization callback closes the expired request as denied.

The browser console and contracts currently run independently. Camera inference, on-chain receipt integration, signed evidence export, and live deployment remain open. The initial policy uses a 120-second request lifetime, a minimum quality of 40 out of 100, and a three-observation suspension threshold.

