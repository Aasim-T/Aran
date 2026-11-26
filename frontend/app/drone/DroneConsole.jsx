'use client';

import { useState } from 'react';
import FlightScene, { FLIGHT_DURATION } from './FlightScene';
import { Wallet, ZeroHash, hexlify, randomBytes } from 'ethers';
import {
  addRecord, encryptFlight, evaluateEvidence, flightDocument, outcomes, reasons, sha256, verifyPacket,
} from '../../lib/blackbox/evidence.mjs';
import { verifyPublishedFlight } from '../../lib/blackbox/chain.mjs';

const scenarios = {
  clear: { label: 'Clear zone release', image: 'clear', landing: 'Delivery pad' },
  occupied: { label: 'Person in drop zone', image: 'occupied', landing: 'Alternate pad' },
  missing: { label: 'Missing observer report', image: 'occupied', landing: 'Inspection pad' },
};
const followUp = {
  1: 'Flag the incident and preserve the evidence. For the next simulated run, hold the package while the zone is occupied.',
  2: 'Close the case under this rule and retain the verified record.',
  3: 'Send the case for manual review. Request any missing reports before drawing a conclusion.',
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

async function localFlight(scenario) {
  const recorder = Wallet.createRandom();
  const flightId = hexlify(randomBytes(32));
  const records = [];
  await addRecord(records, recorder, flightId, 'Flight started', scenario);
  await addRecord(records, recorder, flightId, 'Drop intended', true);
  const image = await fetch(`/blackbox/${scenarios[scenario].image}.png`);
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
  const witness = scenario === 'missing' ? null : { frame, bundle: encrypted.packetHash, released: true };
  const anchor = { flightId, recorder: recorder.address, frame, head, bundle: encrypted.packetHash, checkpoints: [
    { count: 3, previous: ZeroHash, head: checkpoint }, { count: records.length, previous: checkpoint, head },
  ] };
  const [outcome, reason] = evaluateEvidence({ ...anchor, witness, vision });
  return { ...encrypted, anchor, witness, vision, outcome, reason, records, links: [] };
}

export default function DroneConsole() {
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
  const result = imported ?? flight;

  async function run() {
    setOperation('record');
    setBusy(true);
    setError('');
    setFlight(null);
    setStatus('Running simulated flight…');
    setLanded(false);
    setFlightRun(previous => previous + 1);
    setImported(null);
    if (frameUrl) URL.revokeObjectURL(frameUrl);
    setFrameUrl('');
    try {
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        await new Promise(resolve => setTimeout(resolve, FLIGHT_DURATION));
      }
      setLanded(true);
      setStatus('Flight landed. Checking camera evidence…');
      const created = await localFlight(scenario);
      await verifyPacket(created.packet, created.key, created.anchor);
      setFlight(created);
      setStatus('Local evidence and signatures verified against the simulator checkpoint.');
    } catch (error) {
      setFlight(null);
      setStatus('');
      setError(error.message);
    } finally { setBusy(false); }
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
        <a href="#recorder" className="brand"><i aria-hidden="true" />AEGIS</a>
        <span className="product-name">Drone black box</span><nav aria-label="Workspace"><a href="#recorder">Recorder</a><a href="#timeline">Flight timeline</a><a href="#verify">Verify evidence</a></nav>
      </header>
      <div className="workspace" id="recorder">
      <div className="intro">
        <h1>Flight recorder</h1>
        <p>Inspect the camera frame and signed evidence behind a delivery.</p>
      </div>
      <div className="drone-workbench">
        <div className="flight-views">
          <FlightScene run={flightRun} landed={landed} landing={scenarios[scenario].landing} />
        <figure className="drone-feed">
          <div className="feed-heading"><h2>Camera evidence</h2><span>{imported ? 'Imported PNG' : 'Simulator frame'}</span></div>
          <div className="blackbox-frame">
            <div className="frame-mount">
              <div aria-hidden="true" className="frame-scale"><span>0</span><span>256</span><span>512 px</span></div>
            <img src={frameUrl || `/blackbox/${scenarios[scenario].image}.png`}
              alt={imported ? 'Verified camera frame from the imported packet' : `Simulated camera frame for ${scenarios[scenario].label}`} width={512} height={512} />
            </div>
          </div>
          <figcaption><span>Frame source</span><strong>{imported ? 'Verified packet' : scenarios[scenario].label}</strong><small>PNG</small></figcaption>
        </figure>
        </div>
        <section className="drone-controls" aria-label="Recorder controls">
          <h2>Flight setup</h2>
          <label htmlFor="drone-scene">Simulator scenario</label>
          <select id="drone-scene" value={scenario} disabled={busy}
            onChange={event => {
              setFlight(null);
              setImported(null);
              setError('');
              setStatus('');
              if (frameUrl) URL.revokeObjectURL(frameUrl);
              setFrameUrl('');
              setFlightRun(0);
              setLanded(false);
              setScenario(event.target.value);
            }}>
            {Object.entries(scenarios).map(([value, detail]) =>
              <option key={value} value={value}>{detail.label}</option>)}
          </select>
          <button className="drone-primary" type="button" onClick={run} disabled={busy} aria-busy={busy}>
            {busy && operation === 'record' ? 'Recording flight…' : 'Run simulated flight'}
          </button>
          <div className="drone-state" data-outcome={result?.outcome} aria-live="polite">
            <span>{imported ? 'Published verdict' : 'Local verdict'}</span>
            <h3>{result ? outcomes[result.outcome] : 'Awaiting evidence'}</h3>
            <p>{result ? reasons[result.reason] : 'Run a scenario to check the release against the camera and observer reports.'}</p>
            {result && <p><strong>Next action</strong><br />{followUp[result.outcome]}</p>}
          </div>
          {flight && !imported && <>
            <button type="button" onClick={checkTamper} disabled={busy}>Test one-byte tampering</button>
            <button type="button" onClick={() =>
              download('flight.aegis', new Blob([flight.packet], { type: 'application/json' }))}>Download encrypted record</button>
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
            <div><dt>Observer</dt><dd>{result.witness ? (result.witness.released ? 'Release observed' : 'No release observed') : 'Report missing'}</dd></div>
            <div><dt>Vision</dt><dd>{findings[result.vision?.finding] || 'Report missing'}</dd></div>
            <div><dt>Model</dt><dd>{result.vision?.name || 'Unavailable'}</dd></div>
          </dl>
          <ol>{result.records.map(record => <li key={record.hash}>
            <details><summary><span>{record.fields[4]}</span>
            <time dateTime={new Date(record.fields[3]).toISOString()}>
              {new Date(record.fields[3]).toISOString().slice(11, 23)} UTC
            </time></summary><p>Record hash</p><code>{record.hash}</code></details>
          </li>)}</ol>
          {result.links.length > 0 && <ul className="blackbox-links">{result.links.map(([label, url]) =>
            <li key={label}><a href={url} target="_blank" rel="noreferrer">{label}</a></li>)}</ul>}
        </> : <p>Run a flight or verify a published bundle to see its timeline.</p>}
      </section>
      <section id="verify" className="drone-evidence" aria-labelledby="blackbox-import">
        <div className="verify-heading"><h2 id="blackbox-import">Verify a published flight</h2>
        <p>Supply the flight packet, its proof, and the trusted deployment details to check the public receipts.</p></div>
        <form className="blackbox-import" onSubmit={verifyImport}>
          <label>Encrypted record<input name="packet" type="file" accept=".aegis" required /></label>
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
