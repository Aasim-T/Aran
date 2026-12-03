# Aran Frontend Architecture

This document describes the frontend implementation under `frontend/` (`Next.js 16` App Router, React 19, Three.js). Smart-contract verification rules, deployment scripts, and local vision setup are documented in [src/blackbox/README.md](../src/blackbox/README.md).

## Component Responsibilities

| Module | Path | Responsibility |
| --- | --- | --- |
| Root Layout | `app/layout.jsx` | Configures self-hosted `next/font/local` typography (`Bricolage Grotesque`, `B612`, `B612 Mono`), page metadata, and [drone.css](app/drone/drone.css). |
| Mission Workspace Controller | `app/drone/DroneConsole.jsx` | Owns mission lifecycle state, local simulation sealing (`evidence.mjs`), Web Crypto key handling, cross-tab navigation (`Mission Control`, `Flight Recorder`, `Verification`), Focus Mode, and live offscreen `inert` isolation. |
| 3D Digital Twin | `app/drone/FlightScene.jsx` | Mounts a single persistent `THREE.WebGLRenderer` canvas (`#090C12` Blacksite Studio bay), loads `/models/delivery-drone.glb`, drives rotor wash and parcel attachment/release from `Cargo_Parcel`, and exposes 4 manual camera perspectives (`overview`, `tracking`, `topdown`, `delivery`). |
| Camera Evidence Viewer | `app/drone/CameraEvidence.jsx` | Renders `512 × 512` approach frames with drop-zone overlays, detection bounding boxes, SHA-256 copy controls, and an accessible `<dialog>` lightbox with trigger focus restoration. |
| TRACE Flight Recorder | `app/drone/FlightRecorder.jsx` | Displays mission summary metrics, a staggered multi-lane event `Chronograph`, synchronized `Black Box Ledger`, selected-event cryptographic inspector, concealed decryption key drawer, encrypted export (`.aran`), and 1-byte tamper self-test. |
| Published Verification | `app/drone/VerificationPanel.jsx` | Provides interactive `Reactive Coordination` node selection (`Base Sepolia`, `Unichain Sepolia`, `Reactive Lasna`), consolidated contract spec inspector, unified `.aran` / `.aegis` / `.json` / hex key intake ledger, and separated proof vs safety-rule outcome rendering. |
| Shared Pure State & Validation Modules | `lib/blackbox/mission-state.mjs`, `lib/blackbox/recorder-helpers.mjs`, `lib/blackbox/verification-helpers.mjs` | Framework-agnostic selectors, formatting helpers, and client-side schema checks shared cleanly with `node --test` regression suites. |

## Mission Lifecycle (`railPhase`)

`DroneConsole` keeps one WebGL canvas mounted and computes `railPhase` via `resolveRailPhase()` in `lib/blackbox/mission-state.mjs`:

1. **`READY`**: Displays the `Cartridge Manifest` (`01` Clear drop zone, `02` Person in drop zone, `03` Missing observer report) plus `Pad A → Pad B → Pad A` route summary and primary `Initiate flight` trigger. When reopened after a completed run (`showConfig = true`), retains the prior sealed record in `Flight Recorder`.
2. **`FLIGHT_ACTIVE`**: Retracts configuration, shows top-right `Telemetry` (`Elapsed / Planned`, `Cargo`, `Destination`, `Expectation`) and the full-width 5-stage bottom timeline (`Takeoff`, `Outbound`, `Delivery`, `Return`, `Landing`). At `progress >= 0.5` (`Pad B`), `Cargo_Parcel` detaches onto Pad B and cargo state switches to `Released at Pad B`.
3. **`EVIDENCE_PROCESSING`**: Transitions after Pad A touchdown while computing browser-local ECDSA event signatures (`sealing`), calling `/api/blackbox/infer` (`inferring`), verifying the AES-256-GCM envelope (`verifying`), and evaluating `evaluateEvidence()`.
4. **`RESULT_AVAILABLE` / `ERROR`**: Displays the local rule outcome (`Rule breach`, `No breach found under this rule`, or `Human review required`), camera frame evidence, custody actions (`Download flight record`, `Inspect timeline`, `Test integrity`, `Local decryption key`), or actionable failure recovery (`Retry mission`, `Change scenario`).

## Design System & Motion

All visual styling lives in `app/drone/drone.css` using **Obsidian Aerospace** semantic tokens:
- **Canvas & Surfaces**: `#090B0F` canvas, `#11151B` panel surface, `#191F28` elevated card, `#232D3B` hover surface, hairline borders `#29313D` / `#3D4858`.
- **Accents & Status**: `#9DBBFF` interactive blue, `#6FD6AE` verified/clear emerald, `#E8BC76` human review amber, `#F28B8B` breach/error red.
- **Restrained Motion**: Explicit property transitions (`--motion-press: 80ms`, `--motion-hover: 120ms`, `--motion-select: 150ms`, `--motion-nav: 200ms`, `--motion-panel: 200ms`) with `cubic-bezier(0.23, 1, 0.32, 1)` and consolidated `@media (prefers-reduced-motion: reduce)` fallbacks.

## Self-Hosted Fonts & Asset Attribution

- **Fonts** (`app/fonts/`, loaded offline via `next/font/local`, zero runtime CDN requests):
  - `Bricolage Grotesque` (400–800) — SIL Open Font License (`app/fonts/OFL-bricolage-grotesque.txt`).
  - `B612` & `B612 Mono` (400, 700) — SIL Open Font License (`app/fonts/OFL-b612.txt`).
- **3D Model** (`public/models/delivery-drone.glb`):
  - *"Delivery Drone"* by `vinish.dev`, licensed under **CC BY 4.0**. Modified for Aran to extract `Cargo_Parcel` as an independently toggleable node (`public/models/LICENSE-delivery-drone.txt`).

## Verification Integration Boundaries

- **Local Simulation vs On-Chain Proof**: Simulated browser missions sign events using an ephemeral browser wallet and evaluate locally via `/api/blackbox/infer` + `evaluateEvidence()`. They are always labeled `Local simulation` and **never** alter smart contract state.
- **Public Verification (`VerificationPanel` → `verifyImport`)**: Accepts user-supplied encrypted records (`.aran` / `.aegis`), `proof.json`, `deployment.json`, and the 256-bit AES-GCM decryption key (held strictly in memory). It calls `verifyPublishedFlight()` in `lib/blackbox/chain.mjs` against public Base Sepolia (`84532`), Unichain Sepolia (`1301`), and Reactive Lasna (`5318007`) RPCs (`NEXT_PUBLIC_*_RPC_URL` optional overrides) and separates proof/receipt integrity from the evaluated safety-rule verdict.
