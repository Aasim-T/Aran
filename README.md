# AEGIS · Drone black box

AEGIS reconstructs a simulated delivery from signed flight records, a camera frame, and an observer report. It checks one rule: was a package released while a person was detected in the drop zone?

## Run the recorder

Follow the [local setup instructions](src/blackbox/README.md#local-demo) to install the pinned vision model and start the app. Open the homepage, select a scenario, and run a flight. Inspect the timeline, download the encrypted record, or change one byte in a copy to test its seal.

## Verify published evidence

The browser can also verify an encrypted packet against a trusted deployment manifest and public receipts. Base Sepolia stores checkpoints and the final verdict, Unichain Sepolia receives observer and model reports, and Reactive Lasna correlates the evidence. The local simulator works independently of these networks. A live cross-chain callback still needs end-to-end verification.

## Build and test

From the repository root, install the pinned Reactive library and run the contract tests.

```sh
git clone https://github.com/Reactive-Network/reactive-lib-omni.git lib/reactive-lib-omni
git -C lib/reactive-lib-omni checkout 3ade0dcf1d27e67e5783ef807e73a1b9e0c0cce8
forge test -vv
```

From `frontend`, run `npm ci`, `node --test lib/blackbox/evidence.test.mjs`, and `npm run build`. See the [black-box guide](src/blackbox/README.md) for model setup, testnet roles, and the evidence handoff.
