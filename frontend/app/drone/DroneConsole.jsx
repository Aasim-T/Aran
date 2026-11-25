'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Wallet, ZeroHash, hexlify, randomBytes } from 'ethers';
import {
  addRecord, encryptFlight, evaluateEvidence, flightDocument, outcomes, reasons, sha256, verifyPacket,
} from '../../lib/blackbox/evidence.mjs';
import { verifyPublishedFlight } from '../../lib/blackbox/chain.mjs';

const scenarios = {
  clear: { label: 'Clear zone release', image: 'clear' },
  occupied: { label: 'Person in drop zone', image: 'occupied' },
  missing: { label: 'Missing observer report', image: 'occupied' },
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
  const [busy, setBusy] = useState(false);
  const [frameUrl, setFrameUrl] = useState('');
  const result = imported ?? flight;

  async function run() {
    setBusy(true);
    setError('');
    setStatus('Recording flight and running vision inference…');
    setImported(null);
    if (frameUrl) URL.revokeObjectURL(frameUrl);
    setFrameUrl('');
    try {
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
    setBusy(true);
    setError('');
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
      <header className="drone-header">
        <Link href="/" className="drone-brand">AEGIS</Link>
        <span>{imported ? 'Testnet evidence' : 'Local simulator'}</span>
      </header>
      <div className="drone-title">
        <h1>Drone black box</h1>
        <p>Reconstruct a delivery and verify the evidence behind its verdict.</p>
      </div>
      <div className="drone-workbench">
        <figure className="drone-feed">
          {/* The raw PNG must stay identifiable as the exact frame submitted to the model. */}
          <div className="blackbox-frame">
            <img src={frameUrl || `/blackbox/${scenarios[scenario].image}.png`}
              alt="Recorded simulator camera frame" width={512} height={512} />
          </div>
          <figcaption><span>Recorded camera</span><strong>{imported ? 'Imported evidence' : scenarios[scenario].label}</strong></figcaption>
        </figure>
        <section className="drone-controls" aria-labelledby="blackbox-outcome">
          <div className="drone-state" aria-live="polite">
            <span>{imported ? 'Published verdict' : 'Local verdict'}</span>
            <h2 id="blackbox-outcome">{result ? outcomes[result.outcome] : 'Awaiting evidence'}</h2>
            {result && <p>{reasons[result.reason]}</p>}
          </div>
          <label htmlFor="drone-scene">Simulator scenario</label>
          <select id="drone-scene" value={scenario} disabled={busy}
            onChange={event => {
              setFlight(null);
              setImported(null);
              setError('');
              setStatus('');
              if (frameUrl) URL.revokeObjectURL(frameUrl);
              setFrameUrl('');
              setScenario(event.target.value);
            }}>
            {Object.entries(scenarios).map(([value, detail]) =>
              <option key={value} value={value}>{detail.label}</option>)}
          </select>
          <button className="drone-primary" type="button" onClick={run} disabled={busy} aria-busy={busy}>
            Run simulated flight
          </button>
          {flight && !imported && <>
            <button type="button" onClick={checkTamper} disabled={busy}>Test one-byte tampering</button>
            <button type="button" onClick={() =>
              download('flight.aegis', new Blob([flight.packet], { type: 'application/json' }))}>Download encrypted record</button>
            <details><summary>Local decryption key</summary><code className="blackbox-key">{flight.key}</code></details>
          </>}
          {status && <p role="status">{status}</p>}
          {error && <p role="alert">{error}</p>}
        </section>
      </div>
      <section className="drone-evidence" aria-labelledby="blackbox-timeline">
        <h2 id="blackbox-timeline">Flight timeline</h2>
        {result ? <>
          <dl>
            <div><dt>Observer</dt><dd>{result.witness ? (result.witness.released ? 'Release observed' : 'No release observed') : 'Report missing'}</dd></div>
            <div><dt>Vision</dt><dd>{findings[result.vision?.finding] || 'Report missing'}</dd></div>
            <div><dt>Model</dt><dd>{result.vision?.name || 'Unavailable'}</dd></div>
          </dl>
          <ol>{result.records.map(record => <li key={record.hash}>
            <span>{record.fields[4]}</span>
            <time dateTime={new Date(record.fields[3]).toISOString()}>
              {new Date(record.fields[3]).toISOString().slice(11, 23)} UTC
            </time>
          </li>)}</ol>
          {result.links.length > 0 && <ul className="blackbox-links">{result.links.map(([label, url]) =>
            <li key={label}><a href={url} target="_blank" rel="noreferrer">{label}</a></li>)}</ul>}
        </> : <p>Run a flight or verify a published bundle to see its timeline.</p>}
      </section>
      <section className="drone-evidence" aria-labelledby="blackbox-import">
        <h2 id="blackbox-import">Verify a published flight</h2>
        <form className="blackbox-import" onSubmit={verifyImport}>
          <label>Encrypted record<input name="packet" type="file" accept=".aegis" required /></label>
          <label>Verdict proof<input name="proof" type="file" accept=".json" required /></label>
          <label>Trusted deployment manifest<input name="deployment" type="file" accept=".json" required /></label>
          <label>Decryption key<input value={key} onChange={event => setKey(event.target.value)} required autoComplete="off" /></label>
          <button type="submit" disabled={busy}>Verify against testnets</button>
        </form>
      </section>
    </main>
  );
}
