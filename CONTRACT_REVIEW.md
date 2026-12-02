# Contract review — 2026-11-29

Scope: FlightRegistry, FlightEvidence, FlightJudge, the vendored Reactive Omni base contracts, and frontend/scripts/blackbox.mjs. This is an engineering review and local regression verification, not an independent security audit.

## Result

No blocking Solidity defect was identified within the current single-case, trusted-attester prototype design. No production Solidity changes were made. Added ten regression tests to src/test/BlackBox.t.sol.

- Foundry: 17 tests passed, including 256 fuzz runs for vision/release decisions.
- Evidence verification: 5 Node tests passed, including ciphertext tampering, signature/record integrity, and Solidity/browser digest parity.
- Build: all three production contracts compile with Solidity 0.8.29 and fit EVM deployment size limits.
- Access checks: recorder, reviewer, observer, model signer, Reactive system caller, callback proxy, callback sender, configuration owner and retry owner.
- State checks: checkpoint continuity, sealed-flight immutability, duplicate evidence, single active case, finality, malformed events, wrong chains/emitters/actions, late evidence, exact timeout boundary and callback retries.
- Current official Reactive documentation matches onlySystem and requestCallbackV_1_0 usage and the Base callback proxy configured in chain.mjs. Read-only RPC checks found bytecode at that proxy and the Lasna system contract.

## Known boundaries

The observer and model are trusted attesters. Distinct addresses do not establish independent ownership. On-chain authentication does not prove real-world sensor truth or model correctness. The deployed rule detects a reported release with a person detected in the matching frame; it does not enforce a full autonomous delivery mission or pay compensation.

Only one case is active at a time. Callback delivery failure blocks the registry from accepting another case until delivery is retried successfully. retryVerdict exists and is owner-only. Identical delivered callback retries are harmless; already-finalized verdicts cannot change.

The 90-second evidence window starts when Reactive processes the case event, not at flight time. Delayed or missing evidence produces Review. Timing depends on chain timestamps and cron/event delivery. Local mock tests cannot prove live subscription ingestion, cron scheduling or callback delivery; these require the funded end-to-end testnet run.

Build lint warnings were reviewed: block.timestamp comparisons intentionally enforce the case window; the uint8 finding cast is preceded by a 1..3 range check.

## Deployment status

Not deployed during this review. The deployment wallet 0xdf951e7006d7c0607d8b237921a085db8d431624 returned zero balance on Base Sepolia, Unichain Sepolia and Reactive Lasna. Funding is required before broadcasting. No real-money networks or transfers were used.

References:
- https://dev.reactive.network/reactive-contracts
- https://dev.reactive.network/origins-and-destinations
- https://dev.reactive.network/debugging
