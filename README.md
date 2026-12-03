<p align="center">
  <img src="docs/assets/aran-hero.svg" alt="ARAN — Authorize before release. Verify after flight." width="100%" />
</p>

<h1 align="center">ARAN</h1>

<p align="center">
  <strong>Authorize before release. Verify after flight.</strong>
</p>

<p align="center">
  A cross-chain safety authorization gate and verifiable flight recorder for simulated autonomous drone deliveries, powered by computer vision and Reactive Network.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Reactive_Omni_Buildathon-Reactive_meets_AI-9DBBFF?style=flat-square&labelColor=090B0F" alt="Reactive Omni Buildathon — Track: Reactive meets AI" />
  <img src="https://img.shields.io/badge/Solidity-0.8.29-6FD6AE?style=flat-square&labelColor=090B0F" alt="Solidity 0.8.29" />
  <img src="https://img.shields.io/badge/Next.js-16.4.6-F1F3F7?style=flat-square&labelColor=090B0F" alt="Next.js 16.4.6" />
  <img src="https://img.shields.io/badge/Testnets-Base_%C2%B7_Unichain_%C2%B7_Lasna-E8BC76?style=flat-square&labelColor=090B0F" alt="Base Sepolia, Unichain Sepolia, and Reactive Lasna" />
</p>

<p align="center">
  <a href="#evaluate-aran-in-3-minutes">Evaluate in 3 Minutes</a> ·
  <a href="#system-architecture">Architecture</a> ·
  <a href="#live-testnet-deployment-evidence">Live Deployments</a> ·
  <a href="#live-transaction-showcase">Testnet Proof</a> ·
  <a href="#installation-and-quick-start">Quick Start</a> ·
  <a href="DEMO.md">Judge Walkthrough</a>
</p>

---

## Executive Overview

**Aran** is a live-testnet prototype built for the **Reactive Omni Buildathon** (*Reactive meets AI* track). It operates a simulated autonomous parcel-delivery digital twin paired with staged approach camera frames across **Base Sepolia**, **Unichain Sepolia**, and **Reactive Lasna**—with **no physical aircraft hardware connected**.

Aran solves two coupled problems in automated delivery operations:

1. **Before parcel drop (Preventive Safety)**: Computer vision (`EfficientDet-Lite0 int8`) inspects a staged drop-zone frame, hashes the raw PNG and detection payload, and attests the finding on Base Sepolia. A **Reactive Contract** on Reactive Lasna evaluates that attestation autonomously and dispatches an authenticated callback to either allow or block parcel release inside a strict 90-second window.
2. **After an incident (Retrospective Accountability)**: A separate cross-chain black box seals ECDSA-signed, hash-linked flight telemetry encrypted with `AES-256-GCM` on Base Sepolia while independent observer and model wallets publish attestations on Unichain Sepolia. Reactive Lasna correlates the cross-chain logs, closes incomplete cases via a **90-second Cron subscription**, and publishes an immutable verdict (`Breach`, `No Breach`, or `Human Review Required`) back to Base Sepolia.

> All five smart contracts are deployed on live testnets (`Base Sepolia`, `Unichain Sepolia`, `Reactive Lasna`), and both the gated `ALLOW` / `DENY` authorizations and multi-chain black-box verdicts (`Breach`, `No Breach`, and Cron `Review`) have executed end-to-end with verified callback receipts.

---

## Problem Statement

Autonomous delivery pilots introduce safety and evidentiary gaps that single-party logs cannot resolve cleanly:

### Preventive Safety
- **Unauthorized release over occupied drop zones**: A delivery drone must determine whether a person is inside the marked landing perimeter before actuation, and refuse takeoff or drop if authorization is denied, expired, or unavailable.
- **Unbound off-chain checks**: An off-chain server approving a drop without cryptographic binding to the exact camera frame hash and expiring policy state leaves no verifiable authorization trail.

### Retrospective Accountability
- **Fragmented evidence**: Telemetry logs, camera frames, and human spotter reports often reside on separate systems operated by interested parties.
- **Operator-controlled history**: When an incident occurs, the flight operator typically holds the only mutable copy of the log chain.
- **Missing or disputed observations**: Independent witnesses or vision workers may disagree—or fail to report within an audit window—requiring deterministic escalation to human review rather than silent omission.
- **Tamper sensitivity**: Any investigator inspecting an exported record offline needs mathematical proof that neither a single byte of ciphertext nor a single record link was modified after sealing.

---

## The Aran Solution

Aran separates real-time release authorization from post-flight cross-chain dispute adjudication into two purpose-built smart-contract workflows.

### Workflow A — Preventive Release Authorization

**Pathway:** `Base Sepolia → Reactive Lasna → Base Sepolia` · **Source:** [DroneConsole.jsx](frontend/app/drone/DroneConsole.jsx), [release-server.mjs](frontend/lib/blackbox/release-server.mjs), [ReleaseGate.sol](src/blackbox/ReleaseGate.sol), and [ReleasePolicy.sol](src/blackbox/ReleasePolicy.sol):

1. **Wallet-connected operator session**: The operator connects a Base Sepolia wallet (`chainId 0x14a34`) in **Mission Control** and selects either **Drop zone clear** (`01`) or **Someone inside the drop zone** (`02`).
2. **Release request on Base Sepolia**: While the simulator remains **grounded at Pad A**, the configured recorder signer calls `ReleaseGate.requestRelease(requestId, frame)` binding a fresh `requestId`, the staged `512×512` PNG SHA-256 hash (`frame`), and a 90-second expiration (`WINDOW = 90`).
3. **Frame-bound computer vision attestation**: `scripts/infer.py` runs pinned `EfficientDet-Lite0 int8` directly on the staged PNG bytes, hashes the JSON result, and the model signer submits `ReleaseGate.attest(requestId, frame, model, result, finding)` emitting `VisionAttested`.
4. **Reactive event subscription**: `ReleasePolicy` on Reactive Lasna subscribes via `SYSTEM.subscribe(84532, gate, VISION, ...)` to `VisionAttested` logs from the exact Base Sepolia `ReleaseGate` contract.
5. **Deterministic policy evaluation**: `ReleasePolicy.react(LogRecord)` verifies non-replay (`processed[requestId]`), valid finding (`1..3`), and unexpired timestamp (`block.timestamp < expiry`), sets `allowed = (finding == 2)`, and emits `ReleaseEvaluated`.
6. **Authenticated callback to `ReleaseGate`**: `ReleasePolicy` invokes `SYSTEM.requestCallbackV_1_0` back to Base Sepolia calling `ReleaseGate.resolveRelease(...)`, guarded by `onlyServiceProvider` and `onlyCallbackSender(policy)`.
7. **Valid allowance or denial**: `ReleaseGate` records `Status.Allowed` (`2`) or `Status.Denied` (`3`) and emits `ReleaseResolved`. Any denied, expired (`Status.Expired` / `status >= expiresAt`), or unavailable response causes `verifyLaunchProof()` / `releaseDisposition()` to throw or refuse release.
8. **Grounded fail-closed behavior & local sealing**: Only on confirmed, unexpired `allowed` status—after re-checking Base Sepolia wallet continuity—does the drone launch, release `Cargo_Parcel` at Pad B midpoint (`t >= 0.5`), return to Pad A, and locally seal **7 hash-linked ECDSA records** (`aran-release-v2`) inside an encrypted `flight.aran` packet.

### Workflow B — Retrospective Incident Investigation

**Pathway:** `Base Sepolia + Unichain Sepolia → Reactive Lasna → Base Sepolia` · **Source:** [blackbox.mjs](frontend/scripts/blackbox.mjs), [FlightRegistry.sol](src/blackbox/FlightRegistry.sol), [FlightEvidence.sol](src/blackbox/FlightEvidence.sol), [FlightJudge.sol](src/blackbox/FlightJudge.sol), and [chain.mjs](frontend/lib/blackbox/chain.mjs):

1. **Signed flight records (`aran-flight-v1`)**: The recorder script creates an ordered 5-record ECDSA hash chain (`Flight started`, `Drop intended`, `Camera captured`, `Actuator observed`, `Flight closed`).
2. **Encrypted evidence packet**: Records and camera PNG are encrypted into `flight.aran` (`AES-256-GCM`) with a 256-bit key saved separately (`key.txt`).
3. **Base Sepolia registry commitments**: The recorder calls `openFlight()`, `checkpoint()`, and `sealFlight()`, anchoring `actionId = 1`, `frame`, `bundle` (packet SHA-256), and chain `head` on `FlightRegistry`; a distinct reviewer opens a case via `openCase()`.
4. **Unichain Sepolia independent reports**: Separate authorized `observer` (`observe()`) and `modelSigner` (`attestVision()`) wallets commit release and vision findings on `FlightEvidence`.
5. **Cross-chain Reactive correlation**: `FlightJudge` on Reactive Lasna listens to Base (`CaseOpened`, `FlightSealed`) and Unichain (`Observation`, `Vision`) events and correlates inputs by `keccak256(abi.encode(flightId, action))`. Opening a case dynamically subscribes `FlightJudge` to Lasna `CRON10`.
6. **Deterministic verdict evaluation**: Once all three inputs arrive—or when the **90-second `CASE_WINDOW`** expires on a Cron tick—`FlightJudge._evaluate()` determines one of three outcomes:
   - **`Breach` (`Outcome = 1`)**: Matching digests, parcel release observed (`released = true`), and `finding = 1` (*Person during release*).
   - **`No Breach` (`Outcome = 2`)**: Matching digests with either `released = false` (*No release observed*) or `finding = 2` (*No person detected*).
   - **`Human Review Required` (`Outcome = 3`)**: Missing evidence at 90s Cron deadline, mismatched frame/bundle hashes between actors, or uncertain vision (`finding = 3`).
7. **Authenticated verdict callback**: `FlightJudge` unsubscribes from Cron and calls `FlightRegistry.publishVerdict()` via Base's Reactive Callback Proxy, recording outcome, reason, and `evidenceDigest` (`RULE_VERSION = 1`).
8. **Independent browser verification**: In **Verification**, any reviewer supplies `flight.aran` (or `.aegis`/`.rotorwitness`), `proof.json`, trusted `deployment.json`, and the 256-bit key; `verifyPublishedFlight()` verifies every on-chain receipt, digest parity, decryption, and signature chain client-side.

> [!NOTE]
> The historical black-box verdict transactions linked in this documentation (`Breach`, `No Breach`, `Review`) were produced through `frontend/scripts/blackbox.mjs` against `FlightRegistry`, `FlightEvidence`, and `FlightJudge`. Mission Control (`/`) executes the live `ReleaseGate` + `ReleasePolicy` authorization path and exports locally sealed `aran-release-v2` packets.

---

## Product Showcase

Aran's interface is built as a three-workspace **Obsidian Aerospace** console (`Next.js 16`, self-hosted `Bricolage Grotesque`, `B612`, and `B612 Mono` typography, zero runtime CDN fonts).

### 1. Mission Control (`Monolith`)

Three.js Blacksite Studio digital twin featuring a modified CC BY 4.0 hexacopter (`delivery-drone.glb` with toggleable `Cargo_Parcel`), four manual camera perspectives (`Overview`, `Tracking`, `Top-down`, `Delivery`), Focus Mode, Base Sepolia wallet connection, and grounded preflight authorization checks.

<p align="center">
  <img src="docs/assets/mission-control.webp" alt="Aran Mission Control workspace showing 3D hexacopter drone on Pad A and Flight Manifest" width="100%" />
</p>

<details>
<summary>View grounded DENY state &amp; staged camera fixtures (<code>authorization-denied.webp</code>, <code>clear.png</code>, <code>occupied.png</code>)</summary>

When `EfficientDet-Lite0` detects a person inside Pad B (`score: 0.6562`), `ReleasePolicy` returns `DENY` via Reactive callback, `DroneConsole` halts takeoff (`Aircraft: Grounded at Pad A`, `Parcel: Held aboard`), and renders all four explorer proof links:

<p align="center">
  <img src="docs/assets/authorization-denied.webp" alt="Mission Control preflight denial state holding drone grounded on Pad A with verified testnet receipt links" width="100%" />
</p>

| Clear Drop Zone Fixture (`finding = 2`) | Occupied Drop Zone Fixture (`finding = 1`) |
| :---: | :---: |
| <img src="frontend/public/blackbox/clear.png" width="240" alt="Staged clear 512x512 drop-zone camera frame" /> | <img src="frontend/public/blackbox/occupied.png" width="240" alt="Staged occupied 512x512 drop-zone camera frame" /> |

*Captures taken from `npm run start` (`1440×900`): `mission-control.webp` and `verification.webp` show un-modified default views; `authorization-denied.webp` and `flight-recorder.webp` were captured cleanly inside a local read-only Playwright harness using verified `infer.py` model output and Dec 2 Base/Lasna receipt hashes with zero live transactions sent and decryption keys concealed.*

</details>

### 2. Flight Recorder (`TRACE`)

Chronological black-box inspector pairing a multi-lane signed-event **Chronograph** (with derived simulator phase and Pad B release tracks), synchronized **Black Box Ledger**, full JSON/hash **Event Inspector**, and **Cryptographic Custody Vault** with encrypted `.aran` export, concealed decryption key drawer, and one-byte tamper rejection (`Test integrity`).

<p align="center">
  <img src="docs/assets/flight-recorder.webp" alt="TRACE Flight Recorder displaying 7-event Chronograph, Black Box Ledger, and Camera captured inspector" width="100%" />
</p>

### 3. Published Verification (`Verification`)

Cross-chain audit desk combining an interactive **Reactive Coordination** topology (`Base Sepolia 84532`, `Unichain Sepolia 1301`, `Reactive Lasna 5318007`) with a 4-input client-side evidence intake ledger (`packet`, `proof.json`, `deployment.json`, browser-local `AES-256-GCM` hex key). Proof integrity and safety-rule verdict outcomes are always displayed independently.

<p align="center">
  <img src="docs/assets/verification.webp" alt="Published Verification workspace showing interactive cross-chain topology and 4-input evidence intake" width="100%" />
</p>

---

## Why Reactive Network?

Reactive Network is the execution and cross-chain coordination backbone of Aran—not an external indexer or polling bridge:

| Capability | Aran Implementation on Reactive Lasna (`5318007`) | Centralized Off-Chain Alternative vs Aran |
| --- | --- | --- |
| **Event-Driven Subscriptions** | `FlightJudge.configure()` subscribes to 4 events across Base (`CaseOpened`, `FlightSealed`) and Unichain (`Observation`, `Vision`). `ReleasePolicy.configure()` subscribes to Base `VisionAttested`. | Requires multi-chain RPC polling workers, block reorg trackers, and database cursors maintained by the operator. |
| **Autonomous Reaction Execution** | When an origin log matches, Reactive Network invokes `react(LogRecord)` restricted via `onlySystem` (`0x8888...8888`) directly on Lasna VM. | Relies on a private Web2 webhook/worker that can be paused or selectively censored without an on-chain execution trace. |
| **Cross-Chain Correlation** | `FlightJudge` merges `FlightRegistry` (Base) commitments and `FlightEvidence` (Unichain) attestations keyed by `keccak256(abi.encode(flightId, action))` into deterministic `evidenceDigest` hashes. | Requires an off-chain backend database joining multi-chain events before calling a destination contract as a privileged EOA. |
| **Native Timeout Enforcement (`CRON10`)** | When `CaseOpened` runs on `FlightJudge`, it calls `_subscription(LASNA, CRON_EMITTER, CRON10, true)` (`0x0000...fffFfF`). After 90s (`CASE_WINDOW`), Lasna Cron triggers `react()` to evaluate `Review / MissingEvidence` and automatically unsubscribes. | Requires a hosted scheduler (e.g., cron job / Redis queue) that breaks escalation if the operator server goes offline. |
| **Authenticated Return Callbacks** | `SYSTEM.requestCallbackV_1_0` delivers `publishVerdict` / `resolveRelease` via Base Proxy `0x476F...3585`, enforced by `AbstractCallback` modifiers `onlyServiceProvider` and `onlyCallbackSender`. | Destination contracts must trust an operator multisig/EOA rather than verifiable Reactive Network proxy authentication. |

### Honest Trust Boundaries
Reactive Network removes the centralized cross-chain relayer and timeout scheduler, **without claiming trustlessness at physical sensors**:
- **Trusted attesters**: `FlightEvidence` and `ReleaseGate` accept signed transactions from distinct configured `recorder`, `reviewer`, `observer`, and `modelSigner` wallets; cryptography proves *who* submitted an attestation and *which exact PNG bytes* were hashed, not whether a physical camera sensor was blocked or deceived.
- **Single-active-case prototype**: `FlightRegistry` and `FlightJudge` intentionally hold one `activeCase` at a time until verdict delivery (with owner-only `retryVerdict(bytes32)` recovery on Lasna if callback delivery fails).

---

## AI & Computer Vision Integration

Aran runs deterministic local object detection via [frontend/scripts/infer.py](frontend/scripts/infer.py) and [frontend/lib/blackbox/infer.mjs](frontend/lib/blackbox/infer.mjs):

- **Model & Integrity Check**: Pinned `EfficientDet-Lite0 int8 v1` (`efficientdet_lite0.tflite`), downloaded by `npm run setup:vision` and verified on **every** invocation against SHA-256 `0x0720bf247bd76e6594ea28fa9c6f7c5242be774818997dbbeffc4da460c723bb`.
- **Constrained Input**: Accepts `512×512` PNG bytes via `stdin` (max `1 MB`), computes the canonical `frame` SHA-256 directly over the exact PNG bytes, and restricts detections to `category_allowlist=["person"]` with `score_threshold=0.25`.
- **Drop-Zone Geometry & Thresholds**:
  - Marked Pad B inspection region: `ZONE = [80, 80, 432, 432]` pixels.
  - A bounding box is considered `inZone` if its center `(origin_x + width/2, origin_y + height/2)` lies within `ZONE`.
  - **Deterministic Mapping from AI Perception to Policy Finding**:
    - `finding = 1` (**Person in zone**): Any detection `inZone` with `score >= 0.5`.
    - `finding = 3` (**Uncertain**): Zone luminance standard deviation `contrast < 8`, or low-confidence detection `inZone` (`0.25 <= score < 0.5`).
    - `finding = 2` (**Clear**): Sufficient zone contrast and no `inZone` person detections.
- **Verified Staged Sample Outputs** (executed locally on current fixtures):
  - `clear.png`: `finding = 2`, `contrast = 15.21`, `detections = []`, `frame = 0xca1fd5db...4c07da`.
  - `occupied.png`: `finding = 1`, `contrast = 27.42`, `detections = [{"box": [205, 63, 102, 273], "score": 0.6562, "inZone": true}]`, `frame = 0xa03444ab...9c8e8fd`.
- **Boundary**: The AI model is **unmodified pre-trained MediaPipe EfficientDet-Lite0** running on staged PNG fixtures. Smart contracts verify `frame`, `model`, and `result` commitments and signers—not objective real-world computer vision accuracy.

---

## System Architecture

### High-Level System Architecture

```mermaid
flowchart LR
    UI["Next.js Console & Three.js Digital Twin"]
    API["Local Signer API (/api/blackbox/release)"]
    PY["Python Worker (EfficientDet-Lite0)"]
    SIGNERS["Black-Box CLI Role Wallets"]

    subgraph Base ["Base Sepolia (84532)"]
        RG["ReleaseGate.sol"]
        FR["FlightRegistry.sol"]
        PROXY["Reactive Callback Proxy"]
    end

    subgraph Unichain ["Unichain Sepolia (1301)"]
        FE["FlightEvidence.sol"]
    end

    subgraph Lasna ["Reactive Lasna (5318007)"]
        SYS["System Contract & CRON10"]
        RP["ReleasePolicy.sol"]
        FJ["FlightJudge.sol"]
    end

    VER["Browser Verifier (AES-256-GCM + Public RPC)"]

    UI -->|"Wallet-gated preflight"| API
    API -->|"PNG bytes via stdin"| PY
    API -->|"requestRelease + attest"| RG
    SIGNERS -->|"openFlight + sealFlight + openCase"| FR
    SIGNERS -->|"observe + attestVision"| FE

    RG -->|"VisionAttested"| SYS
    SYS -->|"react()"| RP
    RP -->|"Callback request"| PROXY
    PROXY -->|"resolveRelease()"| RG

    FR -->|"FlightSealed + CaseOpened"| SYS
    FE -->|"Observation + Vision"| SYS
    SYS -->|"react() & 90s CRON10"| FJ
    FJ -->|"Callback request"| PROXY
    PROXY -->|"publishVerdict()"| FR

    FR -.-> VER
    FE -.-> VER
    FJ -.-> VER
```

### Workflow A — Preventive Release Authorization Sequence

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
            Console->>Operator: Keep drone grounded at Pad A; show receipt links
        end
    else Vision worker unavailable or failed
        API-->>Console: Return unavailable + request link only
        Console->>Operator: Keep drone grounded at Pad A
    end
```

### Workflow B — Retrospective Incident Investigation Sequence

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

---

## Live Testnet Deployment Evidence

Independently verified against live public RPCs (`https://sepolia.base.org`, `https://sepolia.unichain.org`, `https://lasna-rpc.rnk.dev`) during this audit. All 5 contracts were deployed from `0xdf951E7006d7c0607d8b237921a085db8D431624` on `2026-12-02` and maintain `0 wei` Reactive debt.

> **Address Parity Note**: `FlightJudge` (Lasna), `FlightRegistry` (Base), and `FlightEvidence` (Unichain) share the deterministic `CREATE` address `0xf8742fC4aD9966Fe2f916C70dD4F34082E31aF5b` because each was broadcast at `nonce = 0` from the same deployer EOA on a distinct network. Always pair an address with its network and Chain ID.

| Contract | Network | Chain ID | Address | Deployment Tx | Explorer | Responsibility |
| --- | --- | --- | --- | --- | --- | --- |
| **FlightRegistry** | Base Sepolia | `84532` | `0xf8742fC4aD9966Fe2f916C70dD4F34082E31aF5b` | [`0xf1a7c5...9b7b`](https://sepolia.basescan.org/tx/0xf1a7c5eb6b4fb71ca998b1cc11c51602bac5d67eadd518946d2563c77daa9b7b) | [BaseScan](https://sepolia.basescan.org/address/0xf8742fC4aD9966Fe2f916C70dD4F34082E31aF5b) | Anchors flight checkpoints/seals, opens dispute cases, stores published verdicts (`5,566` bytes). |
| **FlightEvidence** | Unichain Sepolia | `1301` | `0xf8742fC4aD9966Fe2f916C70dD4F34082E31aF5b` | [`0x16db07...8412`](https://sepolia.uniscan.xyz/tx/0x16db073441acbb07e445714607edcdba882f98681b1fdbe9a14536cfd8af8412) | [UniScan](https://sepolia.uniscan.xyz/address/0xf8742fC4aD9966Fe2f916C70dD4F34082E31aF5b) | Receives separate `observer` release and `modelSigner` vision attestations (`2,001` bytes). |
| **FlightJudge** | Reactive Lasna | `5318007` | `0xf8742fC4aD9966Fe2f916C70dD4F34082E31aF5b` | [`0xd9a0a4...f8d6`](https://lasna.reactscan.net/tx/0xd9a0a4c864c331669b21604e205b3a253f43c8a883994c381adf41b78268f8d6) | [Reactscan](https://lasna.reactscan.net/address/0xf8742fC4aD9966Fe2f916C70dD4F34082E31aF5b) | Subscribes to Base & Unichain + `CRON10`, correlates digests, requests Base callbacks (`9,485` bytes). |
| **ReleaseGate** | Base Sepolia | `84532` | `0xe05533f06559B7dE85a70F3B4cf5dd907598e26F` | [`0xf97cb2...ea62`](https://sepolia.basescan.org/tx/0xf97cb2d28e2034104713661985829378ff17402635d8455e70bc6f66f30eea62) | [BaseScan](https://sepolia.basescan.org/address/0xe05533f06559B7dE85a70F3B4cf5dd907598e26F) | Holds 90s expiring release requests, vision attestations, and final release decisions (`5,312` bytes). |
| **ReleasePolicy** | Reactive Lasna | `5318007` | `0x9fb650985AEDE8DC62c9C13083EF231d3EfA3C17` | [`0x3a8053...c888`](https://lasna.reactscan.net/tx/0x3a8053befab2cf46fe1ecbaa557e572e51b719ad1da355d6d21a6c9ff72b8c88) | [Reactscan](https://lasna.reactscan.net/address/0x9fb650985AEDE8DC62c9C13083EF231d3EfA3C17) | Subscribes to `VisionAttested`, enforces finding rule & expiry, dispatches Base callbacks (`5,027` bytes). |

<details>
<summary>Verified Reactive configuration transactions &amp; separate role addresses</summary>

- `FlightJudge.configure(registry, source)` (`0xe470d5cf`): [`0x196519aa...8a79`](https://lasna.reactscan.net/tx/0x196519aa273601bf7b129922f01ac1afd488ec131bf239573376b468e7468a79) (Lasna block `9794106`) — emits 4 `Subscribed` logs (`84532` `CaseOpened`/`FlightSealed`, `1301` `Observation`/`Vision`).
- `ReleasePolicy.configure(gate)` (`0x75cb2672`): [`0x7687afde...22a8`](https://lasna.reactscan.net/tx/0x7687afded369d04a452d4160dd99b7c7feed0b31e036c423867f6d9a7f1622a8) (Lasna block `9796454`) — emits 1 `Subscribed` log (`84532` `VisionAttested` on `ReleaseGate`).
- Configured Base Callback Proxy (`_SERVICE_PROVIDER`): `0x476F44b11F5C942c58f4c8E3d0300E5710743585`
- Configured Role Wallets: Deployer/Owner `0xdf95...1624` · Recorder `0xdd9E...0777` · Reviewer `0xA152...0F23` · Observer `0x87a6...4640` · Model Signer `0x5a2C...884D`

</details>

---

## Live Transaction Showcase

Every transaction hash below was verified directly via live RPC (`status = 1`) with decoded logs matching the contract ABIs.

### Preventive Release Authorization (`ReleaseGate` ↔ `ReleasePolicy`)

| Scenario | Result | Origin Request & Vision Attestation (Base Sepolia) | Reactive Decision (Lasna) | Base Callback Settlement |
| --- | --- | --- | --- | --- |
| **Clear drop zone** | `ALLOW` (`finding = 2`) | [request `0xefb8b6...0b94`](https://sepolia.basescan.org/tx/0xefb8b69f14c54818b8491ba395bdf90587460860109db079d5848cf0a1b40b94) → [attest `0xfa9edc...300f`](https://sepolia.basescan.org/tx/0xfa9edcf6b12a9255488cdd34e9c5cc2218562be65ac84c70252dd319e75c300f) | [`0x98e6fb...a949`](https://lasna.reactscan.net/tx/0x98e6fbcd6b090985aaa21d8c5e9c1c092e76ce1b9a76c791d9189ffe779ea949) | [`0xac481b...ca32`](https://sepolia.basescan.org/tx/0xac481bfb68d3857423903d18be8ab2f84576469738c71b94732d09c0378eca32) |
| **Occupied drop zone** | `DENY` (`finding = 1`) | [request `0x5a37e0...e50a`](https://sepolia.basescan.org/tx/0x5a37e00ba19e968ccde8dfdc4a15dbdb928ef234d4c9a7ab8784dd48609ae50a) → [attest `0x322ed9...a0f1`](https://sepolia.basescan.org/tx/0x322ed93479697d4235e0f105440e8bfc9e82ef20ae34dcf18ec125d6089ca0f1) | [`0xe9c813...540c`](https://lasna.reactscan.net/tx/0xe9c81358e084d91c2030e83a5ac30a4e598ca68f7d4f578d178a20299b37540c) | [`0x174afe...a839`](https://sepolia.basescan.org/tx/0x174afe353153e530135413f39fd17f59c175b93246da01634afd80bbe5bea839) |

### Retrospective Black-Box Verification (`FlightRegistry` + `FlightEvidence` ↔ `FlightJudge`)

| Case | Outcome / Reason | Origin Evidence & Case (`FlightId`) | Reactive Evaluation (Lasna) | Base Callback Verdict |
| --- | --- | --- | --- | --- |
| **Occupied + Released (#1)** | `Breach` (`1`, `1`) | [CaseOpened `0x845a...`](https://sepolia.basescan.org/tx/0x845ad6bfb3211063f8437e7223d1b97347833fcf33368b73ed7853e3dbf389d9) · [Unichain Obs](https://sepolia.uniscan.xyz/tx/0xad9cc14f2c2c8f8002b20eab2c72edef0dc11e02a925ef8f2834cf29375ecbe4) · [Vision](https://sepolia.uniscan.xyz/tx/0xf7f3f7aed40c2ea6f4d655166c09be8eed5d3cb3782e13c2eb3aa96e6dd0d6bc) | [`0x45e6a7...62a5`](https://lasna.reactscan.net/tx/0x45e6a737b9136755a1f45ed2223900427bd4e700af189efeb7fcee5d2df562a5) | [`0x23e6e7...6ac6`](https://sepolia.basescan.org/tx/0x23e6e7323a799f578125dfa2cab25606d93b462d8a8e8cabab918d937a516ac6) |
| **Clear + Released (#2)** | `No Breach` (`2`, `3`) | [CaseOpened `0x03d7...`](https://sepolia.basescan.org/tx/0x03d78a780f95b7b3b148a08a3c2bd62089647eb27cb97436da24b04fbec1a773) · [Unichain Obs](https://sepolia.uniscan.xyz/tx/0xf691c5805563acc7fa45b6ffda2857ee68615114c46b9f8b8e2443677c5b7a00) · [Vision](https://sepolia.uniscan.xyz/tx/0x77ca4db09557b8a907ae666db43ab1a366335252b0ab7a5cffcdf4ae1939f0c3) | [`0xdda119...34ad`](https://lasna.reactscan.net/tx/0xdda1191a63f00800e28a2200ce5a90581791c17bce79174d2f01a312baca34ad) | [`0x42ea9a...af68`](https://sepolia.basescan.org/tx/0x42ea9a4b4af88a3635260ea1b92449ed1231c8258c3880b788ad55eef4f3af68) |
| **Missing Observer (#3, Cron)** | `Review` (`3`, `4`) | [CaseOpened `0x7f39...`](https://sepolia.basescan.org/tx/0x7f39ef44491a3baec113b053f95f7b2784bfdd4e2bbdd276577170de0f9a6ce6) · [Vision only](https://sepolia.uniscan.xyz/tx/0xdcbe557258d5f7680345b6ffc0138d2c112023fefd03163c5ccd35e6261c48f5) · [Cron Sub](https://lasna.reactscan.net/tx/0x7bb1008478d4a54bbcc7d4bccfd435435ad0bc477b019b9355444b53924ef7b4) | [`0x8bda0b...0df6`](https://lasna.reactscan.net/tx/0x8bda0b2ef5350e7fb05c61d369bb142a8f9106d3e2134a07648ad5e08d2a0df6) | [`0x85f1e2...8692`](https://sepolia.basescan.org/tx/0x85f1e2893e82825d0ea2ee5cd27208d85c5af2fb256310b820e08df83cb88692) |
| **Additional Breach (#4, Dec 3)** | `Breach` (`1`, `1`) | [CaseOpened `0x1abe...`](https://sepolia.basescan.org/tx/0x1abe70deb0237e88a1c250ce978243bdd8c83fb75ffbba5c3532efbce8906d50) · [Unichain Obs](https://sepolia.uniscan.xyz/tx/0x0f273ebfb768b718a50dba6cac13aaed0125e1a057f9c88c4a37a84088d1f944) · [Vision](https://sepolia.uniscan.xyz/tx/0x14b83189236c0dfb642ac7f6abb1bd2f3733d5ff891c007fdedc7dd7d918d143) | [`0xb548ac...6921`](https://lasna.reactscan.net/tx/0xb548ac036884cdd914ab03d0bf0a0012affd9b4e208c46c73e4def0a632a6921) | [`0x718fea...b7f6`](https://sepolia.basescan.org/tx/0x718feab38608c828d09dab3499f38290962a22c994bc80da90e135b778d6b7f6) |

<details>
<summary>Complete verified raw IDs, Base FlightOpened / Checkpoint / FlightSealed hashes &amp; evidence digests</summary>

- **ReleaseGate Clear (`ALLOW`)**: `requestId = 0xaa18c441bd7e5303c51fb366d04a3e2780e5e9a90305d43efe17f3bf1a5e0381` · `frame = 0xca1fd5db3bca92e3c7b2ab454686bd023f914c331452d239d1b0918c994c07da` · `result = 0xfb1844cd65e7a9a439da3aea5e105d4f0a2aac52d8bf4bf385190003fc27bf7c`
- **ReleaseGate Occupied (`DENY`)**: `requestId = 0x0f05de61bf79a060fae8f52ceb5d39753ed0577e342bc065f9b9b9699a83e71c` · `frame = 0xa03444abf616427a2a000bd3fc1d299045814c19f628d2fa6f73843569c8e8fd` · `result = 0xe8c77ca6bd76dc5607bca83532c29ff1053ee56c5a4a6d35141aa3edc87525b2`
- **Flight #1 (`Breach`)**: `flightId = 0x64013d838a2d674bd3914ebef69117a5f8cfee2c626c2ee0994df112855cc990` · [FlightOpened](https://sepolia.basescan.org/tx/0x2afeb801b1b3255b267e9a3de3ee9e8cac7e5b3b4a24a7ff57f8f473365db1b1) · [Checkpoint](https://sepolia.basescan.org/tx/0x5fd2935ca71b207d7113352ddb4e48f1dcf0a1741430d9deba7ee21ecdec1dd8) · [FlightSealed](https://sepolia.basescan.org/tx/0x9e8d9f45226edbe1627ccbf7168e00bab3dd4139ed951036dc66fdc11bf94cee) · `digest = 0xadc6a5dff79e82879238a520e8946cddbddf21d5c32c3e4dbcacd4778b012e4b`
- **Flight #2 (`No Breach`)**: `flightId = 0x4157f1c61f5aaab83dcbf7e32bf30908a3157a894cf54f54799a28cd19ba2c92` · [FlightOpened](https://sepolia.basescan.org/tx/0x744e07f2e40a226133d6565e4f3e8f001292236c7624294e9e6f6f6c49bc2620) · [Checkpoint](https://sepolia.basescan.org/tx/0xb37e36066306107d7abd0cdc1ad1b803399ba31e94d1803e4b0478e180dba318) · [FlightSealed](https://sepolia.basescan.org/tx/0xc1083a702b92665282beb4ee38b8ec557f9a54022e421efa14d8957e1bc2d4de) · `digest = 0xfb5cec569dd484f067a5caf0e6ae9fd0501d23e084655ec87dc6416a8e284d65`
- **Flight #3 (`Review / MissingEvidence`)**: `flightId = 0x5d41f3228cec48941362c3e055ff4b8b0447b73471c67cc0d4016357e144e21f` · [FlightOpened](https://sepolia.basescan.org/tx/0xabec3428ce41aacfe0992ce407af55fffea67debe52d299cbea5afe035104dcf) · [Checkpoint](https://sepolia.basescan.org/tx/0x2880feafd786253265bc94a9f933a1d3fb950cf5e0811abcb9ae763787ed4255) · [FlightSealed](https://sepolia.basescan.org/tx/0xaebdb9e14f15733b877cd35e3dfdbdff9bb1844df11a67ef9074ea013d198554) · `digest = 0xa35aab32e84c2ef19e0bd934a43776b3673589b241fe80dd52080225a2596343`
- **Flight #4 (`Breach`, Dec 3)**: `flightId = 0xefda35e4fb97416e1cb7d2f91632b2d457bcf17b24a3785e33cdedab972eba3a` · [FlightOpened](https://sepolia.basescan.org/tx/0x98e2a5a4e5f4d41aedeff868fa40536395c1d0e50235f9bd0482acf2ef77a789) · [Checkpoint](https://sepolia.basescan.org/tx/0x9acf3268d5fa0898b45ea82671e7b0c4f126e02199e975dc0c453c88fdae350c) · [FlightSealed](https://sepolia.basescan.org/tx/0xe20ce950c907b36afd1ec0a92e7f2dcd67509f718ed410fb69bacd78cfbe7bab) · `digest = 0x73569698f1de90e0a83e21d4445af7eb78d60b0c5e0a9686d383b51eaa6e5262`

</details>

---

## Security & Evidence Model

Implemented across [evidence.mjs](frontend/lib/blackbox/evidence.mjs), [chain.mjs](frontend/lib/blackbox/chain.mjs), [takeoff.mjs](frontend/lib/blackbox/takeoff.mjs), and the Solidity contracts:

- **Hash-linked ECDSA record chain**: Every event uses a fixed 8-field JSON tuple `[version, flightId, sequence, time, kind, actionId, value, previousHash]`, hashed with `SHA-256` and signed via `ethers` ECDSA (`signMessage` / `verifyMessage`).
  - `aran-flight-v1` (5 records, black-box CLI): `Flight started` → `Drop intended` → `Camera captured` → `Actuator observed` → `Flight closed`.
  - `aran-release-v2` (7 records, gated Mission Control): `Flight started` → `Camera captured` → `Drop intended` → `Vision reported` → `Release authorization` → `Actuator observed` → `Flight closed`.
- **Authenticated encryption**: Bundles are encrypted browser-locally with Web Crypto **`AES-256-GCM`** (12-byte random IV, 256-bit raw key), producing `flight.aran` (also compatible with legacy `.aegis` / `.rotorwitness` envelopes).
- **One-byte tamper detection**: Mutating a single byte of an exported packet copy via **Test integrity** (`checkTamper()`) causes `SHA-256(packet)` mismatch against `anchor.bundle` or `AES-GCM` authentication tag failure while keeping the original sealed record intact.
- **Cross-chain authorization guards**: `ReleaseGate` and `FlightRegistry` enforce `onlyServiceProvider` (Base Proxy) and `onlyCallbackSender` (exact Lasna reactive contract); `FlightJudge` and `ReleasePolicy` enforce `onlySystem` and reject mismatched chain IDs, emitter addresses, actions, or replay requests.
- **Proof vs. Truth boundary**: Cryptographic verification confirms signature ownership, hash continuity, and on-chain receipt equality. It **cannot** prevent fabricated initial imagery or guarantee off-chain honesty of a configured observer/model account.

---

## Technology Stack

| Layer | Technologies in Current Implementation |
| --- | --- |
| **Frontend** | Next.js `16.4.6` (App Router, Turbopack), React `19.3.1`, Obsidian Aerospace CSS design system, self-hosted `Bricolage Grotesque`, `B612` & `B612 Mono` WOFF2 fonts |
| **3D Simulation** | Three.js (`^0.187.0`), `GLTFLoader`, `RoomEnvironment` PMREM studio lighting, modified CC BY 4.0 `delivery-drone.glb` |
| **Computer Vision** | Python (`3.11` / `3.12`), `mediapipe`, `numpy`, `Pillow`, pinned `EfficientDet-Lite0 int8` TFLite model |
| **Blockchain** | Solidity `0.8.29` (EVM `cancun`), `@reactive/` Omni base contracts (`AbstractReactive`, `AbstractCallback`), Base Sepolia (`84532`), Unichain Sepolia (`1301`), Reactive Lasna (`5318007`) |
| **Cryptography** | `ethers` `6.15.0` (`Wallet`, ECDSA signing, `AbiCoder`, `keccak256`), Web Crypto `AES-256-GCM` & `SHA-256` |
| **Testing & Workers** | Node `node:test` (`38` automated JS tests), Foundry `forge` (`23` Solidity tests including 256-run fuzzing), Playwright verification scripts, automated `test-bot` & `deploy-bot` workers |

---

## Evaluate Aran in 3 Minutes

Use [DEMO.md](DEMO.md) alongside these seven steps to review both live testnet proof and the local console:

1. **Understand preventive authorization**: Review the [Workflow A sequence](#workflow-a--preventive-release-authorization) showing why Mission Control keeps the aircraft grounded at Pad A until Reactive Lasna settles an allowance back on Base Sepolia.
2. **Inspect the `ALLOW` transaction trail**: Follow Clear drop zone [request](https://sepolia.basescan.org/tx/0xefb8b69f14c54818b8491ba395bdf90587460860109db079d5848cf0a1b40b94) → [attestation](https://sepolia.basescan.org/tx/0xfa9edcf6b12a9255488cdd34e9c5cc2218562be65ac84c70252dd319e75c300f) → [Lasna decision](https://lasna.reactscan.net/tx/0x98e6fbcd6b090985aaa21d8c5e9c1c092e76ce1b9a76c791d9189ffe779ea949) → [Base ALLOW callback](https://sepolia.basescan.org/tx/0xac481bfb68d3857423903d18be8ab2f84576469738c71b94732d09c0378eca32).
3. **Inspect the `DENY` transaction trail**: Follow Occupied drop zone [request](https://sepolia.basescan.org/tx/0x5a37e00ba19e968ccde8dfdc4a15dbdb928ef234d4c9a7ab8784dd48609ae50a) → [attestation](https://sepolia.basescan.org/tx/0x322ed93479697d4235e0f105440e8bfc9e82ef20ae34dcf18ec125d6089ca0f1) → [Lasna decision](https://lasna.reactscan.net/tx/0xe9c81358e084d91c2030e83a5ac30a4e598ca68f7d4f578d178a20299b37540c) → [Base DENY callback](https://sepolia.basescan.org/tx/0x174afe353153e530135413f39fd17f59c175b93246da01634afd80bbe5bea839).
4. **Launch the local interface**: Run the [Quick Start](#installation-and-quick-start) commands and open `http://127.0.0.1:3000/` (`/drone` redirects cleanly to `/`) to inspect the interactive 3D digital twin, camera angles, **Flight Recorder (`TRACE`)** layout, and **Published Verification** topology.
5. **Inspect independent published verdicts**: Review the three cross-chain incident verdicts on `FlightRegistry`: [Breach](https://sepolia.basescan.org/tx/0x23e6e7323a799f578125dfa2cab25606d93b462d8a8e8cabab918d937a516ac6), [No Breach](https://sepolia.basescan.org/tx/0x42ea9a4b4af88a3635260ea1b92449ed1231c8258c3880b788ad55eef4f3af68), and [Review](https://sepolia.basescan.org/tx/0x85f1e2893e82825d0ea2ee5cd27208d85c5af2fb256310b820e08df83cb88692).
6. **Verify Reactive Cron timeout execution**: Open [`0x8bda0b2...0df6`](https://lasna.reactscan.net/tx/0x8bda0b2ef5350e7fb05c61d369bb142a8f9106d3e2134a07648ad5e08d2a0df6) on Reactscan to confirm Lasna `CRON10` automatically closed an incomplete case (`MissingEvidence`) after 90 seconds and unsubscribed.
7. **Distinguish live setup vs. recorded proof**: Because live testnet keystores and gitignored `release-deployment.json` / `blackbox-runs/` bundles stay off Git, a fresh clone runs the full UI cleanly while submitting new transactions requires your own funded testnet wallets (`src/blackbox/README.md`).

---

## Installation and Quick Start

Prerequisites: **Node.js ≥ 20.9.0** (`Node 22+` recommended), **Python 3.11 or 3.12**, and **Foundry (`forge`)** if compiling or testing Solidity contracts. Commands below use **Windows PowerShell**.

### 1. Start the Local Interface (UI Exploration)

```powershell
git clone https://github.com/Aasim-T/Aran.git
Set-Location Aran\frontend
npm ci
npm run setup:vision
npm run dev
```

Open `http://127.0.0.1:3000/` (`/drone` redirects to `/`).

> `npm ci` + `npm run setup:vision` starts the UI, loads the Three.js scene, and verifies the local Python `EfficientDet-Lite0` worker—it does **not** automatically configure testnet wallets or deploy contracts.

### 2. Enable Live Gated Missions (`/api/blackbox/release`)

Submitting live authorization requests from **Mission Control** requires:
- A browser wallet connected to **Base Sepolia** (`chainId 84532`).
- Local encrypted role keystores + password files (defaulting to `$env:LOCALAPPDATA\AEGIS-testnet-wallets`, or `ARAN_WALLET_DIR` / `ARAN_<ROLE>_KEYSTORE` + `ARAN_<ROLE>_PASSWORD_FILE`). Never commit passwords or private keys.
- A trusted `frontend/release-deployment.json` manifest (from [Deploy New Contracts](#4-deploy-new-contracts-optional) or an external deployment).
- The loopback-only opt-in environment flag:

```powershell
Set-Location Aran\frontend
$env:ARAN_ENABLE_RELEASE = '1'
npm run dev
```

### 3. Verify an Existing Published Incident Bundle

In the **Verification** tab (`Published Verification`), supply the four gitignored run artifacts generated by [src/blackbox/README.md](src/blackbox/README.md):
1. Encrypted record (`flight.aran` or legacy `.aegis`/`.rotorwitness`)
2. Verdict proof (`proof.json`)
3. Trusted deployment manifest (`blackbox-deployment.json`)
4. Browser-local 256-bit AES hex decryption key (`key.txt`)

Public browser RPC overrides (`NEXT_PUBLIC_BASE_RPC_URL`, `NEXT_PUBLIC_UNICHAIN_RPC_URL`, `NEXT_PUBLIC_LASNA_RPC_URL`) are documented in [frontend/.env.example](frontend/.env.example). CLI fallback:

```powershell
node scripts/blackbox.mjs proof blackbox-runs/<run-dir>
```

### 4. Deploy New Contracts (Optional)

```powershell
# From repository root: install pinned Reactive dependency & compile Solidity
git clone https://github.com/Reactive-Network/reactive-lib-omni.git lib/reactive-lib-omni
git -C lib/reactive-lib-omni checkout 3ade0dcf1d27e67e5783ef807e73a1b9e0c0cce8
forge test -vv

# From frontend/: preflight and deploy Black-Box + Release Gate contracts
Set-Location frontend
npm run bot:deploy -- --check
npm run bot:deploy -- --broadcast
node scripts/deploy-release.mjs --check
node scripts/deploy-release.mjs --broadcast
```

<details>
<summary>Environment variable reference for CLI scripts &amp; deployment workers</summary>

| Variable | Purpose |
| --- | --- |
| `ARAN_ENABLE_RELEASE` | Set to `'1'` on localhost to enable `/api/blackbox/release`. |
| `ARAN_WALLET_DIR` | Overrides default `$env:LOCALAPPDATA\AEGIS-testnet-wallets` keystore directory. |
| `ARAN_<ROLE>_KEYSTORE` / `ARAN_<ROLE>_PASSWORD_FILE` | Per-role keystore/password paths (`DEPLOYER`, `RECORDER`, `REVIEWER`, `OBSERVER`, `MODEL`). |
| `ARAN_DEPLOYMENT` / `ARAN_RELEASE_DEPLOYMENT` | Custom paths for `blackbox-deployment.json` / `release-deployment.json`. |
| `BASE_RPC_URL` / `UNICHAIN_RPC_URL` / `LASNA_RPC_URL` | Server/CLI RPC overrides (default: public endpoints in `chain.mjs`). |
| `NEXT_PUBLIC_BASE_RPC_URL` / `NEXT_PUBLIC_UNICHAIN_RPC_URL` / `NEXT_PUBLIC_LASNA_RPC_URL` | Optional browser CORS RPC overrides for Published Verification. |
| `ARAN_LASNA_FUND_WEI` / `ARAN_BASE_FUND_WEI` | Contract funding defaults (`1000000000000000000` wei Lasna, `10000000000000000` wei Base). |

</details>

### Build & Run Tests

```powershell
Set-Location Aran\frontend
npm test
npm run build
npm run start
```

---

## Engineering Verification

| Suite | Command | Verified Result | Notes |
| --- | --- | --- | --- |
| **Frontend, Evidence & Worker JS Tests** | `Set-Location frontend; npm test` | **38 / 38 passed** (`0` failed, `0` skipped) | Covers `cockpit.test.mjs` (`5`), `evidence.test.mjs` (`7`), `mission.test.mjs` (`4`), `recorder.test.mjs` (`3`), `takeoff.test.mjs` (`4`), `verification.test.mjs` (`5`), `deploy-policy.test.mjs` (`3`), `release.test.mjs` (`2`), `chain-logs.test.mjs` (`1`), and `test-bot.test.mjs` (`4`). Note: `a missing Forge executable fails closed` specifically verifies safe failure when `forge` is absent. |
| **Production Build** | `Set-Location frontend; npm run build` | **Compiled (`Next.js 16.4.6`)** | Builds `/`, `/drone` (redirect), `/api/blackbox/infer`, `/api/blackbox/release`, `/icon.svg` cleanly (emits 4 expected Turbopack dynamic-path warnings in `release-server.mjs`). |
| **Foundry Smart-Contract Tests** | `forge test -vv` | **Not executed here** (`23` tests defined) | `forge` CLI and `lib/reactive-lib-omni` are not installed in the audit machine environment; [BlackBox.t.sol](src/test/BlackBox.t.sol) defines `17` tests (including 256 fuzz runs) and [ReleaseAuthorization.t.sol](src/test/ReleaseAuthorization.t.sol) defines `6` tests. |
| **Live Testnet RPC Verification** | Read-only `ethers` `JsonRpcProvider` | **Verified live** | Confirmed deployed bytecode, `0` debt, role immutables, subscription logs, and all receipts listed above across chains `84532`, `1301`, and `5318007`. |

---

## Repository Structure

```text
Aran/
├── README.md                              # Primary overview, architecture & live proof
├── DEMO.md                                # 2.5-minute hackathon recording & fallback script
├── BOT_WORKFLOW.md                        # Automated test & deployment bot operational guide
├── CONTRACT_REVIEW.md                     # Historical contract engineering review + Dec deployment note
├── foundry.toml                           # Solidity 0.8.29 & cancun EVM configuration
├── docs/
│   ├── DEMO_WALKTHROUGH.md                # UI feature & workflow walkthrough
│   └── assets/                            # Hero SVG banner & 1440x900 UI screenshots
├── src/
│   ├── blackbox/
│   │   ├── README.md                      # Cross-chain deployment & CLI runbook
│   │   ├── ReleaseGate.sol                # Base Sepolia expiring release gate contract
│   │   ├── ReleasePolicy.sol              # Reactive Lasna vision-to-callback policy contract
│   │   ├── FlightRegistry.sol             # Base Sepolia flight anchors & verdict registry
│   │   ├── FlightEvidence.sol             # Unichain Sepolia observer & model evidence source
│   │   └── FlightJudge.sol                # Reactive Lasna correlation & 90s Cron judge
│   └── test/
│       ├── BlackBox.t.sol                 # 17 Foundry tests + 256-run fuzz checks
│       └── ReleaseAuthorization.t.sol     # 6 Foundry release-gate tests
└── frontend/
    ├── ARCHITECTURE.md                    # Frontend module map, design tokens & asset attribution
    ├── .env.example                       # Public browser RPC & optional vision worker overrides
    ├── package.json                       # Dependencies & workspace scripts
    ├── app/
    │   ├── layout.jsx & page.jsx          # Self-hosted fonts & canonical workspace entry
    │   ├── api/blackbox/release/route.js  # Loopback-only Base + Lasna release orchestration API
    │   ├── api/blackbox/infer/route.js    # Standalone PNG vision worker API route
    │   └── drone/                         # DroneConsole, FlightScene, FlightRecorder, VerificationPanel, CameraEvidence
    ├── lib/blackbox/                      # Evidence crypto, chain verifier, takeoff guards, pure UI state helpers
    ├── public/
    │   ├── blackbox/                      # clear.png & occupied.png staged camera fixtures
    │   └── models/                        # Modified delivery-drone.glb + CC BY 4.0 license
    └── scripts/                           # blackbox.mjs CLI, deploy/test workers, infer.py & setup-vision.mjs
```

---

## Current Limitations

- **Simulated vehicles and staged imagery**: Flights run in a browser Three.js digital twin using two static `512×512` PNG drop-zone fixtures rather than live drone telemetry or streaming onboard video.
- **No physical hardware actuation**: Zero physical UAV controllers or release servos are connected.
- **Trusted attester & manifest assumptions**: On-chain signatures verify caller identity (`recorder`, `reviewer`, `observer`, `modelSigner`) and frame hash equality, not objective real-world camera truth.
- **Local-only release execution**: Interactive authorization submissions on `/api/blackbox/release` require `ARAN_ENABLE_RELEASE=1`, same-origin loopback requests, a local `release-deployment.json`, and local encrypted role keystores—not a multi-user hosted signer backend.
- **Gitignored run artifacts**: No pre-packaged `blackbox-runs/` bundle, decryption key, or `deployment.json` ships in Git; browser-based **Published Verification** requires running the CLI or obtaining those public artifacts externally.
- **Uncovered live branches**: `MismatchedEvidence`, `UncertainVision`, `NoRelease` (`reason=2`), and pre-callback `ReleaseGate` window expiration are verified in Foundry tests ([BlackBox.t.sol](src/test/BlackBox.t.sol), [ReleaseAuthorization.t.sol](src/test/ReleaseAuthorization.t.sol)), not yet exercised in live testnet transactions.

---

## Future Scope

- Hardware MAVLink / PX4 telemetry bridge paired with live onboard camera capture.
- Hardware-backed camera attestation (TEE / secure enclave image signing at capture time).
- Multi-custodian decentralized evidence pinning (e.g., encrypted IPFS / Filecoin storage for `.aran` bundles).
- Multi-case concurrent flight adjudication in `FlightRegistry` / `FlightJudge`.
- Multi-factor safety rules (altitude, wind envelope, geofence checks) beyond person-in-zone detection.

---

## Team, Acknowledgements & Asset Licenses

### Developers
- **Mohammed Aasim** ([`@Aasim-T`](https://github.com/Aasim-T)) — Solidity smart contracts (`FlightRegistry`, `FlightEvidence`, `FlightJudge`, `ReleaseGate`, `ReleasePolicy`), Foundry test suites, cross-chain orchestration & deployment CLI/workers, AES-256-GCM / ECDSA evidence architecture, EfficientDet-Lite0 Python pipeline, and live testnet deployments.
- **Mohamed Kaif** ([`@mohamed-kaif-1`](https://github.com/mohamed-kaif-1)) — Aran brand identity (`AranLogo`, app icon), Obsidian Aerospace design system, Three.js Blacksite Studio integration with modified GLB drone and manual camera perspectives, Monolith Mission Control, TRACE Flight Recorder, Published Verification topology UI, accessibility/responsive hardening, UI regression suites, and project documentation.

### Third-Party Acknowledgements & Asset Licenses
- **Infrastructure & Vision**: [Reactive Network](https://reactive.network/) (Reactive Lasna Omni contracts), [Base](https://base.org/) (Base Sepolia), [Unichain](https://www.unichain.org/) (Unichain Sepolia), and Google MediaPipe `EfficientDet-Lite0`.
- **3D Model**: *"Delivery Drone"* by [vinish.dev](https://vinish.dev/free-3d-models/), licensed under [Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/). Modified for Aran to separate `Cargo_Parcel` (`frontend/public/models/LICENSE-delivery-drone.txt`).
- **Typography**: Self-hosted `Bricolage Grotesque` ([SIL OFL 1.1](frontend/app/fonts/OFL-bricolage-grotesque.txt)) and `B612` / `B612 Mono` ([SIL OFL 1.1](frontend/app/fonts/OFL-b612.txt)).
