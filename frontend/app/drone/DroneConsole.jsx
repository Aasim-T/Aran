'use client';

import { useEffect, useRef, useState } from 'react';
import AranLogo from './AranLogo';
import CameraEvidence from './CameraEvidence';
import FlightRecorder from './FlightRecorder';
import VerificationPanel from './VerificationPanel';
import FlightScene, { FLIGHT_DURATION } from './FlightScene';
import { Wallet, ZeroHash, hexlify, randomBytes } from 'ethers';
import {
  addRecord, encryptFlight, flightDocument, outcomes, reasons, sha256, verifyPacket,
} from '../../lib/blackbox/evidence.mjs';
import { releaseDisposition } from '../../lib/blackbox/release.mjs';
import { verifyPublishedFlight } from '../../lib/blackbox/chain.mjs';
import { readOperatorWallet, releaseProofLinks, verifyLaunchProof } from '../../lib/blackbox/takeoff.mjs';

const followUp = {
  1: 'Flag the incident and preserve the evidence. For the next simulated run, hold the package while the zone is occupied.',
  2: 'Close the case under this rule and retain the verified record.',
  3: 'Send the case for manual review. Request any missing reports before drawing a conclusion.',
};
const scenarios = {
  clear: 'Drop zone clear',
  occupied: 'Someone inside the drop zone',
};
const authorizationLabels = {
  allowed: 'Allowed on Base Sepolia',
  denied: 'Denied on Base Sepolia',
  expired: 'Authorization expired',
  unavailable: 'Authorization unavailable',
};

function download(filename, blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function sealAuthorizedFlight({flightId, frame, frameBytes, authorization, links, wait, checkWallet, onDisposition}) {
  const recorder = Wallet.createRandom();
  const records = [];
  const sign = (kind, value) => addRecord(records, recorder, flightId, kind, value, Date.now(), 'aran-release-v2');
  await sign('Flight started', 'Simulated parcel delivery');
  await wait();
  await sign('Camera captured', frame);
  await sign('Drop intended', flightId);
  let walletPresent;
  try { await checkWallet(); walletPresent = true; } catch { walletPresent = false; }
  const decision = releaseDisposition(walletPresent ? authorization : {status: 'unavailable'}, Math.floor(Date.now() / 1000));
  onDisposition(decision);
  await sign('Vision reported', authorization.vision);
  await sign('Release authorization', {requestId: flightId, status: decision.status, expiresAt: authorization.expiresAt, links});
  await sign('Actuator observed', decision);
  await wait();
  await sign('Flight closed', true);
  const head = records.at(-1).hash;
  const encrypted = await encryptFlight(flightDocument(flightId, recorder.address, frameBytes, records));
  const anchor = {flightId, recorder: recorder.address, frame, head, bundle: encrypted.packetHash,
    checkpoints: [{count: records.length, previous: ZeroHash, head}]};
  return { ...encrypted, anchor, vision: authorization.vision, decision, records, links };
}


export default function DroneConsole() {
  const [activeTab, setActiveTab] = useState('mission');
  const recordedScenario = useRef('');
  const [flight, setFlight] = useState(null);
  const [imported, setImported] = useState(null);
  const [key, setKey] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [operation, setOperation] = useState('record');
  const [busy, setBusy] = useState(false);
  const [frameUrl, setFrameUrl] = useState('');
  const [flightRun, setFlightRun] = useState(0);
  const [landed, setLanded] = useState(false);
  const [scenario, setScenario] = useState('clear');
  const [gated, setGated] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [decision, setDecision] = useState(null);
  const [operator, setOperator] = useState('');
  const [walletMessage, setWalletMessage] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [proofLinks, setProofLinks] = useState([]);
  const walletEpoch = useRef(0);
  const inProgress = useRef(false);

  useEffect(() => {
    const provider = window.ethereum;
    if (!provider?.on) return;
    const reset = () => {
      walletEpoch.current += 1;
      setOperator('');
      setWalletMessage('Wallet or network changed. Reconnect on Base Sepolia.');
    };
    const events = ['accountsChanged', 'chainChanged', 'disconnect'];
    events.forEach(event => provider.on(event, reset));
    return () => events.forEach(event => provider.removeListener?.(event, reset));
  }, []);

  async function connectWallet() {
    setConnecting(true);
    setWalletMessage('');
    setOperator('');
    try {
      const provider = window.ethereum;
      if (!provider?.request) throw new Error('Open Aran in a browser with an Ethereum wallet.');
      await provider.request({method: 'eth_requestAccounts'});
      const epoch = walletEpoch.current;
      const address = await readOperatorWallet(provider);
      if (epoch !== walletEpoch.current) throw new Error('Wallet changed. Reconnect on Base Sepolia.');
      setOperator(address);
      setWalletMessage('Base Sepolia wallet connected.');
    } catch (error) {
      setWalletMessage(error.message || 'Wallet connection was not completed.');
    } finally {
      setConnecting(false);
    }
  }


  const result = imported ?? flight;
  const showFrame = Boolean(frameUrl);

  async function run() {
    if (inProgress.current || busy || !operator) return;
    inProgress.current = true;
    const provider = window.ethereum;
    const epoch = walletEpoch.current;
    const checkWallet = async () => {
      const current = await readOperatorWallet(provider);
      if (current !== operator || epoch !== walletEpoch.current) throw new Error('Wallet changed during the mission.');
    };
    setOperation('record');
    setBusy(true);
    setFlightRun(0);
    setError('');
    setFlight(null);
    setProofLinks([]);
    setStatus('Preflight: checking the wallet and fetching confirmed receipts. Drone grounded.');
    setLanded(false);
    setWaiting(false);
    setDecision(null);
    setGated(true);
    setImported(null);
    if (frameUrl) URL.revokeObjectURL(frameUrl);
    setFrameUrl('');
    try {
      await checkWallet();
      const image = await fetch('/blackbox/' + scenario + '.png');
      if (!image.ok) throw new Error('The simulated camera frame could not load.');
      const frameBytes = new Uint8Array(await image.arrayBuffer());
      const frame = await sha256(frameBytes);
      const flightId = hexlify(randomBytes(32));
      setFrameUrl(URL.createObjectURL(new Blob([frameBytes], {type: 'image/png'})));
      setWaiting(true);
      await checkWallet();
      const response = await fetch('/api/blackbox/release', {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({requestId: flightId, scene: scenario, frame}),
        signal: AbortSignal.timeout(110000),
      });
      if (!response.ok) throw new Error('Testnet authorization service is unavailable. Check the local deployment setup.');
      const authorization = await response.json();
      if (authorization?.status === 'denied') {
        setProofLinks(releaseProofLinks(authorization, flightId, frame));
        setDecision(releaseDisposition(authorization, Math.floor(Date.now() / 1000)));
        throw new Error('Testnet authorization denied takeoff. Drone grounded.');
      }
      const links = verifyLaunchProof(authorization, flightId, frame, Math.floor(Date.now() / 1000));
      const current = await readOperatorWallet(provider);
      if (provider !== window.ethereum || current !== operator || epoch !== walletEpoch.current) {
        throw new Error('Wallet or network changed during preflight. Drone grounded.');
      }
      verifyLaunchProof(authorization, flightId, frame, Math.floor(Date.now() / 1000));
      setProofLinks(links);
      setWaiting(false);
      setStatus('Confirmed testnet receipts fetched. Simulated takeoff started.');
      setFlightRun(previous => previous + 1);
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const wait = () => reducedMotion ? Promise.resolve() : new Promise(resolve => setTimeout(resolve, FLIGHT_DURATION / 2));
      const created = await sealAuthorizedFlight({
        flightId, frame, frameBytes, authorization, links, wait, checkWallet,
        onDisposition: result => {
          setDecision(result);
          setStatus(result.executed ? 'Parcel placed. Returning to base.' : 'Returning to base with the parcel.');
        },
      });
      setLanded(true);
      await verifyPacket(created.packet, created.key, created.anchor);
      setFlight(created);
      setStatus('Simulated flight record sealed locally. Its authorization links to confirmed testnet receipts.');
    } catch (error) {
      setStatus('');
      setError(error.message || 'Preflight could not complete.');
    } finally {
      inProgress.current = false;
      setWaiting(false);
      setBusy(false);
    }
  }


  async function checkTamper() {
    setError('');
    setStatus('');
    const changed = flight.packet.slice();
    changed[changed.length - 10] ^= 1;
    try {
      await verifyPacket(changed, flight.key, flight.anchor);
      setError('Tampered evidence unexpectedly passed verification.');
    } catch (error) {
      setStatus(`Tamper detected. ${error.message}.`);
    }
  }

  async function verifyImport(event) {
    event.preventDefault();
    setOperation('verify');
    setProofLinks([]);
    setFlightRun(0);
    setDecision(null);
    setLanded(false);
    setGated(false);
    setBusy(true);
    setError('');
    setFlight(null);
    setStatus('Reading testnet receipts and checking the evidence…');
    setImported(null);
    if (frameUrl) URL.revokeObjectURL(frameUrl);
    setFrameUrl('');
    const data = new FormData(event.currentTarget);
    try {
      for (const name of ['packet', 'proof', 'deployment']) {
        const file = data.get(name);
        if (!(file instanceof File) || file.size === 0 || file.size > 5_000_000) {
          throw new Error(`Choose a valid ${name} file under 5 MB.`);
        }
      }
      const packet = new Uint8Array(await data.get('packet').arrayBuffer());
      const proof = JSON.parse(await data.get('proof').text());
      const deployment = JSON.parse(await data.get('deployment').text());
      const checked = await verifyPublishedFlight(packet, key.trim(), proof, deployment, {
        base: process.env.NEXT_PUBLIC_BASE_RPC_URL,
        unichain: process.env.NEXT_PUBLIC_UNICHAIN_RPC_URL,
        lasna: process.env.NEXT_PUBLIC_LASNA_RPC_URL,
      });
      setImported(checked);
      setFrameUrl(URL.createObjectURL(new Blob([checked.frame], { type: 'image/png' })));
      setStatus('Evidence and verdict verified against the configured testnet contracts.');
    } catch (error) {
      setStatus('');
      setError(error.shortMessage || error.message);
    } finally { setBusy(false); }
  }

  const tabs = [['mission', 'Mission Control'], ['recorder', 'Flight Recorder'], ['verify', 'Verification']];
  const missionBusy = busy && operation === 'record';
  const scenarioLabel = scenarios[scenario];
  const recordedScenarioLabel = recordedScenario.current;
  const showAuthorization = gated && !imported;
  const tamperState = error.startsWith('Tampered evidence')
    ? { status: 'error', title: 'Integrity check failed', detail: error }
    : operation === 'record' && status.startsWith('Tamper detected')
      ? { status: 'tampered', title: 'Tamper detected', detail: status }
      : { status: 'idle', title: 'Record integrity', detail: 'Test a modified copy against the original seal.' };

  return (
    <div className="aran-shell">
      <a className="skip-link" href="#main-workspace">Skip to workspace</a>
      <header className="mast">
        <div className="mast-inner">
          <div className="brand-block">
            <a className="brand" href="#main-workspace" onClick={() => setActiveTab('mission')}>
              <AranLogo size={26} /><span className="brand-wordmark">ARAN</span>
            </a>
            <span className="brand-subtitle">Verifiable flight recorder</span>
          </div>
          <nav className="workspace-nav" aria-label="Operational workspaces">
            {tabs.map(([id, label]) => (
              <button key={id} type="button" className="nav-tab" aria-pressed={activeTab === id}
                aria-controls={'panel-' + id} onClick={() => setActiveTab(id)}>
                {label}{id === 'recorder' && !!result && <span className="tab-count mono">{result.records.length}</span>}
              </button>
            ))}
          </nav>
          <span className="mast-status">
            <span className="status-dot" data-state={busy ? 'running' : imported ? 'onchain' : flight ? 'local' : 'idle'} />
            <span className="mast-status-text">{waiting ? 'Grounded · Awaiting receipts' : busy ? 'Working' :
              imported ? 'On-chain verified' : flight ? 'Local record sealed' : 'Simulator ready'}</span>
          </span>
        </div>
      </header>

      <main id="main-workspace" className="workspace" tabIndex={-1}>
        {missionBusy && activeTab !== 'mission' && <div className="active-flight-banner" role="status">
          <span>{status}</span><button type="button" className="link-btn" onClick={() => setActiveTab('mission')}>Return to Mission Control</button>
        </div>}
        <section id="panel-mission" hidden={activeTab !== 'mission'} aria-labelledby="mission-heading">
          <div className="mission-header">
            <div><h1 id="mission-heading">Mission Control</h1>
              <p className="mission-lead">Run a simulated delivery and inspect the evidence behind the result.</p></div>
            <span className="provenance-badge" data-provenance={imported ? 'onchain' : flight ? 'local' : 'neutral'}>
              {imported ? 'On-chain proof loaded' : flight ? 'Local browser simulation' : 'Simulator ready'}
            </span>
          </div>
          <div className="mission-layout">
            <div className="mission-stage-column">
              <FlightScene run={flightRun} landed={landed} gated={gated} waiting={false} released={Boolean(decision?.executed)} />
              <CameraEvidence showFrame={showFrame} frameUrl={frameUrl} fallbackImage="/blackbox/clear.png"
                imported={Boolean(imported)} busy={missionBusy} landed={landed} result={result}
                scenarioLabel={recordedScenarioLabel} />
            </div>
            <aside className="mission-rail" aria-label="Mission controls and results">
              <section className="rail-section">
                <h2>Flight setup</h2>
                <button className="btn-secondary" type="button" onClick={connectWallet} disabled={busy || connecting}>
                  {connecting ? 'Connecting…' : operator ? 'Reconnect wallet' : 'Connect wallet'}
                </button>
                {operator && <p className="rail-copy"><strong>Base Sepolia</strong> <code>{operator.slice(0, 6)}…{operator.slice(-4)}</code></p>}
                {walletMessage && <p className="feedback-status" role="status">{walletMessage}</p>
                }
                <p className="rail-copy">Takeoff requires a connected wallet and four confirmed testnet receipts. Preparing a mission uses Aran’s configured testnet signers, not your connected wallet.</p>

                <fieldset className="scenario-fieldset" disabled={busy}><legend>Delivery scenario</legend>
                  <div className="scenario-options">
                    {Object.entries(scenarios).map(([value, label]) => (
                      <label key={value} className="scenario-option" data-selected={scenario === value}>
                        <input type="radio" name="delivery-scenario" value={value} checked={scenario === value}
                          onChange={() => setScenario(value)} />
                        <span className="scenario-title">{label}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <p className="rail-copy">The recipient waits outside marked Pad B and collects the parcel after the drone leaves. Someone inside Pad B prevents release. The drop is blocked, not the recipient.</p>
                <button className="btn-primary launch-btn" type="button" onClick={() => {
                  recordedScenario.current = scenarioLabel;
                  run();
                }} disabled={busy || connecting || !operator} aria-busy={missionBusy}>
                  {missionBusy ? (waiting ? 'Fetching confirmed receipts…' : 'Preparing mission…') : 'Verify receipts & launch'}
                </button>
              </section>
              <section className="rail-section verdict-section">
                <div className="drone-state" aria-live="polite"
                  data-outcome={showAuthorization ? (decision?.executed ? 2 : decision ? 3 : undefined) : result?.outcome}>
                  <span className="meta-label">{showAuthorization ? 'Release authorization' : imported ? 'Published on-chain verdict' : 'No live verdict'}</span>
                  <h3>{showAuthorization ? (decision ? authorizationLabels[decision.status] : (error ? 'Preflight blocked' : 'Awaiting confirmation')) :
                    result ? outcomes[result.outcome] : 'Awaiting evidence'}</h3>
                  {showAuthorization ? <>
                    {decision && <p>{decision.executed ? 'Parcel placed at pad B.' : decision.status === 'denied' ? 'Drone grounded. Parcel not released.' : 'Parcel held aboard.'}</p>}
                    {decision?.violation && <p><strong>Possible policy violation.</strong> The controlled test report says the parcel was released despite a confirmed denial. The simulator kept the parcel aboard.</p>}
                  </> : result && <>
                    <p>{reasons[result.reason]}</p><p>{followUp[result.outcome]}</p>
                  </>}
                </div>
                {proofLinks.length > 0 && !flight?.links?.length && <ul className="blackbox-links" aria-label="Confirmed testnet receipts">
                  {proofLinks.map(([label, url]) => <li key={label}><a href={url} target="_blank" rel="noreferrer">{label}</a></li>)}
                </ul>}

                {result && <button className="btn-secondary" type="button" onClick={() => setActiveTab('recorder')}>
                  Inspect {result.records.length} signed events
                </button>}
                {operation === 'record' && status && <p className="feedback-status" role="status">{status}</p>}
                {operation === 'record' && error && <p className="feedback-error" role="alert">{error}</p>}
              </section>
            </aside>
          </div>
        </section>
        <section id="panel-recorder" hidden={activeTab !== 'recorder'}>
          <FlightRecorder result={result} flight={flight} imported={Boolean(imported)} tamperState={tamperState}
            busy={busy} onCheckTamper={checkTamper} onGoToMission={() => setActiveTab('mission')}
            onDownloadPacket={() => flight && download('flight.aran', new Blob([flight.packet], { type: 'application/json' }))} />
        </section>
        <section id="panel-verify" hidden={activeTab !== 'verify'}>
          <VerificationPanel keyValue={key} onKeyChange={setKey} busy={busy} operation={operation}
            status={status} error={error} imported={imported} onSubmit={verifyImport}
            onOpenRecorder={() => setActiveTab('recorder')} />
        </section>
      </main>
    </div>
  );
}
