# Aran · Drone black box

**A verifiable flight recorder for autonomous drone deliveries.**

Aran reconstructs a simulated delivery from signed flight records, a camera frame, and an observer report. It checks one rule: was a package released while a person was detected in the drop zone?

*Reactive Omni Buildathon · Simulated delivery · Cross-chain evidence*

When a drone delivery goes wrong, the operator may hold the only copy of the flight log. Aran lets a reviewer compare a signed flight record, a camera frame, and separately submitted reports. Its prototype asks one concrete question: **Was the parcel released while a person was detected in the drop zone?**

[Run the demo](#run-the-demo) · [See how Reactive fits](#how-reactive-fits) · [Follow the testnet runbook](src/blackbox/README.md)

## What to try first

1. **Fly a delivery.** Choose a scenario, watch the simulated drone deliver a parcel and return, then inspect its timeline and camera evidence.
2. **Compare the rule outcomes.** In the testnet workflow, with matching evidence, a release while a person is detected produces a breach. A clear frame with no person detected produces no breach. Missing, mismatched, or uncertain evidence goes to review.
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

**Demo status.** The recorder and evidence checks can run locally. Live testnet verification requires a funded deployment and a successful callback. Follow the [testnet runbook](src/blackbox/README.md) to generate and verify those receipts.

## Run the demo

From the repository root, with Node.js 22+ and Python 3.11 or 3.12 installed:

```sh
cd frontend
npm ci
npm run setup:vision
npm run dev
```

Open [the local recorder](http://127.0.0.1:3000/). See the [local setup guide](src/blackbox/README.md#local-demo) for the vision worker.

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
