# Aran Operational Guide & Demo Walkthrough

This guide covers running **Aran** locally, stepping through the wallet-gated mission authorization workflow in **Mission Control**, inspecting cryptographic flight custody in **TRACE Flight Recorder**, testing one-byte tamper rejection, and verifying published cross-chain black-box proofs in **Verification**.

> **Important Distinction — Live Release Authorization vs. Published Black-Box Verification**
> - **Mission Control** connects to a browser wallet on Base Sepolia (`chainId 84532`) and calls `POST /api/blackbox/release`. When `$env:ARAN_ENABLE_RELEASE = '1'`, `frontend/release-deployment.json`, and local encrypted role keystores are present, it submits live Base Sepolia `ReleaseGate` transactions, evaluates staged vision via `EfficientDet-Lite0`, waits for Reactive Lasna `ReleasePolicy` callback settlement, launches only on an unexpired `allowed` proof, and seals a local 7-event `aran-release-v2` packet.
> - **Published Verification** reads user-supplied artifacts from the three-chain black-box workflow (`flight.aran` / `.aegis` / `.rotorwitness`, `proof.json`, trusted `blackbox-deployment.json`, and local 256-bit AES key) and verifies receipts across `FlightRegistry` (Base Sepolia), `FlightEvidence` (Unichain Sepolia), and `FlightJudge` (Reactive Lasna).

---

## 1. Local Setup

### Prerequisites
- **Node.js** `>= 20.9.0` (Node 22+ recommended)
- **Python** `3.11` or `3.12` (required for `frontend/scripts/infer.py` `EfficientDet-Lite0` TFLite vision worker)

### Installation & Start

```powershell
Set-Location frontend
npm ci
npm run setup:vision
# Optional: enable live local signer API when release-deployment.json and keystores exist
# $env:ARAN_ENABLE_RELEASE = '1'
npm run dev
```

Open `http://127.0.0.1:3000/` in a desktop or mobile browser (`/drone` redirects cleanly to `/`).

To run automated regression tests or build for production:

```powershell
Set-Location frontend
npm test
npm run build
npm run start
```

Optional browser RPC and vision worker overrides are documented in [frontend/.env.example](../frontend/.env.example). Live release signer and wallet prerequisites are detailed in [src/blackbox/README.md](../src/blackbox/README.md#live-release-authorization).

---

## 2. Gated Delivery Scenarios (Mission Control)

On the **Mission Control** tab (`READY`), click **Connect wallet** on Base Sepolia, choose a profile in **Flight Manifest**, and click **Verify receipts & launch**:

1. **`01` Drop zone clear**
   - **Scene**: Staged approach image contains no person inside the marked Pad B perimeter (`clear.png`, `finding = 2`).
   - **Preflight**: `ReleaseGate` + `EfficientDet-Lite0` + `ReleasePolicy` (Lasna) return `Allowed on Base Sepolia`.
   - **Flight**: Drone launches from Pad A (`#9DBBFF`), carries `Cargo_Parcel`, verifies wallet continuity + expiry before releasing at Pad B (`6.0s` / `50%` progress), returns to Pad A, and seals 7 signed `aran-release-v2` records locally.
2. **`02` Someone inside the drop zone**
   - **Scene**: Person detected inside Pad B (`occupied.png`, `finding = 1`, score `0.6562`).
   - **Preflight**: Reactive Lasna evaluates denial and delivers `Denied on Base Sepolia`.
   - **Result**: Mission stays in grounded **`ERROR`** state (`Aircraft: Grounded at Pad A`, `Parcel: Held aboard`) with confirmed BaseScan and Reactscan links. Takeoff and parcel release remain blocked.

### Workspace Controls During & After Flight
- **Manual Camera Perspectives**: Switch between `Overview`, `Tracking`, `Top-down`, and `Delivery` without interrupting mission timing.
- **Focus Mode**: Click **Focus** (top-right) to expand the Blacksite Studio 3D viewport full-screen; press `Esc` or click **Exit focus** to restore focus.
- **Previous-Record Retention**: Clicking **Change scenario** returns to **Flight Manifest** while retaining the prior completed mission in **Flight Recorder** (`Previous record retained in Flight Recorder.`).

---

## 3. TRACE Flight Recorder Inspection

Switch to **Flight Recorder** (`TRACE`):
1. **Chronograph**: Click or use Left/Right/Home/End arrow keys across the signed milestones (`01 Started` through `07 Closed` for gated `aran-release-v2` runs, or `01`–`05` for imported `aran-flight-v1` black-box runs) to inspect exact millisecond deltas and Pad B release timing (`6.0s`).
2. **Black Box Ledger & Event Inspector**: Selecting any row updates the right inspector with schema version, recorded payload, SHA-256 record hash, `previous` hash chain link, ECDSA signature, checkpoint anchor, linked camera digest confirmation, confirmed testnet receipt links (for gated releases and verified bundles), and expandable raw JSON.

---

## 4. Encrypted Evidence Export & Integrity Self-Test

In either the **Mission Control** post-flight panel or **TRACE Vault Bar**:
1. **Download flight record**: Exports the encrypted envelope as `flight.aran` (`AES-256-GCM`, envelope `version: 1`). Both `.aran` and legacy `.aegis`/`.rotorwitness` files share the identical encrypted payload structure.
2. **Local decryption key**: Concealed by default (`aria-expanded`). Click **Local decryption key** (press `Esc` to collapse) when preparing an out-of-band custody handoff.
3. **Test integrity**: Mutates 1 byte of an in-memory copy of the sealed packet and re-runs `verifyPacket()`.
   - Expected result: **`Modified copy rejected (1-byte tamper test)`** (`Encrypted bundle digest differs from the seal`) while keeping the original `flight.aran` intact.

---

## 5. Published Verification Requirements

Switch to **Verification** (**Published Verification**):
- **Cross-Chain Topology (Left)**: Click or arrow-key through `01 Base Sepolia` (`FlightRegistry.sol`), `02 Unichain Sepolia` (`FlightEvidence.sol`), `03 Reactive Lasna` (`FlightJudge.sol`, `90s` Cron window), and `04 Base Sepolia` callback settlement. Nodes remain in `Reference architecture` / `Reference spec` until live RPC receipt checks succeed.
- **Required Artifacts (Right Ledger)**:
  - `01` Encrypted flight record (`.aran`, `.aegis`, or `.rotorwitness`, `<= 5 MB`)
  - `02` Published verdict proof (`proof.json` generated per [src/blackbox/README.md](../src/blackbox/README.md))
  - `03` Trusted deployment manifest (`blackbox-deployment.json` containing `registry`, `source`, `judge`)
  - `04` 256-bit hex AES decryption key (masked by default; browser-local Web Crypto only)
- **Outcome Separation**: Even when cryptographic custody and testnet receipts match (`Published evidence verified`), the evaluated safety verdict is rendered independently (`Rule breach`, `No breach found under this rule`, or `Human review required`).

---

## 6. Known Limitations & Troubleshooting

| Symptom | Cause | Resolution |
| --- | --- | --- |
| `Testnet authorization service is unavailable.` | `ARAN_ENABLE_RELEASE` is not `'1'`, `release-deployment.json` is missing, or local role keystores are absent | Configure `release-deployment.json` + role keystores per [src/blackbox/README.md](../src/blackbox/README.md#live-release-authorization), set `$env:ARAN_ENABLE_RELEASE = '1'`, and restart `npm run dev`. For judge review without local wallets, inspect the verified traces in [DEMO.md](../DEMO.md). |
| `Verify receipts & launch` stays disabled | No wallet connected on Base Sepolia (`chainId 84532`) | Click **Connect wallet** and approve Base Sepolia (`0x14a34`) in a browser Ethereum wallet. |
| WebGL fallback banner appears in Mission Control | Browser WebGL context unavailable or GPU disabled | Preflight checks, sealing, camera evidence, TRACE, and Published Verification remain functional without 3D WebGL. |
| `Published Verification` rejects with RPC / fetch error | Public testnet RPC rate-limited, offline, or receipt pending Reactive callback | Retry verification or configure CORS-enabled `NEXT_PUBLIC_*_RPC_URL` overrides in `.env.local` and rebuild. |
| Live verification cannot run without local proof files | No pre-generated testnet `proof.json` or `deployment.json` ships in Git (gitignored) | Generate live artifacts via [src/blackbox/README.md](../src/blackbox/README.md) (`node scripts/blackbox.mjs deploy`, `record`, `observe`, `vision`, `case`, `proof`) or inspect the explorer links in [README.md](../README.md). |
