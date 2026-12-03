# Aran · Drone black box

**A verifiable flight recorder for autonomous drone deliveries.**

Aran asks Reactive Lasna to authorize a simulated parcel release before the drone drops it. A separate black box reconstructs a delivery from signed flight records, a camera frame, and an observer report.

*Reactive Omni Buildathon · Simulated delivery · Cross-chain evidence*

When a drone delivery goes wrong, the operator may hold the only copy of the flight log. Aran lets a reviewer compare a signed flight record, a camera frame, and separately submitted reports. Its prototype asks one concrete question: **Was the parcel released while a person was detected in the drop zone?**

[Run the demo](#run-the-demo) · [Judge walkthrough](DEMO.md) · [See how Reactive fits](#how-reactive-fits) · [Follow the testnet runbook](src/blackbox/README.md)

## What to try first

1. **Fly a gated delivery.** Connect a browser wallet on Base Sepolia and choose a drop-zone scenario. The simulator stays grounded until it has confirmed authorization receipts and a valid allowance. It places the parcel only if the allowance remains valid. Start with the [release setup](src/blackbox/README.md#live-release-authorization).
2. **Compare the black-box verdicts.** In the testnet workflow, with matching evidence, a release while a person is detected produces a breach. A clear frame with no person detected produces no breach. Missing, mismatched, or uncertain evidence goes to review.
3. **Check the seal.** Export the encrypted record. Click **Test one-byte tampering** to see the recorder reject an altered copy.

<table>
<tr>
<td align="center"><img src="frontend/public/blackbox/clear.png" width="280" alt="Clear drop-zone camera fixture"><br><b>Clear drop zone</b></td>
<td align="center"><img src="frontend/public/blackbox/occupied.png" width="280" alt="Occupied drop-zone camera fixture"><br><b>Occupied drop zone</b></td>
</tr>
</table>

*Camera test fixtures used by the evidence workflow. Flight and camera data are simulated.*

## How Reactive fits

```mermaid
flowchart LR
    R["Base Sepolia<br/>Flight seal and case request"] --> J["Reactive Lasna<br/>Evidence matching and verdict"]
    U["Unichain Sepolia<br/>Observer and vision reports"] --> J
    J -->|Authenticated callback| V["Base Sepolia<br/>Published verdict"]
    R -.-> B["Browser verifier"]
    V -.-> B
    U -.-> B
```

| Network | What it contributes | Code |
| --- | --- | --- |
| Base Sepolia | Anchors flight checkpoints, opens cases, and records the final verdict | [FlightRegistry](src/blackbox/FlightRegistry.sol) |
| Unichain Sepolia | Receives observer and vision reports from separate authorized accounts | [FlightEvidence](src/blackbox/FlightEvidence.sol) |
| Reactive Lasna | Listens to both chains, matches evidence by flight and action, and requests the Base callback. A cron subscription closes incomplete cases after the evidence window. | [FlightJudge](src/blackbox/FlightJudge.sol) |

The browser verifier takes the encrypted packet, decryption key, verdict proof, and trusted deployment manifest. It checks the flight records against the published receipts. Signatures establish who submitted a report. The rule still depends on the accuracy of the observer and model reports.

The release gate uses a separate Base → Lasna → Base path. [ReleaseGate](src/blackbox/ReleaseGate.sol) accepts a frame-bound report from the configured model wallet. [ReleasePolicy](src/blackbox/ReleasePolicy.sol) evaluates that event on Lasna and sends the authenticated decision to Base. The recorder and verifier can still use the original black-box deployment.

| Live testnet scenario | Result | Proof |
| --- | --- | --- |
| Clear drop zone | ALLOW | [Lasna decision](https://lasna.reactscan.net/tx/0x98e6fbcd6b090985aaa21d8c5e9c1c092e76ce1b9a76c791d9189ffe779ea949) · [Base callback](https://sepolia.basescan.org/tx/0xac481bfb68d3857423903d18be8ab2f84576469738c71b94732d09c0378eca32) |
| Occupied drop zone | DENY | [Lasna decision](https://lasna.reactscan.net/tx/0xe9c81358e084d91c2030e83a5ac30a4e598ca68f7d4f578d178a20299b37540c) · [Base callback](https://sepolia.basescan.org/tx/0x174afe353153e530135413f39fd17f59c175b93246da01634afd80bbe5bea839) |
| Black box: occupied zone and reported release | Breach | [Base verdict](https://sepolia.basescan.org/tx/0x23e6e7323a799f578125dfa2cab25606d93b462d8a8e8cabab918d937a516ac6) |
| Black box: clear zone and reported release | No breach | [Base verdict](https://sepolia.basescan.org/tx/0x42ea9a4b4af88a3635260ea1b92449ed1231c8258c3880b788ad55eef4f3af68) |
| Black box: observer report missing | Review | [Base verdict](https://sepolia.basescan.org/tx/0x85f1e2893e82825d0ea2ee5cd27208d85c5af2fb256310b820e08df83cb88692) |

## Run the demo

From the repository root, with Node.js 22+ and Python 3.11 or 3.12 installed:

```sh
cd frontend
npm ci
npm run setup:vision
npm run dev
```

Open [the local console](http://127.0.0.1:3000/drone). To run a new flight, enable the [local release signer service](src/blackbox/README.md#live-release-authorization). Use the **Verification** workspace to inspect a published incident bundle without submitting a new mission. The [judge walkthrough](DEMO.md) lists the saved testnet traces.

From the repository root, run the contract and evidence checks:

```sh
git clone https://github.com/Reactive-Network/reactive-lib-omni.git lib/reactive-lib-omni
git -C lib/reactive-lib-omni checkout 3ade0dcf1d27e67e5783ef807e73a1b9e0c0cce8
forge test -vv
cd frontend
npm ci
node --test lib/blackbox/evidence.test.mjs
```

If the pinned Reactive library is already present, start at `forge test -vv`.
