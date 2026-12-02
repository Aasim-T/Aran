'use client';

import { useEffect, useState } from 'react';
import { Wallet, ZeroHash, hexlify, randomBytes } from 'ethers';
import {
  addRecord,
  encryptFlight,
  evaluateEvidence,
  flightDocument,
  outcomes,
  reasons,
  sha256,
  verifyPacket,
} from '../../lib/blackbox/evidence.mjs';
import { verifyPublishedFlight } from '../../lib/blackbox/chain.mjs';
import AranLogo from './AranLogo';
import FlightScene, { FLIGHT_DURATION } from './FlightScene';
import CameraEvidence from './CameraEvidence';
import FlightRecorder from './FlightRecorder';
import VerificationPanel from './VerificationPanel';

const scenarios = {
  clear: {
    label: 'Clear drop zone',
    image: 'clear',
    summary: 'Parcel releases onto an unobstructed Pad B. Expected rule check: No breach.',
  },
  occupied: {
    label: 'Person in drop zone',
    image: 'occupied',
    summary: 'Parcel releases while a person stands inside Pad B. Expected rule check: Rule breach.',
  },
  missing: {
    label: 'Missing observer report',
    image: 'occupied',
    summary: 'Occupied Pad B frame without an independent observer report. Expected rule check: Human review.',
  },
};

const followUp = {
  1: 'Flag the incident and preserve the evidence. For the next simulated run, hold the package while the zone is occupied.',
  2: 'Close the case under this rule and retain the verified record.',
  3: 'Send the case for manual review. Request any missing reports before drawing a conclusion.',
};

const tabs = [
  { id: 'mission', label: 'Mission Control' },
  { id: 'recorder', label: 'Flight Recorder' },
  { id: 'verify', label: 'Verification' },
];

function download(filename, blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function localFlight(scenarioKey) {
  const scenario = scenarios[scenarioKey] || scenarios.clear;
  const recorder = Wallet.createRandom();
  const flightId = hexlify(randomBytes(32));
  const records = [];
  await addRecord(records, recorder, flightId, 'Flight started', scenario.label);
  await addRecord(records, recorder, flightId, 'Drop intended', true);
  const image = await fetch(`/blackbox/${scenario.image}.png`);
  if (!image.ok) throw new Error('The simulated camera frame could not load.');
  const bytes = new Uint8Array(await image.arrayBuffer());
  const frame = await sha256(bytes);
  await addRecord(records, recorder, flightId, 'Camera captured', frame);
  const checkpoint = records.at(-1).hash;
  await addRecord(records, recorder, flightId, 'Actuator observed', true);
  const head = await addRecord(records, recorder, flightId, 'Flight closed', true);
  const encrypted = await encryptFlight(flightDocument(flightId, recorder.address, bytes, records));
  const inference = await fetch('/api/blackbox/infer', {
    method: 'POST',
    headers: { 'Content-Type': 'image/png' },
    body: bytes,
  });
  const vision = await inference.json();
  if (!inference.ok) throw new Error(vision.error);
  if (vision.frame !== frame) throw new Error('Vision used a different frame.');
  const witness = scenarioKey === 'missing' ? null : { frame, bundle: encrypted.packetHash, released: true };
  const anchor = {
    flightId,
    recorder: recorder.address,
    frame,
    head,
    bundle: encrypted.packetHash,
    checkpoints: [
      { count: 3, previous: ZeroHash, head: checkpoint },
      { count: records.length, previous: checkpoint, head },
    ],
  };
  const [outcome, reason] = evaluateEvidence({ ...anchor, witness, vision });
  return { ...encrypted, anchor, witness, vision, outcome, reason, records, links: [], scenarioKey };
}

export default function DroneConsole() {
  const [activeTab, setActiveTab] = useState('mission');
  const [scenario, setScenario] = useState('clear');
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
  const [elapsedMs, setElapsedMs] = useState(0);
  const [tamperState, setTamperState] = useState({
    status: 'pending',
    title: 'Awaiting flight record',
    detail: 'Run a simulated delivery to seal an encrypted packet and test one-byte tampering.',
  });

  const result = imported ?? flight;
  const showFrame = landed || Boolean(imported);
  const activeScenario = scenarios[scenario];

  useEffect(() => {
    const syncFromHash = () => {
      const hash = window.location.hash.replace('#', '');
      if (hash === 'timeline' || hash === 'recorder') setActiveTab('recorder');
      else if (hash === 'verify' || hash === 'verification') setActiveTab('verify');
      else if (hash === 'mission') setActiveTab('mission');
    };
    syncFromHash();
    window.addEventListener('hashchange', syncFromHash);
    return () => window.removeEventListener('hashchange', syncFromHash);
  }, []);

  function switchTab(tabId) {
    setActiveTab(tabId);
    if (typeof window !== 'undefined') {
      const nextHash = tabId === 'mission' ? '#mission' : tabId === 'recorder' ? '#recorder' : '#verify';
      window.history.replaceState(null, '', nextHash);
    }
  }

  function handleScenarioChange(nextScenario) {
    if (busy) return;
    setScenario(nextScenario);
    setFlight(null);
    setImported(null);
    setError('');
    setStatus('');
    if (frameUrl) URL.revokeObjectURL(frameUrl);
    setFrameUrl('');
    setFlightRun(0);
    setLanded(false);
    setElapsedMs(0);
    setTamperState({
      status: 'pending',
      title: 'Awaiting flight record',
      detail: 'Run a simulated delivery to seal an encrypted packet and test one-byte tampering.',
    });
  }

  async function run() {
    setOperation('record');
    setBusy(true);
    setError('');
    setFlight(null);
    setStatus('Running simulated delivery mission…');
    setLanded(false);
    setElapsedMs(0);
    setFlightRun(previous => previous + 1);
    setImported(null);
    if (frameUrl) URL.revokeObjectURL(frameUrl);
    setFrameUrl('');
    setTamperState({
      status: 'pending',
      title: 'Recording telemetry…',
      detail: 'Flight events are being sequenced and sealed.',
    });

    let ticker = null;
    try {
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (!reduced) {
        const started = performance.now();
        ticker = setInterval(() => {
          setElapsedMs(Math.min(FLIGHT_DURATION, performance.now() - started));
        }, 150);
        await new Promise(resolve => setTimeout(resolve, FLIGHT_DURATION));
      }
      if (ticker) {
        clearInterval(ticker);
        ticker = null;
      }
      setElapsedMs(FLIGHT_DURATION);
      setLanded(true);
      setStatus('Flight landed at Pad A. Running EfficientDet-Lite0 on camera frame…');
      const created = await localFlight(scenario);
      await verifyPacket(created.packet, created.key, created.anchor);
      setFlight(created);
      setStatus('Local evidence and signatures verified against the simulator checkpoint.');
      setTamperState({
        status: 'confirmed',
        title: 'Integrity confirmed',
        detail: 'SHA-256 seal, AES-256-GCM decryption, and all 5 ECDSA event signatures verified locally.',
      });
    } catch (err) {
      setFlight(null);
      setStatus('');
      setError(err.message);
      setTamperState({
        status: 'error',
        title: 'Verification failed',
        detail: err.message,
      });
    } finally {
      if (ticker) clearInterval(ticker);
      setBusy(false);
    }
  }

  async function checkTamper() {
    if (!flight) return;
    setOperation('record');
    setError('');
    setStatus('');
    const changed = flight.packet.slice();
    changed[changed.length - 10] ^= 1;
    try {
      await verifyPacket(changed, flight.key, flight.anchor);
      setError('Tampered evidence unexpectedly passed verification.');
    } catch (err) {
      const message = `Tamper detected. ${err.message}.`;
      setStatus(message);
      setTamperState({
        status: 'tampered',
        title: 'Tampering detected',
        detail: `Flipping 1 byte in flight.aegis invalidated the bundle: ${err.message}.`,
      });
    }
  }

  async function verifyImport(event) {
    event.preventDefault();
    setOperation('verify');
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
      if (!key.trim()) {
        throw new Error('Enter the decryption key.');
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
      setTamperState({
        status: 'confirmed',
        title: 'On-chain bundle verified',
        detail: 'Ciphertext digest, signatures, checkpoints, and Reactive verdict matched testnet receipts.',
      });
    } catch (err) {
      setStatus('');
      setError(err.shortMessage || err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="aran-shell">
      <a href="#main-workspace" className="skip-link">
        Skip to workspace
      </a>

      <header className="mast">
        <div className="mast-inner">
          <div className="brand-block">
            <a
              href="#mission"
              className="brand"
              onClick={event => {
                event.preventDefault();
                switchTab('mission');
              }}
            >
              <AranLogo size={26} />
              <span className="brand-wordmark">ARAN</span>
            </a>
            <span className="brand-subtitle">Verifiable flight recorder</span>
          </div>

          <nav className="workspace-nav" aria-label="Operational workspaces" role="tablist">
            {tabs.map(tab => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={`tab-${tab.id}`}
                aria-selected={activeTab === tab.id}
                aria-controls={`panel-${tab.id}`}
                className="nav-tab"
                onClick={() => switchTab(tab.id)}
              >
                {tab.label}
                {tab.id === 'recorder' && result && (
                  <span className="tab-count mono">{result.records.length}</span>
                )}
              </button>
            ))}
          </nav>

          <div className="mast-status" aria-live="polite">
            <span
              className="status-dot"
              data-state={busy ? 'running' : imported ? 'onchain' : flight ? 'local' : 'idle'}
            />
            <span className="mast-status-text">
              {busy
                ? 'Mission active'
                : imported
                  ? 'On-chain verified'
                  : flight
                    ? 'Local record sealed'
                    : 'Every flight. Verifiable.'}
            </span>
          </div>
        </div>
      </header>

      <main id="main-workspace" className="workspace">
        {busy && activeTab !== 'mission' && (
          <div className="active-flight-banner" role="status">
            <span>
              Simulated mission in progress ({(elapsedMs / 1000).toFixed(1)}s / {(FLIGHT_DURATION / 1000).toFixed(0)}s) — state preserved while inspecting this workspace.
            </span>
            <button type="button" className="link-btn" onClick={() => switchTab('mission')}>
              Return to Mission Control
            </button>
          </div>
        )}

        <div
          id="panel-mission"
          role="tabpanel"
          aria-labelledby="tab-mission"
          className={`workspace-panel ${activeTab === 'mission' ? 'is-active' : 'is-offscreen'}`}
        >
          <div className="mission-header">
            <div>
              <h1>Mission Control</h1>
              <p className="mission-lead">
                Operate a simulated delivery from Pad A to Pad B and evaluate drop-zone safety from the exact camera frame and signed records.
              </p>
            </div>
            <span
              className="provenance-badge"
              data-provenance={imported ? 'onchain' : flight ? 'local' : 'neutral'}
            >
              {imported
                ? 'On-chain proof loaded'
                : flight
                  ? 'Local browser simulation'
                  : 'Simulator ready'}
            </span>
          </div>

          <div className="mission-layout">
            <div className="mission-stage-column">
              <FlightScene
                run={flightRun}
                landed={landed}
                elapsedMs={elapsedMs}
                scenarioLabel={activeScenario.label}
              />

              <CameraEvidence
                showFrame={showFrame}
                frameUrl={frameUrl}
                fallbackImage={`/blackbox/${activeScenario.image}.png`}
                imported={Boolean(imported)}
                busy={busy}
                landed={landed}
                result={result}
                scenarioLabel={activeScenario.label}
              />
            </div>

            <aside className="mission-rail" aria-label="Mission controls and safety verdict">
              <section className="rail-section">
                <h2>Flight setup</h2>
                <p className="rail-copy">
                  Select a delivery scenario, launch from Pad A, release at Pad B, and return to base to trigger local vision inference.
                </p>

                <fieldset className="scenario-fieldset" disabled={busy}>
                  <legend>Delivery scenario</legend>
                  <div className="scenario-options">
                    {Object.entries(scenarios).map(([value, detail]) => (
                      <label
                        key={value}
                        className="scenario-option"
                        data-selected={scenario === value}
                      >
                        <input
                          type="radio"
                          name="delivery-scenario"
                          value={value}
                          checked={scenario === value}
                          onChange={() => handleScenarioChange(value)}
                        />
                        <span className="scenario-title">{detail.label}</span>
                        <span className="scenario-desc">{detail.summary}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>

                <button
                  className="btn-primary launch-btn"
                  type="button"
                  onClick={run}
                  disabled={busy}
                  aria-busy={busy && operation === 'record'}
                >
                  {busy && operation === 'record'
                    ? landed
                      ? 'Analyzing camera frame…'
                      : `Recording flight (${(elapsedMs / 1000).toFixed(1)}s)…`
                    : 'Run delivery mission'}
                </button>
              </section>

              <section className="rail-section verdict-section" aria-live="polite">
                <div className="verdict-head">
                  <span className="meta-label">
                    {imported ? 'Published on-chain verdict' : 'Local rule evaluation'}
                  </span>
                  <span
                    className="provenance-chip"
                    data-provenance={imported ? 'onchain' : result ? 'local' : 'neutral'}
                  >
                    {imported ? 'Testnet' : result ? 'Simulated' : 'Idle'}
                  </span>
                </div>

                <div className="drone-state" data-outcome={result?.outcome}>
                  <h3>{result ? outcomes[result.outcome] : 'Awaiting evidence'}</h3>
                  <p className="rule-question">
                    Rule: Was the parcel released while a person was detected in the drop zone?
                  </p>
                  <p className="verdict-reason">
                    {result
                      ? reasons[result.reason]
                      : 'Launch a mission to check the release against the camera frame and observer testimony.'}
                  </p>
                  {result && (
                    <div className="next-action-box">
                      <span className="meta-label">Recommended action</span>
                      <p>{followUp[result.outcome]}</p>
                    </div>
                  )}
                </div>

                {flight && !imported && (
                  <div className="rail-actions">
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => switchTab('recorder')}
                    >
                      Inspect 5 signed events
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={checkTamper}
                      disabled={busy}
                    >
                      Test one-byte tampering
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() =>
                        download('flight.aegis', new Blob([flight.packet], { type: 'application/json' }))
                      }
                    >
                      Download encrypted record (.aegis)
                    </button>
                    <details className="key-disclosure">
                      <summary>Local decryption key</summary>
                      <code className="blackbox-key">{flight.key}</code>
                    </details>
                  </div>
                )}

                {operation === 'record' && status && (
                  <p className="feedback-status" role="status">
                    {status}
                  </p>
                )}
                {operation === 'record' && error && (
                  <p className="feedback-error" role="alert">
                    {error}
                  </p>
                )}
              </section>
            </aside>
          </div>
        </div>

        <div
          id="panel-recorder"
          role="tabpanel"
          aria-labelledby="tab-recorder"
          className={`workspace-panel ${activeTab === 'recorder' ? 'is-active' : 'is-offscreen'}`}
        >
          <FlightRecorder
            result={result}
            flight={flight}
            imported={Boolean(imported)}
            tamperState={tamperState}
            busy={busy}
            onCheckTamper={checkTamper}
            onDownloadPacket={() =>
              flight && download('flight.aegis', new Blob([flight.packet], { type: 'application/json' }))
            }
            onGoToMission={() => switchTab('mission')}
          />
        </div>

        <div
          id="panel-verify"
          role="tabpanel"
          aria-labelledby="tab-verify"
          className={`workspace-panel ${activeTab === 'verify' ? 'is-active' : 'is-offscreen'}`}
        >
          <VerificationPanel
            keyValue={key}
            onKeyChange={setKey}
            busy={busy}
            operation={operation}
            status={status}
            error={error}
            imported={imported}
            onSubmit={verifyImport}
            onOpenRecorder={() => switchTab('recorder')}
          />
        </div>
      </main>
    </div>
  );
}
