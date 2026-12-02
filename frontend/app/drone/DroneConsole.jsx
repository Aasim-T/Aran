'use client';

import { useState } from 'react';
import FlightScene, { FLIGHT_DURATION } from './FlightScene';
import { Wallet, ZeroHash, hexlify, randomBytes } from 'ethers';
import {
  addRecord, encryptFlight, evaluateEvidence, flightDocument, outcomes, reasons, sha256, verifyPacket,
} from '../../lib/blackbox/evidence.mjs';
import { releaseDisposition } from '../../lib/blackbox/release.mjs';
import { verifyPublishedFlight } from '../../lib/blackbox/chain.mjs';

const followUp = {
  1: 'Flag the incident and preserve the evidence. For the next simulated run, hold the package while the zone is occupied.',
  2: 'Close the case under this rule and retain the verified record.',
  3: 'Send the case for manual review. Request any missing reports before drawing a conclusion.',
};
const scenarios = {
  clear: 'Clear drop zone',
  occupied: 'Occupied drop zone',
  violation: 'Controlled incident report',
  unavailable: 'Unavailable authorization service',
};
const authorizationLabels = {
  allowed: 'Allowed on Base Sepolia',
  denied: 'Denied on Base Sepolia',
  expired: 'Authorization expired',
  unavailable: 'Authorization unavailable',
};
const findings = ['', 'Person in zone', 'No person detected', 'Uncertain'];

function download(filename, blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function localFlight() {
  const recorder = Wallet.createRandom();
  const flightId = hexlify(randomBytes(32));
  const records = [];
  await addRecord(records, recorder, flightId, 'Flight started', 'Autonomous parcel delivery');
  await addRecord(records, recorder, flightId, 'Drop intended', true);
  const image = await fetch('/blackbox/clear.png');
  if (!image.ok) throw new Error('The simulated camera frame could not load.');
  const bytes = new Uint8Array(await image.arrayBuffer());
  const frame = await sha256(bytes);
  await addRecord(records, recorder, flightId, 'Camera captured', frame);
  const checkpoint = records.at(-1).hash;
  await addRecord(records, recorder, flightId, 'Actuator observed', true);
  const head = await addRecord(records, recorder, flightId, 'Flight closed', true);
  const encrypted = await encryptFlight(flightDocument(flightId, recorder.address, bytes, records));
  const inference = await fetch('/api/blackbox/infer', {
    method: 'POST', headers: { 'Content-Type': 'image/png' }, body: bytes,
  });
  const vision = await inference.json();
  if (!inference.ok) throw new Error(vision.error);
  if (vision.frame !== frame) throw new Error('Vision used a different frame.');
  const witness = { frame, bundle: encrypted.packetHash, released: true };
  const anchor = { flightId, recorder: recorder.address, frame, head, bundle: encrypted.packetHash, checkpoints: [
    { count: 3, previous: ZeroHash, head: checkpoint }, { count: records.length, previous: checkpoint, head },
  ] };
  const [outcome, reason] = evaluateEvidence({ ...anchor, witness, vision });
  return { ...encrypted, anchor, witness, vision, outcome, reason, records, links: [] };
}

async function gatedFlight({scenario, frameBytes, wait, onApproach, onDisposition}) {
  const recorder = Wallet.createRandom();
  const flightId = hexlify(randomBytes(32));
  const records = [];
  const sign = (kind, value) => addRecord(records, recorder, flightId, kind, value, Date.now(), 'aran-release-v2');
  const frame = await sha256(frameBytes);
  await sign('Flight started', 'Simulated parcel delivery');
  await wait();
  onApproach();
  await sign('Camera captured', frame);
  await sign('Drop intended', flightId);
  let authorization = {status: 'unavailable', requestId: flightId, links: []};
  if (scenario !== 'unavailable') {
    try {
      const response = await fetch('/api/blackbox/release', {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({requestId: flightId, scene: scenario === 'clear' ? 'clear' : 'occupied', frame}),
        signal: AbortSignal.timeout(110000),
      });
      if (response.ok) {
        const proof = await response.json();
        if (proof.requestId === flightId && ['allowed', 'denied', 'expired', 'unavailable'].includes(proof.status)) {
          authorization = proof;
        }
      }
    } catch {
      // No permission arrives when the service is unreachable. Keep the parcel aboard.
    }
  }
  const decision = releaseDisposition(authorization, Math.floor(Date.now() / 1000), scenario === 'violation');
  onDisposition(decision);
  await sign('Vision reported', authorization.vision ?? null);
  await sign('Release authorization', {requestId: flightId, status: decision.status,
    expiresAt: authorization.expiresAt ?? null, links: authorization.links});
  await sign('Actuator observed', decision);
  await wait();
  await sign('Flight closed', true);
  const head = records.at(-1).hash;
  const encrypted = await encryptFlight(flightDocument(flightId, recorder.address, frameBytes, records));
  const anchor = {flightId, recorder: recorder.address, frame, head, bundle: encrypted.packetHash,
    checkpoints: [{count: records.length, previous: ZeroHash, head}]};
  return { ...encrypted, anchor, vision: authorization.vision, decision, records, links: authorization.links };
}

export default function DroneConsole() {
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
  const result = imported ?? flight;
  const detections = Array.isArray(result?.vision?.detections) ? result.vision.detections : [];
  const showFrame = waiting || landed || Boolean(imported);

  async function run() {
    setOperation('record');
    setBusy(true);
    setError('');
    setFlight(null);
    setStatus('Running simulated flight…');
    setLanded(false);
    setWaiting(false);
    setDecision(null);
    setGated(scenario !== 'recorder');
    setImported(null);
    if (frameUrl) URL.revokeObjectURL(frameUrl);
    setFrameUrl('');
    try {
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const wait = duration => reducedMotion ? Promise.resolve() : new Promise(resolve => setTimeout(resolve, duration));
      let created;
      if (scenario === 'recorder') {
        setFlightRun(previous => previous + 1);
        await wait(FLIGHT_DURATION);
        setLanded(true);
        setStatus('Flight landed. Checking camera evidence…');
        created = await localFlight();
      } else {
        const scene = scenario === 'clear' ? 'clear' : 'occupied';
        const image = await fetch('/blackbox/' + scene + '.png');
        if (!image.ok) throw new Error('The simulated camera frame could not load.');
        const frameBytes = new Uint8Array(await image.arrayBuffer());
        setFrameUrl(URL.createObjectURL(new Blob([frameBytes], {type: 'image/png'})));
        setFlightRun(previous => previous + 1);
        created = await gatedFlight({
          scenario, frameBytes, wait: () => wait(FLIGHT_DURATION / 2),
          onApproach: () => {
            setWaiting(true);
            setStatus('At the drop zone. Waiting for confirmed authorization.');
          },
          onDisposition: result => {
            setDecision(result);
            setWaiting(false);
            setStatus(result.executed ? 'Parcel placed. Returning to base.' : 'Returning to base with the parcel.');
          },
        });
        setLanded(true);
      }
      await verifyPacket(created.packet, created.key, created.anchor);
      setFlight(created);
      setStatus('Local evidence and signatures verified against the simulator checkpoint.');
    } catch (error) {
      setFlight(null);
      setStatus('');
      setError(error.message);
    } finally { setWaiting(false); setBusy(false); }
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

  return (
    <main className="drone-console">
      <header className="mast">
        <a href="#recorder" className="brand"><i aria-hidden="true" />Aran</a>
        <span className="product-name">Drone black box</span><nav aria-label="Workspace"><a href="#recorder">Recorder</a><a href="#timeline">Flight timeline</a><a href="#verify">Verify evidence</a></nav>
      </header>
      <div className="workspace" id="recorder">
      <div className="intro">
        <h1>Flight recorder</h1>
        <p>Inspect the camera frame and signed evidence behind a delivery.</p>
      </div>
      <div className="drone-workbench">
        <div className="flight-views">
          <FlightScene run={flightRun} landed={landed} gated={gated} waiting={waiting} released={Boolean(decision?.executed)} />
        <figure className="drone-feed">
          <div className="feed-heading"><h2>Camera evidence</h2><span>{imported ? 'Imported PNG' : 'Destination snapshot'}</span></div>
          {!showFrame ? <p className="camera-standby">The destination snapshot appears when camera evidence is ready.</p> : <>
          <div className="blackbox-frame">
            <div className="frame-mount">
              <div aria-hidden="true" className="frame-scale"><span>0</span><span>256</span><span>512 px</span></div>
            <div className="camera-image">
            <img src={frameUrl || '/blackbox/clear.png'}
              alt={imported ? 'Verified camera frame from the imported packet' : 'Simulated view on approach to the delivery pad'} width={512} height={512} />
            {detections.map((detection, index) => {
              const { box, score } = detection ?? {};
              if (!Array.isArray(box) || box.length !== 4 || !box.every(Number.isFinite) || !Number.isFinite(score)) return null;
              const [x, y, width, height] = box.map(value => 100 * value / 512 + '%');
              return <div className="camera-detection" key={index} style={{ left: x, top: y, width, height }}>
                <span>Person {Math.round(score * 100)}%</span>
              </div>;
            })}
            </div>
            </div>
          </div>
          <figcaption><span>Frame source</span><strong>{imported ? 'Verified packet' : 'Delivery pad approach'}</strong><small>PNG</small></figcaption>
          </>}
        </figure>
        </div>
        <section className="drone-controls" aria-label="Recorder controls">
          <h2>Flight setup</h2>
          <p>Launch from pad A, approach pad B, then return to base.</p>
          <label>Mission scenario <select value={scenario} disabled={busy} onChange={event => setScenario(event.target.value)}>
            <option value="recorder">Legacy black-box replay</option>
            {Object.entries(scenarios).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          <button className="drone-primary" type="button" onClick={run} disabled={busy} aria-busy={busy}>
            {busy && operation === 'record' ? 'Recording flight…' : scenario === 'recorder' ? 'Replay recorded delivery' : 'Run delivery mission'}
          </button>
          {gated && !imported ? <div className="drone-state" data-outcome={decision?.executed ? 2 : decision ? 3 : undefined} aria-live="polite">
            <span>Release authorization</span>
            <h3>{decision ? authorizationLabels[decision.status] : 'Awaiting confirmation'}</h3>
            {decision && <p>{decision.executed ? 'Parcel placed at pad B.' : 'Parcel held aboard.'}</p>}
            {decision?.violation && <p><strong>Possible policy violation.</strong> The controlled test report says the parcel
              was released despite a confirmed denial. The simulator kept the parcel aboard.</p>}
          </div> : <div className="drone-state" data-outcome={result?.outcome} aria-live="polite">
            <span>{imported ? 'Published verdict' : 'Local replay verdict'}</span>
            <h3>{result ? outcomes[result.outcome] : 'Awaiting evidence'}</h3>
            <p>{result ? reasons[result.reason] : 'Run a delivery to check the release against the camera and observer reports.'}</p>
            {result && <p><strong>Next action</strong><br />{followUp[result.outcome]}</p>}
          </div>}
          {flight && !imported && <>
            <button type="button" onClick={checkTamper} disabled={busy}>Test one-byte tampering</button>
            <button type="button" onClick={() =>
              download('flight.aran', new Blob([flight.packet], { type: 'application/json' }))}>Download encrypted record</button>
            <details><summary>Local decryption key</summary><code className="blackbox-key">{flight.key}</code></details>
          </>}
          {operation === 'record' && status && <p role="status">{status}</p>}
          {operation === 'record' && error && <p role="alert">{error}</p>}
        </section>
      </div>
      <section id="timeline" className="drone-evidence" aria-labelledby="blackbox-timeline">
        <div className="section-title"><h2 id="blackbox-timeline">Flight timeline</h2><span>{result?.records.length ?? 0} signed events</span></div>
        {result ? <>
          <dl>
            <div><dt>{result.decision ? 'Reported action' : 'Observer'}</dt><dd>{result.decision
              ? (result.decision.reported ? 'Release reported' : 'Parcel held')
              : result.witness ? (result.witness.released ? 'Release observed' : 'No release observed') : 'Report missing'}</dd></div>
            {result.decision && <div><dt>Authorization</dt><dd>{authorizationLabels[result.decision.status]}</dd></div>}
            <div><dt>Vision</dt><dd>{findings[result.vision?.finding] || 'Report missing'}</dd></div>
            <div><dt>Model</dt><dd>{result.vision?.name || 'Unavailable'}</dd></div>
          </dl>
          <ol>{result.records.map(record => <li key={record.hash}>
            <details><summary><span>{record.fields[4]}</span>
            <time dateTime={new Date(record.fields[3]).toISOString()}>
              {new Date(record.fields[3]).toISOString().slice(11, 23)} UTC
            </time></summary>
            {record.fields[0] === 'aran-release-v2' && <p>{JSON.stringify(record.fields[6])}</p>}
            <p>Record hash</p><code>{record.hash}</code></details>
          </li>)}</ol>
          {result.links.length > 0 && <ul className="blackbox-links">{result.links.map(([label, url]) =>
            <li key={label}><a href={url} target="_blank" rel="noreferrer">{label}</a></li>)}</ul>}
        </> : <p>Run a flight or verify a published bundle to see its timeline.</p>}
      </section>
      <section id="verify" className="drone-evidence" aria-labelledby="blackbox-import">
        <div className="verify-heading"><h2 id="blackbox-import">Verify a published flight</h2>
        <p>Supply the flight packet, its proof, and the trusted deployment details to check the public receipts.</p></div>
        <form className="blackbox-import" onSubmit={verifyImport}>
          <label>Encrypted record<input name="packet" type="file" accept=".aran,.aegis,.rotorwitness" required /></label>
          <label>Verdict proof<input name="proof" type="file" accept=".json" required /></label>
          <label>Trusted deployment manifest<input name="deployment" type="file" accept=".json" required /></label>
          <label>Decryption key<input type="password" value={key} onChange={event => setKey(event.target.value)} required autoComplete="off" /></label>
          <button type="submit" disabled={busy}>{busy && operation === 'verify' ? 'Verifying receipts…' : 'Verify against testnets'}</button>
        </form>
        {operation === 'verify' && status && <p role="status">{status} {imported && <a href="#timeline">View timeline</a>}</p>}
        {operation === 'verify' && error && <p role="alert">{error}</p>}
      </section>
      </div>
    </main>
  );
}
