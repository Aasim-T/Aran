# Aran Frontend Architecture

This document describes the frontend implementation under `frontend/` (`Next.js 16.4.6` App Router, React `19.3.1`, Three.js). Smart-contract verification rules, deployment scripts, and local vision setup are documented in [src/blackbox/README.md](../src/blackbox/README.md).

## Routes & Component Responsibilities

| Module | Path | Responsibility |
| --- | --- | --- |
| Canonical Entry & Redirect | `app/page.jsx`, `app/drone/page.jsx` | Serves `<DroneConsole />` at `/` and redirects `/drone` cleanly to `/`. |
| Root Layout | `app/layout.jsx` | Configures self-hosted `next/font/local` typography (`Bricolage Grotesque`, `B612`, `B612 Mono`), page metadata, and [drone.css](app/drone/drone.css). |
| Mission Workspace Controller | `app/drone/DroneConsole.jsx` | Owns Base Sepolia wallet connection (`readOperatorWallet`), grounded release preflight (`POST /api/blackbox/release`), `verifyLaunchProof()`, local `aran-release-v2` sealing (`sealAuthorizedFlight`), Web Crypto key handling, cross-tab navigation (`Mission Control`, `Flight Recorder`, `Verification`), Focus Mode, and live offscreen `inert` isolation. |
| 3D Digital Twin | `app/drone/FlightScene.jsx` | Mounts a single persistent `THREE.WebGLRenderer` canvas (`#090C12` Blacksite Studio bay), loads `/models/delivery-drone.glb`, pauses hidden tabs, drives rotor wash and conditional parcel release (`!isGated \|\| isReleased`) from `Cargo_Parcel`, and exposes 4 manual camera perspectives (`overview`, `tracking`, `topdown`, `delivery`). |
| Camera Evidence Viewer | `app/drone/CameraEvidence.jsx` | Renders `512 × 512` approach frames with Pad B drop-zone overlays, `EfficientDet-Lite0` detection bounding boxes, SHA-256 copy controls, and an accessible `<dialog>` lightbox with focus restoration. |
| TRACE Flight Recorder | `app/drone/FlightRecorder.jsx` | Displays mission summary metrics, a staggered 3-lane event `Chronograph`, synchronized `Black Box Ledger`, selected-event cryptographic inspector (5- or 7-record checkpoint awareness & verified receipt links), concealed decryption key drawer, `.aran` export, and 1-byte tamper self-test (`Test integrity`). |
| Published Verification | `app/drone/VerificationPanel.jsx` | Provides interactive `Reactive Coordination` node selection (`Base Sepolia`, `Unichain Sepolia`, `Reactive Lasna`), consolidated contract spec inspector, unified `.aran` / `.aegis` / `.rotorwitness` / `.json` / hex key intake ledger, and separated proof vs. safety-rule outcome rendering. |
| Shared Pure State & Helpers | `lib/blackbox/mission-state.mjs`, `lib/blackbox/recorder-helpers.mjs`, `lib/blackbox/verification-helpers.mjs`, `lib/blackbox/takeoff.mjs` | Framework-agnostic selectors, launch proof validation, formatting helpers, and client-side schema checks covered directly by `node --test`. |

## Mission Lifecycle (`railPhase`)

`DroneConsole` keeps one WebGL canvas mounted and computes `railPhase` via `resolveRailPhase()` in `lib/blackbox/mission-state.mjs`:

1. **`READY`**: Displays **Flight Manifest** with Base Sepolia wallet status (`Connect wallet`), the two gated scenarios (`01 Drop zone clear`, `02 Someone inside the drop zone`), `Pad A → Pad B → Pad A` route summary, and the primary **`Verify receipts & launch`** button (disabled until a Base Sepolia wallet is connected). Reopening after a completed mission retains the prior record in **Flight Recorder**.
2. **`EVIDENCE_PROCESSING` (`waiting = true` — PREFLIGHT)**: Keeps the simulator **grounded at Pad A** while `POST /api/blackbox/release` executes Base `ReleaseGate.requestRelease`, local Python `EfficientDet-Lite0` inference, Base `ReleaseGate.attest`, Reactive Lasna `ReleasePolicy.react`, and Base callback `ReleaseGate.resolveRelease`. Denied, expired, or unavailable responses move immediately to **`ERROR`** (`Aircraft: Grounded at Pad A`, `Parcel: Held aboard`) while displaying confirmed receipt links.
3. **`FLIGHT_ACTIVE`**: Entered only after `verifyLaunchProof()` and operator wallet continuity succeed. Retracts configuration, shows top-right `Telemetry` (`Elapsed / Planned`, `Cargo`, `Destination`, `Expectation`) and the full-width 5-stage bottom timeline (`Takeoff`, `Outbound`, `Delivery`, `Return`, `Landing`). At Pad B (`t >= 0.5`), if wallet and allowance remain valid (`releaseDisposition()`), `Cargo_Parcel` detaches onto Pad B.
4. **`EVIDENCE_PROCESSING` (`waiting = false` — SEALING)** → **`RESULT_AVAILABLE`**: After touchdown at Pad A, `sealAuthorizedFlight()` signs 7 hash-linked ECDSA records (`aran-release-v2`) with an ephemeral browser recorder wallet, encrypts `flight.aran` (`AES-256-GCM`), displays the Base Sepolia authorization result alongside confirmed testnet links, and enables `.aran` export and `Test integrity`.

## Design System & Motion

All visual styling lives in `app/drone/drone.css` using **Obsidian Aerospace** semantic tokens:
- **Canvas & Surfaces**: `#090B0F` canvas, `#11151B` panel surface, `#191F28` elevated card, `#232D3B` hover surface, hairline borders `#29313D` / `#3D4858`.
- **Accents & Status**: `#9DBBFF` interactive blue, `#6FD6AE` verified/clear emerald, `#E8BC76` human review amber, `#F28B8B` breach/error red.
- **Restrained Motion**: Explicit property transitions (`--motion-press: 80ms`, `--motion-hover: 120ms`, `--motion-select: 150ms`, `--motion-nav: 200ms`, `--motion-panel: 200ms`) with `cubic-bezier(0.23, 1, 0.32, 1)` and consolidated `@media (prefers-reduced-motion: reduce)` fallbacks.

## Self-Hosted Fonts & Asset Attribution

- **Fonts** (`app/fonts/`, loaded offline via `next/font/local`, zero runtime CDN requests):
  - `Bricolage Grotesque` (400–800) — SIL Open Font License 1.1 (`app/fonts/OFL-bricolage-grotesque.txt`).
  - `B612` & `B612 Mono` (400, 700) — SIL Open Font License 1.1 (`app/fonts/OFL-b612.txt`).
- **3D Model** (`public/models/delivery-drone.glb`):
  - *"Delivery Drone"* by `vinish.dev`, licensed under **CC BY 4.0**. Modified for Aran to extract `Cargo_Parcel` as an independently toggleable node (`public/models/LICENSE-delivery-drone.txt`).

## Authorization & Verification Boundaries

- **Release Authorization (`/api/blackbox/release`)**: Loopback-only, opt-in (`ARAN_ENABLE_RELEASE=1`) server endpoint reading local gitignored `release-deployment.json` and role keystores to submit `ReleaseGate` transactions on Base Sepolia and await `ReleasePolicy` evaluation on Reactive Lasna. Post-flight `.aran` export seals the mission timeline locally.
- **Published Incident Verification (`VerificationPanel` → `verifyImport`)**: Accepts user-supplied encrypted records (`.aran` / `.aegis` / `.rotorwitness`), `proof.json`, `deployment.json`, and the 256-bit AES-GCM decryption key (held strictly in browser memory). It calls `verifyPublishedFlight()` in `lib/blackbox/chain.mjs` against public Base Sepolia (`84532`), Unichain Sepolia (`1301`), and Reactive Lasna (`5318007`) RPCs (`NEXT_PUBLIC_*_RPC_URL` optional overrides) and separates receipt/custody integrity from the evaluated safety-rule verdict.
