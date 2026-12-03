# Aran deployment and continuous testing workers

These local Node.js workers are tools for a Codex/ChatGPT-assisted workflow. They run deterministic commands and report results. They require no OpenAI API key and do not create hosted ChatGPT bots or run an autonomous model.

## Run on this Windows machine

In PowerShell:

```powershell
Set-Location 'C:\Users\Administrator\Desktop\New folder (2)\Aegis\frontend'
$env:ARAN_FORGE = 'C:/Users/Administrator/Documents/Codex/2026-11-20/ho/work/drone-tools/node_modules/@foundry-rs/forge-win32-amd64/bin/forge.exe'
npm run bot:test
npm run bot:watch
```

The watcher runs a complete test cycle when source changes, including changes made during a previous cycle. It watches Solidity, evidence code, worker scripts, frontend code, fixtures and package manifests. It runs contract and Node regression tests. Use `npm run bot:test -- --build` for the production build as well. Use Ctrl+C to stop a foreground watcher.

## Deployment worker

```powershell
npm run bot:deploy -- --check
npm run bot:deploy -- --broadcast
```

The default is a read-only network preflight. Broadcast runs fresh tests, verifies testnet chain IDs, checks public signer addresses, estimates deployment gas with a buffer, and invokes the existing deployment CLI. An existing completed manifest is checked against deployed configuration. The worker accepts only Base Sepolia, Unichain Sepolia and Reactive Lasna.

Wallet files default to the existing `$env:LOCALAPPDATA/AEGIS-testnet-wallets` directory. Its historical folder name preserves existing key custody. Override the directory with `ARAN_WALLET_DIR`, or set the documented per-role `ARAN_*_KEYSTORE` and `ARAN_*_PASSWORD_FILE` paths. Never paste passwords or private keys into chat.

Default contract funding is 1 lREACT for the judge and 0.01 Base Sepolia ETH for the registry, in addition to gas. Override with `ARAN_LASNA_FUND_WEI` and `ARAN_BASE_FUND_WEI`. Gas estimates include a margin; actual fees may differ. The four evidence-role wallets need funding separately before the flight workflow.

A local `.bots/deploy.lock` prevents two deployment workers from running together. A `.bots/broadcast.started` marker persists if a broadcast fails. Before removing either stale marker, verify no deployment process is running and reconcile the deployer's transactions, receipts, nonces, and any pending manifest. A timeout does not prove a transaction was never broadcast. These files are ignored by Git.

## Extreme Programming cycle

1. Describe one expected behavior and its acceptance criterion.
2. For a bug, add a regression test that reproduces the failure.
3. Make the smallest change that satisfies it.
4. Let the test worker rerun and inspect failures.
5. Review the change with the deployment agent before broadcasting.
6. Run preflight, deploy, then verify an actual cross-chain case and its receipts.

Useful agent instructions:

**Deployment agent:** Run the deployment worker in check mode. Diagnose failures from actual output. After funding and deployment authorization, broadcast and verify the deployed configuration. Record public addresses and transaction receipts. Stop for ambiguous transaction status and reconcile receipts before retrying.

**Testing agent:** Run the watcher, inspect failures, reproduce one failing behavior at a time, add a regression test when needed, and make focused fixes. Report which checks ran and distinguish local mocks from live cross-chain proof. Recheck after each change.

Local passing tests establish contract and evidence behavior. Live subscription ingestion, cron delivery and callback execution still require a funded end-to-end flight.

## Background watcher started for this session

The current watcher writes `frontend/.bots/testing.log` and `frontend/.bots/testing-errors.log`. Its process ID is recorded in `frontend/.bots/testing.pid`. It stays active while that process is running and does not restart automatically after reboot.

To stop it safely, use PowerShell from the frontend directory:

```powershell
$watcherPid = [int](Get-Content .bots/testing.pid)
$watcherProcess = Get-CimInstance Win32_Process -Filter "ProcessId = $watcherPid"
if ($watcherProcess.CommandLine -like '*test-bot.mjs*--watch*') {
    Stop-Process -Id $watcherPid
}
```
