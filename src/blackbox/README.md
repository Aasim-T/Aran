# AEGIS drone black box

AEGIS records a simulated delivery and publishes a verdict for one rule. It checks whether a package was released while a person was detected in the marked drop zone. The black box records evidence and does not control the simulated aircraft.

## Local demo

Install Python 3.11 or 3.12, Node 22+, and the frontend dependencies. From the repository root, run these PowerShell commands.

```powershell
Set-Location frontend
npm ci
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r scripts/requirements-blackbox.txt
curl.exe -fL https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite -o efficientdet_lite0.tflite
$env:AEGIS_PYTHON = (Resolve-Path .venv/Scripts/python.exe).Path
$env:AEGIS_VISION_MODEL = (Resolve-Path efficientdet_lite0.tflite).Path
npm run dev
```

Open `http://127.0.0.1:3000/drone`. Run the clear, occupied, and missing-observer scenarios. The Python worker runs EfficientDet-Lite0 on the exact PNG displayed in the console. The occupied image includes a public-domain NASA photograph composited into the simulated camera view. These fixtures demonstrate inference and are unsuitable for assessing accuracy in flight.

The local console signs the five flight records with a browser-local demo wallet, encrypts the packet, and verifies it against local checkpoints. **Test one-byte tampering** changes a copy and checks it against the original seal. The on-chain verifier accepts the four-part handoff described below.

## Testnet deployment

From the repository root, install the pinned Reactive Omni dependency described in the root README and run `forge build`. Run all remaining Node commands from `frontend`.

| Role | Chain | Purpose |
| --- | --- | --- |
| Deployer | Base Sepolia, Unichain Sepolia, Lasna | Deploy and configure three contracts |
| Recorder | Base Sepolia | Open, checkpoint, and seal the flight |
| Observer | Unichain Sepolia | Keep a second copy and sign the release report |
| Model | Unichain Sepolia | Run and attest vision inference |
| Reviewer | Base Sepolia | Open a case for the sealed flight |

Set the distinct addresses in `AEGIS_RECORDER_ADDRESS`, `AEGIS_REVIEWER_ADDRESS`, `AEGIS_OBSERVER_ADDRESS`, and `AEGIS_MODEL_ADDRESS`. Each actor sets only their own `AEGIS_<ROLE>_KEYSTORE` and `AEGIS_<ROLE>_PASSWORD_FILE` to local file paths. Use testnet accounts. The CLI uses public RPC defaults. Override them with `BASE_RPC_URL`, `UNICHAIN_RPC_URL`, and `LASNA_RPC_URL` where needed. Fund the deployer and role wallets. Set `AEGIS_LASNA_FUND_WEI` and `AEGIS_BASE_FUND_WEI` to fund the judge and callback at deployment. For debt and reserve checks or further funding, use the [Reactive debugging guide](https://dev.reactive.network/debugging).

```powershell
node scripts/blackbox.mjs deploy
node scripts/blackbox.mjs record blackbox-runs/occupied occupied
node scripts/blackbox.mjs observe blackbox-runs/occupied released
node scripts/blackbox.mjs vision blackbox-runs/occupied
node scripts/blackbox.mjs case blackbox-runs/occupied
node scripts/blackbox.mjs proof blackbox-runs/occupied
```

The recorder seals a short simulated flight with a checkpoint after one 15-second interval and a final checkpoint at close. To exercise separate custody, give the observer a copy of `flight.aegis` and the initial `proof.json`, plus the key through a separate channel. The observer locally verifies its copy and supplies their own observation. The model worker can use its own copy. Bring `vision.json` back to the proof directory. The proof command discovers the reports and receipts from the chains and includes only inputs accepted by Lasna. For a companion clear case use scene `clear`. For missing evidence, skip the observer action and wait for the 90-second Lasna window and the next Cron tick. The proof command prints the receipt hashes and verification outcome.

To verify in the browser, supply `flight.aegis`, the completed `proof.json`, the independently obtained trusted `blackbox-deployment.json`, and the key from `key.txt`. The trusted manifest defines the expected contracts. The browser queries their public testnet receipts and locally checks the anchored ciphertext, signatures, ordered records, frame, checkpoints, and verdict. Set the matching `NEXT_PUBLIC_BASE_RPC_URL`, `NEXT_PUBLIC_UNICHAIN_RPC_URL`, or `NEXT_PUBLIC_LASNA_RPC_URL` at build time when a public RPC does not serve browser requests. Browser RPC endpoints must be public.

## Verification and limits

- From the repo root, run `forge test -vv`. From `frontend`, run `node --test lib/blackbox/evidence.test.mjs` and `npm run build`.
- Use the case ID and linked Base, Unichain, and Lasna receipts in the submission. Measure observed latency and check callback debt during the live run. A pending callback can be retried with the Lasna deployer through `FlightJudge.retryVerdict(bytes32)` after resolving its funding issue.
- Signed records establish provenance and consistency with the seal. A witness receipt attests that a copy was checked when signed. Ongoing availability depends on evidence custodians retaining the encrypted copy and the investigator obtaining the key. The contract verdict applies only to the stated rule.
- Architecture reference: [SkyProof](https://github.com/mithileshofficial06/skyproof). Occupied test frame source: [NASA Eileen Collins photograph via scikit-image](https://scikit-image.org/docs/stable/api/skimage.data.html#skimage.data.astronaut).
