# Aran Operational Guide & Demo Walkthrough

This guide covers running **Aran** locally, demonstrating all three autonomous delivery scenarios, inspecting cryptographic flight custody in **TRACE Flight Recorder**, testing 1-byte tamper rejection, and verifying published proofs against testnets.

> **Important Distinction — Local Simulation vs Published Testnet Verification**
> - **Mission Control** runs a simulated autonomous flight in the browser, triggers real local EfficientDet-Lite0 inference (`/api/blackbox/infer`), signs five events with an ephemeral browser wallet, seals the bundle with Web Crypto AES-256-GCM, and displays a **`Local simulation`** safety-rule evaluation. It **does not** submit transactions to Base Sepolia, Unichain Sepolia, or Reactive Lasna.
> - **Published Verification** reads user-supplied artifacts from an actual deployed workflow (`flight.aran` or legacy `.aegis`, `proof.json`, trusted deployment manifest `.json`, and local AES decryption key) and verifies receipts against configured public testnet RPCs (`FlightRegistry.sol`, `FlightEvidence.sol`, `FlightJudge.sol`).

---

## 1. Local Setup

### Prerequisites
- **Node.js** `>= 20.9.0` (Node 22+ recommended)
- **Python** `3.11` or `3.12` (required for the EfficientDet-Lite0 TFLite vision worker)

### Installation & Start

```powershell
Set-Location frontend
npm ci
npm run setup:vision
npm run dev
```

Open `http://127.0.0.1:3000/` in a desktop or mobile browser.

To run the unit regression tests or build for production:

```powershell
Set-Location frontend
npm test
npm run build
npm run start
```

Optional environment variable overrides are documented in [frontend/.env.example](../frontend/.env.example).

---

## 2. Three Delivery Mission Scenarios (Mission Control)

On the **Mission Control** tab (`READY`), select a numbered profile in **Flight Manifest** and click **Initiate flight** (`12.0s` autonomous simulation):

1. **`01` Clear drop zone**
   - **Scene**: Approach frame contains no people inside the marked Pad B zone (`clear.png`).
   - **Flight**: Drone launches from Pad A (`#9DBBFF`), carries `Cargo_Parcel`, releases parcel at Pad B (`50%` progress), and returns to Pad A.
   - **Expected outcome**: **`No breach found under this rule`** — `No person detected`.
2. **`02` Person in drop zone**
   - **Scene**: Worker remains inside Pad B perimeter when parcel releases (`occupied.png`).
   - **Vision & Witness**: EfficientDet-Lite0 detects person in zone (`finding = 1`) and observer confirms parcel release.
   - **Expected outcome**: **`Rule breach`** — `Person in zone during release`.
3. **`03` Missing observer report**
   - **Scene**: Occupied drop zone image paired with absent external observer report (`observer = missing`).
   - **Expected outcome**: **`Human review required`** — `Evidence missing at deadline`.

### Workspace Controls During & After Flight
- **Manual Camera Perspectives**: Switch freely between `Overview`, `Tracking`, `Top-down`, and `Delivery` without interrupting mission timing.
- **Focus Mode**: Click **Focus** (top-right) to expand the Blacksite Studio 3D viewport full-screen; press `Esc` or click **Exit focus** to restore focus cleanly.
- **Previous-Record Retention**: Clicking **Change scenario** returns to the manifest while preserving the last sealed record in **Flight Recorder** (`Previous record retained in Flight Recorder`).

---

## 3. TRACE Flight Recorder Inspection

Switch to **Flight Recorder** (`TRACE`):
1. **Chronograph**: Click or use Left/Right/Home/End arrow keys across the five signed milestones (`01 Started` through `05 Closed`) to see exact millisecond deltas and parcel release timing (`Pad B · 6.0s`).
2. **Black Box Ledger & Event Inspector**: Selecting any row updates the right inspector with schema version, recorded payload, SHA-256 record hash, `previous` hash chain link, ECDSA signature, checkpoint anchor (`Checkpoint 1` / `Checkpoint 2`), linked camera digest confirmation, and expandable raw JSON.

---

## 4. Encrypted Evidence Export & Integrity Self-Test

In either the **Mission Control** post-flight panel or **TRACE Vault Bar**:
1. **Download flight record**: Exports the encrypted envelope as `flight.aran` (`AES-256-GCM`, schema `version: 1`). Both `.aran` and legacy `.aegis` files share the identical encrypted payload contract.
2. **Local decryption key**: Remains concealed by default behind a toggle (`aria-expanded`). Click **Local decryption key** (or press `Esc` to collapse) when preparing to share custody out-of-band.
3. **Test integrity (1-byte tamper check)**: Click **Test integrity** to mutate 1 byte of an in-memory copy and re-run `verifyPacket()`.
   - Expected result: **`Modified copy rejected (1-byte tamper test)`** (`Encrypted bundle digest differs from the seal`) while the original sealed record stays intact.

---

## 5. Published Verification Requirements

Switch to **Verification** (**Published Verification**):
- **Cross-Chain Topology (Left)**: Click or arrow-key through `01 Base Sepolia` (`FlightRegistry.sol`), `02 Unichain Sepolia` (`FlightEvidence.sol`), `03 Reactive Lasna` (`FlightJudge.sol`, `90s` cron window), and `04 Base Sepolia` callback settlement to inspect contract roles, events, and authorization rules. Nodes start in `Reference architecture` / `Reference spec` and only mark `Receipts matched` / `Receipts verified` after live RPC checks pass.
- **Required Artifacts (Right Ledger)**:
  - `01` Encrypted flight record (`.aran` or `.aegis`, `<= 5 MB`)
  - `02` Published verdict proof (`proof.json` generated per [src/blackbox/README.md](../src/blackbox/README.md))
  - `03` Trusted deployment manifest (`blackbox-deployment.json` containing `registry`, `source`, `judge`)
  - `04` 256-bit hex AES decryption key (masked by default; browser-local Web Crypto only)
- **Outcome Separation**: Even when cryptographic custody and testnet receipts match (`Published evidence verified`), the safety verdict is shown separately (`Rule breach`, `No breach found under this rule`, or `Human review required`).

---

## 6. Known Limitations & Troubleshooting

| Symptom | Cause | Resolution |
| --- | --- | --- |
| `Evaluation unavailable` (`Vision setup is missing...`) after flight ends | `.venv` or `efficientdet_lite0.tflite` not provisioned | Run `npm run setup:vision` inside `frontend/` with Python 3.11/3.12 installed. |
| WebGL fallback banner appears in Mission Control | Browser WebGL context unavailable or GPU disabled | Telemetry, inference, sealing, and verification continue working normally without 3D WebGL. |
| `Published Verification` rejects with RPC / fetch error | Public testnet RPC rate-limited, offline, or receipt pending Reactive callback | Verify deployment receipts via `src/blackbox/README.md`, or set CORS-enabled `NEXT_PUBLIC_*_RPC_URL` overrides in `.env.local` and rebuild. |
| Live verification cannot run without proof artifacts | No pre-generated testnet `proof.json` or `deployment.json` ships in Git | Follow [src/blackbox/README.md](../src/blackbox/README.md) (`node scripts/blackbox.mjs deploy`, `record`, `observe`, `vision`, `case`, `proof`) to produce genuine testnet artifacts. |
