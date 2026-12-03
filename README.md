# Aran

Aran is a flight recorder and testnet safety gate for simulated drone deliveries. A demo operator can try a delivery with a clear or occupied drop zone. A reviewer can check a published flight bundle against public testnet receipts to see whether the recorded release broke the drop-zone rule.

Aran was built for the Reactive Omni Buildathon. The [demo walkthrough](DEMO.md) includes a run order and saved testnet traces.

![Aran Mission Control with the simulated drone and route](docs/assets/mission-control.webp)

## Quick start

Use Node.js 22 or newer and npm. From the repository root:

```sh
cd frontend
npm ci
npm run dev
```

Open [Mission Control](http://127.0.0.1:3000/) in your browser. The server listens on localhost. The old `/drone` route redirects to `/`.

You can inspect the console and verify a saved bundle with this setup. To launch a new mission, set up the local vision worker and testnet signers as described below.

## Verify a published flight

1. Open **Verification**.
2. Choose the encrypted record (`flight.aran`), verdict proof (`proof.json`), and trusted deployment manifest (`blackbox-deployment.json`). Obtain the manifest independently of whoever supplied the flight bundle.
3. Enter the corresponding decryption key and click **Verify against testnets**.
4. Read the verdict and open its transaction links.

Use the [demo walkthrough](DEMO.md) to find the expected bundle layout. Bundles, keys, and deployment manifests are local files excluded from Git. To try this from a fresh clone, get a bundle from its custodian or create one with the [testnet runbook](src/blackbox/README.md#testnet-deployment).

The browser decrypts the packet locally. It checks the ciphertext digest, ordered signed records, frame, and checkpoints against the published evidence and reads the verdict from the configured testnets. A reported release with someone detected inside the zone can produce **Breach**. A clear zone or a confirmed withheld release can produce **No breach**. Missing, conflicting, or uncertain evidence can produce **Review**.

## Run a new simulated mission

A live mission uses Python 3.11 or 3.12, a Chromium browser with an Ethereum wallet on Base Sepolia, a trusted `frontend/release-deployment.json`, and funded Base Sepolia recorder and model signers configured for that deployment. See [live release authorization](src/blackbox/README.md#live-release-authorization) for the signer and manifest setup.

From `frontend`, stop the existing dev server and run these PowerShell commands:

```powershell
npm run setup:vision
$env:ARAN_ENABLE_RELEASE = '1'
npm run dev
```

The setup script creates `.venv`, installs the worker dependencies, and checks the downloaded EfficientDet-Lite0 model against its expected checksum.

1. In **Mission Control**, click **Connect wallet**.
2. Choose **Drop zone clear** or **Someone inside the drop zone**.
3. Click **Verify receipts & launch**. The server submits the request and vision attestation using its configured testnet signers.
4. In the clear scenario, a valid allowance lets the drone take off, place the parcel at Pad B, and return to Pad A. In the occupied scenario, a confirmed denial shows **Takeoff blocked by safety check**. The drone stays at Pad A with the parcel.
5. After an authorized run, open **Flight Recorder**. Use **Download flight record** to export the encrypted packet. **Test one-byte tampering** changes a copy to show that it no longer matches the original seal.

The camera uses [a clear test frame](frontend/public/blackbox/clear.png) and [an occupied test frame](frontend/public/blackbox/occupied.png). These are staged inputs to the vision model. The flight itself is a 3D simulation.

## Configuration

The browser verifier uses public RPC defaults. Add overrides to `frontend/.env.local` if a provider is unavailable or blocks browser requests. Restart development or rebuild after changing a `NEXT_PUBLIC_` value.

| Variable | Default or purpose |
| --- | --- |
| `NEXT_PUBLIC_BASE_RPC_URL` | `https://sepolia.base.org` |
| `NEXT_PUBLIC_UNICHAIN_RPC_URL` | `https://sepolia.unichain.org` |
| `NEXT_PUBLIC_LASNA_RPC_URL` | `https://lasna-rpc.rnk.dev` |
| `ARAN_PYTHON` | Server-side path to a Python executable. The worker normally uses `frontend/.venv`. |
| `ARAN_VISION_MODEL` | Server-side path to model weights. Defaults to `frontend/efficientdet_lite0.tflite`. |
| `ARAN_ENABLE_RELEASE` | Disabled by default. Set to `1` for same-origin requests on localhost. |
| `ARAN_RELEASE_DEPLOYMENT` | Optional server-side manifest path. Defaults to `release-deployment.json` in `frontend`. |

For the live service and CLI, use `BASE_RPC_URL`, `UNICHAIN_RPC_URL`, and `LASNA_RPC_URL` to override server or CLI RPC defaults where applicable. The [testnet runbook](src/blackbox/README.md) lists role settings and local keystore and password file paths. Keep signer files and credentials out of Git and out of `NEXT_PUBLIC_` variables.

## How it works

Aran has two separate testnet workflows:

- **Release authorization.** [ReleaseGate](src/blackbox/ReleaseGate.sol) records a request and frame-bound vision report on Base Sepolia. [ReleasePolicy](src/blackbox/ReleasePolicy.sol) evaluates the report on Reactive Lasna and sends an authenticated callback to Base. The simulator requires a current allowance before takeoff and checks again before release.
- **Incident verification.** [FlightRegistry](src/blackbox/FlightRegistry.sol) anchors a flight and opens a case on Base Sepolia. [FlightEvidence](src/blackbox/FlightEvidence.sol) accepts separately signed observer and vision reports on Unichain Sepolia. [FlightJudge](src/blackbox/FlightJudge.sol) matches the evidence on Reactive Lasna and sends the verdict back to Base. A cron subscription lets incomplete cases close after the evidence window.

An authorized mission in the browser creates a locally sealed flight record with links to its authorization receipts. The published incident bundle comes from the separate recorder, observer, model, and case workflow in the testnet runbook.

See the [frontend architecture](frontend/ARCHITECTURE.md) for UI implementation details.

<details>
<summary>View the release and incident sequence diagrams</summary>

### Preventive release authorization

```mermaid
sequenceDiagram
    actor Operator
    participant Console as "Mission Control (Grounded)"
    participant API as "Local Signer API + Vision"
    participant RG as "Base: ReleaseGate"
    participant RP as "Lasna: ReleasePolicy"

    Operator->>Console: Connect Base Sepolia wallet & select scene
    Console->>API: POST /api/blackbox/release (requestId, scene, frame)
    API->>RG: requestRelease(requestId, frame) [Recorder]
    API->>API: Run EfficientDet-Lite0 on staged PNG bytes
    alt Inference clear or occupied or uncertain
        API->>RG: attest(requestId, frame, model, result, finding) [Model]
        RG-->>RP: VisionAttested log triggers Reactive System react()
        RP->>RP: Verify expiry < block.timestamp, compute allowed = (finding == 2)
        RP-->>RG: Authenticated Callback -> resolveRelease(..., allowed)
        API-->>Console: Return 4 tx hashes + vision JSON + status
        alt status == allowed AND unexpired AND wallet unchanged
            Console->>Console: Launch 3D flight, drop parcel at Pad B, seal 7 records
        else denied or expired or unavailable
            Console->>Operator: Keep drone grounded at Pad A and show receipt links
        end
    else Vision worker unavailable or failed
        API-->>Console: Return unavailable + request link only
        Console->>Operator: Keep drone grounded at Pad A
    end
```

### Retrospective incident investigation

```mermaid
sequenceDiagram
    participant Rec as "Recorder Wallet"
    participant Rev as "Reviewer Wallet"
    participant Obs as "Observer & Model Wallets"
    participant FR as "Base: FlightRegistry"
    participant FE as "Unichain: FlightEvidence"
    participant FJ as "Lasna: FlightJudge (+ CRON10)"

    Rec->>FR: openFlight() -> checkpoint() -> sealFlight(frame, bundle, head)
    Obs->>FE: observe(released) & attestVision(finding)
    Rev->>FR: openCase(flightId, actionId)
    FR-->>FJ: FlightSealed + CaseOpened subscribe CRON10 (90s deadline)
    FE-->>FJ: Observation + Vision matched by (flightId, actionId)
    alt All inputs received with matching frame & bundle
        FJ->>FJ: Evaluate Rule v1 -> Breach / NoBreach / Review
    else Missing report at 90s CRON10 tick
        FJ->>FJ: Evaluate MissingEvidence -> Review (4)
    end
    FJ-->>FR: Authenticated Callback -> publishVerdict(outcome, reason, digest)
```

</details>

## Testnet deployment and demo evidence

| Contract | Network | Address |
| --- | --- | --- |
| FlightRegistry | Base Sepolia | [`0xf8742fC4aD9966Fe2f916C70dD4F34082E31aF5b`](https://sepolia.basescan.org/address/0xf8742fC4aD9966Fe2f916C70dD4F34082E31aF5b) |
| FlightEvidence | Unichain Sepolia | [`0xf8742fC4aD9966Fe2f916C70dD4F34082E31aF5b`](https://sepolia.uniscan.xyz/address/0xf8742fC4aD9966Fe2f916C70dD4F34082E31aF5b) |
| FlightJudge | Reactive Lasna | [`0xf8742fC4aD9966Fe2f916C70dD4F34082E31aF5b`](https://lasna.reactscan.net/address/0xf8742fC4aD9966Fe2f916C70dD4F34082E31aF5b) |
| ReleaseGate | Base Sepolia | [`0xe05533f06559B7dE85a70F3B4cf5dd907598e26F`](https://sepolia.basescan.org/address/0xe05533f06559B7dE85a70F3B4cf5dd907598e26F) |
| ReleasePolicy | Reactive Lasna | [`0x9fb650985AEDE8DC62c9C13083EF231d3EfA3C17`](https://lasna.reactscan.net/address/0x9fb650985AEDE8DC62c9C13083EF231d3EfA3C17) |

- **Clear zone, ALLOW.** [Base request](https://sepolia.basescan.org/tx/0xefb8b69f14c54818b8491ba395bdf90587460860109db079d5848cf0a1b40b94) → [Base vision attestation](https://sepolia.basescan.org/tx/0xfa9edcf6b12a9255488cdd34e9c5cc2218562be65ac84c70252dd319e75c300f) → [Lasna decision](https://lasna.reactscan.net/tx/0x98e6fbcd6b090985aaa21d8c5e9c1c092e76ce1b9a76c791d9189ffe779ea949) → [Base callback](https://sepolia.basescan.org/tx/0xac481bfb68d3857423903d18be8ab2f84576469738c71b94732d09c0378eca32).
- **Occupied zone, DENY.** [Base request](https://sepolia.basescan.org/tx/0x5a37e00ba19e968ccde8dfdc4a15dbdb928ef234d4c9a7ab8784dd48609ae50a) → [Base vision attestation](https://sepolia.basescan.org/tx/0x322ed93479697d4235e0f105440e8bfc9e82ef20ae34dcf18ec125d6089ca0f1) → [Lasna decision](https://lasna.reactscan.net/tx/0xe9c81358e084d91c2030e83a5ac30a4e598ca68f7d4f578d178a20299b37540c) → [Base callback](https://sepolia.basescan.org/tx/0x174afe353153e530135413f39fd17f59c175b93246da01634afd80bbe5bea839).
- **Published incident examples.** [Breach](https://sepolia.basescan.org/tx/0x23e6e7323a799f578125dfa2cab25606d93b462d8a8e8cabab918d937a516ac6), [No breach](https://sepolia.basescan.org/tx/0x42ea9a4b4af88a3635260ea1b92449ed1231c8258c3880b788ad55eef4f3af68), and [Review](https://sepolia.basescan.org/tx/0x85f1e2893e82825d0ea2ee5cd27208d85c5af2fb256310b820e08df83cb88692).

For a new contract deployment, see the [release gate setup](src/blackbox/README.md#live-release-authorization) and [incident deployment steps](src/blackbox/README.md#testnet-deployment). The scripts require compiled Foundry artifacts and funded testnet accounts.

## Demo screenshots

- [Occupied-zone safety hold](docs/assets/authorization-denied.webp)
- [Flight Recorder](docs/assets/flight-recorder.webp)
- [Published Verification](docs/assets/verification.webp)

## Development and testing

From `frontend`, after installing dependencies:

```sh
npm test
npm run build
npm start
```

The frontend suite covers packet verification, evidence rules, release gating, and deployment tooling. The built app listens at `http://127.0.0.1:3000/` by default.

Contract development requires Foundry. From the repository root, install the pinned Reactive Omni dependency if it is missing, then run the suite:

```sh
git clone https://github.com/Reactive-Network/reactive-lib-omni.git lib/reactive-lib-omni
git -C lib/reactive-lib-omni checkout 3ade0dcf1d27e67e5783ef807e73a1b9e0c0cce8
forge test -vv
```

See the [bot workflow](BOT_WORKFLOW.md) for deployment checks and continuous local testing.

## Limits

Aran is a testnet prototype for simulated flights and one drop-zone rule. Signatures and hashes establish who signed a report and whether the evidence matches the seal. The verdict still depends on what the observer and model report. Reviewing a flight requires access to the encrypted record and its key. Live authorization also depends on testnet RPCs, funded signers, and callback delivery.

## Credits

Aran was built by [Mohammed Aasim](https://github.com/Aasim-T) and [Mohamed Kaif](https://github.com/mohamed-kaif-1). See the [asset license](frontend/public/models/LICENSE-delivery-drone.txt) for the modified drone model.
