# Aran drone black box

Aran records a simulated delivery and publishes a verdict for one rule. It checks whether a package was released while a person was detected in the marked drop zone. The black box records evidence and does not control the simulated aircraft.

## Local demo

Install Python 3.11 or 3.12, Node 22+, and the frontend dependencies. From the repository root, run these PowerShell commands.

```powershell
Set-Location frontend
npm ci
npm run setup:vision
npm run dev
```

Open `http://127.0.0.1:3000/` (`/drone` redirects to `/`). Use **Verification** to inspect a published incident bundle. Follow [Live release authorization](#live-release-authorization) to run a new mission. The Python worker runs EfficientDet-Lite0 on the staged PNG shown in Mission Control. Detection boxes appear over the PNG as a separate UI layer. These fixtures demonstrate inference on simulated input.

For an authorized mission, the console signs flight records with a browser-local demo wallet, encrypts the packet, and verifies it against a local checkpoint. Clicking **Test integrity** changes one byte in an in-memory copy and checks it against the original seal (`Modified copy rejected`). The on-chain verifier accepts the original incident bundle, described below.

## Live release authorization

The console requires a connected Base Sepolia wallet and keeps the simulator grounded during preflight. It registers a request and the staged frame hash on Base Sepolia. The model submits a report for that request, then the console checks the matching Lasna decision and Base callback receipts. Only an unexpired allowance permits takeoff. The simulator rechecks the operator session and allowance before releasing the parcel. Denial, expiry, and unavailable receipts block takeoff.

The existing incident manifest supplies the recorder and model addresses. Fund both role wallets with Base Sepolia test ETH. Use the existing testnet wallet directory or provide the corresponding `ARAN_RECORDER_KEYSTORE`, `ARAN_RECORDER_PASSWORD_FILE`, `ARAN_MODEL_KEYSTORE`, and `ARAN_MODEL_PASSWORD_FILE` paths. For a fresh deployment, run `forge build` from the repository root and then run the following from `frontend`. The broadcast step needs a funded project deployer on Base Sepolia and Lasna. Skip deployment if you have a trusted `release-deployment.json`.

```powershell
node scripts/deploy-release.mjs --check
node scripts/deploy-release.mjs --broadcast
```

In the same frontend directory, enable transaction submission for the local demo:

```powershell
$env:ARAN_ENABLE_RELEASE = '1'
npm run dev
```

At `http://127.0.0.1:3000/`, click **Connect wallet** on Base Sepolia, select **Drop zone clear** or **Someone inside the drop zone**, and click **Verify receipts & launch**. Aran uses its configured testnet signers for the request and attestation. The endpoint requires the opt-in flag and a same-origin loopback request, so leave the flag disabled on hosted deployments. The signed mission export is local and includes links to public authorization receipts. The **Verification** workspace verifies incident bundles from the original on-chain recorder. See the [judge walkthrough](../../DEMO.md) for the demo order and previously verified receipts.

## Testnet deployment

From the repository root, install the pinned Reactive Omni dependency described in the root README and run `forge build`. Run all remaining Node commands from `frontend`.

| Role | Chain | Purpose |
| --- | --- | --- |
| Deployer | Base Sepolia, Unichain Sepolia, Lasna | Deploy and configure three contracts |
| Recorder | Base Sepolia | Open, checkpoint, and seal the flight |
| Observer | Unichain Sepolia | Keep a second copy and sign the release report |
| Model | Unichain Sepolia | Run and attest vision inference |
| Reviewer | Base Sepolia | Open a case for the sealed flight |

Set the distinct addresses in `ARAN_RECORDER_ADDRESS`, `ARAN_REVIEWER_ADDRESS`, `ARAN_OBSERVER_ADDRESS`, and `ARAN_MODEL_ADDRESS`. Each actor sets only their own `ARAN_<ROLE>_KEYSTORE` and `ARAN_<ROLE>_PASSWORD_FILE` to local file paths. Use testnet accounts. The CLI uses public RPC defaults. Override them with `BASE_RPC_URL`, `UNICHAIN_RPC_URL`, and `LASNA_RPC_URL` where needed. Fund the deployer and role wallets. Set `ARAN_LASNA_FUND_WEI` and `ARAN_BASE_FUND_WEI` to fund the judge and callback at deployment. For debt and reserve checks or further funding, use the [Reactive debugging guide](https://dev.reactive.network/debugging).

```powershell
node scripts/blackbox.mjs deploy
node scripts/blackbox.mjs record blackbox-runs/occupied occupied
node scripts/blackbox.mjs observe blackbox-runs/occupied released
node scripts/blackbox.mjs vision blackbox-runs/occupied
node scripts/blackbox.mjs case blackbox-runs/occupied
node scripts/blackbox.mjs proof blackbox-runs/occupied
```

The recorder seals a short simulated flight with a checkpoint after one 15-second interval and a final checkpoint at close. To exercise separate custody, give the observer a copy of `flight.aran` and the initial `proof.json`, plus the key through a separate channel. The observer locally verifies its copy and supplies their own observation. The model worker can use its own copy. Bring `vision.json` back to the proof directory. The proof command discovers the reports and receipts from the chains and includes only inputs accepted by Lasna. For a companion clear case use scene `clear`. For missing evidence, skip the observer action and wait for the 90-second Lasna window and the next Cron tick. The proof command prints the receipt hashes and verification outcome.

To verify in the browser, supply `flight.aran`, the completed `proof.json`, the independently obtained trusted `blackbox-deployment.json`, and the key from `key.txt`. The trusted manifest defines the expected contracts. The browser queries their public testnet receipts and locally checks the anchored ciphertext, signatures, ordered records, frame, checkpoints, and verdict. Set the matching `NEXT_PUBLIC_BASE_RPC_URL`, `NEXT_PUBLIC_UNICHAIN_RPC_URL`, or `NEXT_PUBLIC_LASNA_RPC_URL` at build time when a public RPC does not serve browser requests. Browser RPC endpoints must be public.

## Verification and limits

- From the repo root, run `forge test -vv`. From `frontend`, run `node --test lib/blackbox/evidence.test.mjs` and `npm run build`.
- Use the case ID and linked Base, Unichain, and Lasna receipts in the submission. Measure observed latency and check callback debt during the live run. A pending callback can be retried with the Lasna deployer through `FlightJudge.retryVerdict(bytes32)` after resolving its funding issue.
- Signed records establish provenance and consistency with the seal. A witness receipt attests that a copy was checked when signed. Ongoing availability depends on evidence custodians retaining the encrypted copy and the investigator obtaining the key. The contract verdict applies only to the stated rule.
- Architecture reference: [SkyProof](https://github.com/mithileshofficial06/skyproof).
