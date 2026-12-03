# Contract review — 2026-11-29 (with 2026-12-03 deployment update)

Scope of the `2026-11-29` review: `FlightRegistry`, `FlightEvidence`, `FlightJudge`, the vendored Reactive Omni base contracts, and `frontend/scripts/blackbox.mjs`. This is an engineering review and local regression verification, not an independent third-party security audit.

## Result (`2026-11-29`)

No blocking Solidity defect was identified within the single-case, trusted-attester prototype design. No production Solidity changes were made during that review; ten regression tests were added to `src/test/BlackBox.t.sol`.

- Foundry: `17` tests passed, including `256` fuzz runs for vision/release decisions. *(Later extended on `2026-12-02` with `6` release-gate tests in `src/test/ReleaseAuthorization.t.sol` covering `ReleaseGate` and `ReleasePolicy`.)*
- Evidence verification: `5` Node tests passed initially (`38` total JavaScript tests now pass across frontend, evidence, takeoff, and worker suites).
- Build: production contracts compile with Solidity `0.8.29` and fit EVM deployment size limits.
- Access checks: recorder, reviewer, observer, model signer, Reactive system caller, callback proxy, callback sender, configuration owner and retry owner.
- State checks: checkpoint continuity, sealed-flight immutability, duplicate evidence, single active case, finality, malformed events, wrong chains/emitters/actions, late evidence, exact timeout boundary and callback retries.
- Official Reactive documentation matches `onlySystem` and `requestCallbackV_1_0` usage and the Base callback proxy (`0x476F44b11F5C942c58f4c8E3d0300E5710743585`) configured in `chain.mjs`. Read-only RPC checks confirmed bytecode at that proxy and the Lasna system contract (`0x8888888888888888888888888888888888888888`).

## Known boundaries

The observer and model are trusted attesters. Distinct addresses do not establish independent ownership. On-chain authentication does not prove real-world sensor truth or model correctness. `FlightJudge` evaluates reported release vs. person detection after a flight; `ReleaseGate` / `ReleasePolicy` gate simulated pre-release authorization within a `90`-second expiry window (`WINDOW = 90`). Neither controls physical UAV flight hardware.

Only one case is active at a time in `FlightRegistry` / `FlightJudge`. Callback delivery failure blocks the registry from accepting another case until delivery is retried successfully (`retryVerdict`, owner-only). Identical delivered callback retries are harmless; already-finalized verdicts cannot change.

The 90-second evidence window starts when Reactive processes `CaseOpened`, not at flight time. Delayed or missing evidence produces `Review`. Timing depends on chain timestamps and cron/event delivery. Local mock tests cannot prove live subscription ingestion, cron scheduling or callback delivery; those require funded cross-chain execution.

Build lint warnings reviewed: `block.timestamp` comparisons intentionally enforce the `90`-second window; the `uint8` finding cast is preceded by a `1..3` range check.

## Deployment status — Post-review live testnet update (`2026-12-03`)

- **Historical baseline (`2026-11-29`)**: Not yet deployed; wallet `0xdf951e7006d7c0607d8b237921a085db8d431624` had zero balance across all three testnets.
- **Confirmed live deployment (`2026-12-02` – `2026-12-03`)**: Wallet `0xdf951E7006d7c0607d8b237921a085db8d431624` was subsequently funded and deployed all five contracts with `0 wei` remaining Reactive debt verified via read-only RPC queries:
  - `FlightJudge` (Reactive Lasna `5318007`): `0xf8742fC4aD9966Fe2f916C70dD4F34082E31aF5b` (tx `0xd9a0a4c864c331669b21604e205b3a253f43c8a883994c381adf41b78268f8d6`)
  - `FlightRegistry` (Base Sepolia `84532`): `0xf8742fC4aD9966Fe2f916C70dD4F34082E31aF5b` (tx `0xf1a7c5eb6b4fb71ca998b1cc11c51602bac5d67eadd518946d2563c77daa9b7b`)
  - `FlightEvidence` (Unichain Sepolia `1301`): `0xf8742fC4aD9966Fe2f916C70dD4F34082E31aF5b` (tx `0x16db073441acbb07e445714607edcdba882f98681b1fdbe9a14536cfd8af8412`)
  - `ReleasePolicy` (Reactive Lasna `5318007`): `0x9fb650985AEDE8DC62c9C13083EF231d3EfA3C17` (tx `0x3a8053befab2cf46fe1ecbaa557e572e51b719ad1da355d6d21a6c9ff72b8c88`)
  - `ReleaseGate` (Base Sepolia `84532`): `0xe05533f06559B7dE85a70F3B4cf5dd907598e26F` (tx `0xf97cb2d28e2034104713661985829378ff17402635d8455e70bc6f66f30eea62`)
- **Live cross-chain transactions observed**: Both `ALLOW` and `DENY` `ReleaseGate` callbacks (`0xac481b...ca32`, `0x174afe...a839`) and four black-box verdict callbacks (`0x23e6e7...6ac6`, `0x42ea9a...af68`, Cron timeout `0x85f1e2...8692`, and Dec 3 run `0x718fea...b7f6`) executed cleanly on live testnets. Secondary branches (`NoRelease`, `MismatchedEvidence`, `UncertainVision`, pre-callback window expiration) are covered in local Foundry unit tests (`src/test/`) rather than live testnet transactions.

References:
- https://dev.reactive.network/reactive-contracts
- https://dev.reactive.network/origins-and-destinations
- https://dev.reactive.network/debugging
