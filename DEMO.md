# Aran demo

Aran uses Reactive to authorize a simulated parcel release and independently verify incident evidence. The mission runs on staged camera frames. No physical aircraft is connected.

## Before recording

From the repository root, run these PowerShell commands with Node.js 22+ and Python 3.11 or 3.12:

```powershell
Set-Location frontend
npm ci
npm run setup:vision
$env:ARAN_ENABLE_RELEASE = '1'
npm run dev
```

The local signer service needs a trusted `release-deployment.json` and Aran's configured testnet recorder and model signers funded on Base Sepolia. See the [release runbook](src/blackbox/README.md#live-release-authorization) for setup. Open [Mission Control](http://127.0.0.1:3000/) (`/drone` redirects to `/`) in a browser with a wallet on Base Sepolia and choose **Connect wallet**. Aran's testnet signers submit the transactions. The connected browser wallet establishes the operator session. Keep wallet prompts, signer files, and the decryption key out of the recording.

Have the evidence files ready in `frontend/blackbox-runs/occupied-live-01/`. In the **Verification** workspace, the local files are `flight.aran` and `proof.json`. Use the independently obtained `frontend/blackbox-deployment.json` for the original incident deployment. Enter the demo decryption key from `key.txt` privately.

## Two and a half minute walkthrough

| Time | Show | Say |
| --- | --- | --- |
| 0:00–0:20 | **Mission Control** and the two drop-zone scenes. | “Aran has two jobs. Before a simulated delivery, it decides whether a parcel may be released. After an incident, a separate verifier checks what the signed records and public reports agree on.” |
| 0:20–0:55 | Choose **Drop zone clear** and click **Verify receipts & launch**. Show the confirmed receipts, the parcel placement, and the return to pad A. | “Base records the request and a fingerprint of this frame. The model reports what it sees. Reactive processes that report on Lasna and sends an allowance back to Base. The simulator requires an unexpired allowance to launch and checks it again before dropping the parcel.” |
| 0:55–1:25 | Choose **Someone inside the drop zone** and run again. Show the occupied fixture, the denial, and the grounded simulator. | “When a person is detected inside the drop zone, Reactive returns DENY. The drone stays grounded and the parcel is held. An expired request or an unavailable service also blocks launch.” |
| 1:25–2:10 | Open **Verification**, load the published occupied incident bundle, then select **Verify against testnets**. Show the result and its transaction trail. | “This is a separate recorded incident where the witness reported that the parcel was released. The verifier decrypts the packet locally and checks the flight signatures, checkpoint commitments, observer report, and Reactive verdict. Here the evidence supports Breach. In the opposite case the result was No Breach, and with a missing observer report it was Review.” |
| 2:10–2:30 | Show the locally signed allow mission in **Flight Recorder** (`TRACE`) and click **Test integrity** (`Modified copy rejected (1-byte tamper test)`), or cut to the explorer receipts if the local run is unavailable. | “The signed record detects changes to the evidence. It verifies what was recorded and who attested to it. The flight and camera scenes are simulations.” |

Run both missions before filming and allow for testnet wait time. Capture the **Flight Recorder** and tamper check after the allowed mission. Starting the occupied run or importing a published bundle clears the local flight in the console, so edit the captured recorder segment into the final cut.

## Verified traces and fallback

If a new transaction is delayed, show the saved receipt trail and say it is a previously verified testnet run. The two authorization results below were exercised through the local release API. The current browser interface should be rehearsed separately before recording.

| Case | Verified evidence |
| --- | --- |
| Clear-frame authorization | [Base request](https://sepolia.basescan.org/tx/0xefb8b69f14c54818b8491ba395bdf90587460860109db079d5848cf0a1b40b94) → [vision attestation](https://sepolia.basescan.org/tx/0xfa9edcf6b12a9255488cdd34e9c5cc2218562be65ac84c70252dd319e75c300f) → [Lasna decision](https://lasna.reactscan.net/tx/0x98e6fbcd6b090985aaa21d8c5e9c1c092e76ce1b9a76c791d9189ffe779ea949) → [ALLOW callback](https://sepolia.basescan.org/tx/0xac481bfb68d3857423903d18be8ab2f84576469738c71b94732d09c0378eca32) |
| Occupied-frame authorization | [Base request](https://sepolia.basescan.org/tx/0x5a37e00ba19e968ccde8dfdc4a15dbdb928ef234d4c9a7ab8784dd48609ae50a) → [vision attestation](https://sepolia.basescan.org/tx/0x322ed93479697d4235e0f105440e8bfc9e82ef20ae34dcf18ec125d6089ca0f1) → [Lasna decision](https://lasna.reactscan.net/tx/0xe9c81358e084d91c2030e83a5ac30a4e598ca68f7d4f578d178a20299b37540c) → [DENY callback](https://sepolia.basescan.org/tx/0x174afe353153e530135413f39fd17f59c175b93246da01634afd80bbe5bea839) |
| Independent black-box verdicts | [Breach](https://sepolia.basescan.org/tx/0x23e6e7323a799f578125dfa2cab25606d93b462d8a8e8cabab918d937a516ac6) · [No Breach](https://sepolia.basescan.org/tx/0x42ea9a4b4af88a3635260ea1b92449ed1231c8258c3880b788ad55eef4f3af68) · [Review](https://sepolia.basescan.org/tx/0x85f1e2893e82825d0ea2ee5cd27208d85c5af2fb256310b820e08df83cb88692) |

If the browser proof fails because an RPC is unavailable, show the same saved bundle from the frontend directory using:

```powershell
node scripts/blackbox.mjs proof blackbox-runs/occupied-live-01
```

The gated mission exports locally signed records with authorization receipt links. The **Verification** panel works with published incident bundles from the original black box. The two evidence formats are demonstrated separately.
